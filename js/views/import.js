// 匯入行程表 —— 照片 / PDF / 純文字 → 確認 → 景點清單。
//
// 三條路，一條比一條需要更多東西：
//   1. 純文字：完全本機，不需要網路、不需要 AI、不需要金鑰。永遠可用。
//   2. 照片／PDF + 這台手機的 AI 金鑰：內容會傳給 Claude 辨識（送出前一定要按確認）。
//   3. 沒有金鑰又想用照片：教使用者用手機內建的文字辨識，複製後走第 1 條路。
//      （不是打發他 —— iPhone 的「即時文字」和 Android 的 Lens 辨識中文行程表很準，
//       而且完全在他自己的手機上跑。）
//
// 隱私：照片在送出前會重新繪製成 JPEG，EXIF 與 GPS 不會跟著走；原始檔只活在
// 這個函式的區域變數裡，流程結束就沒了，不進 IndexedDB、不進快取、不上傳到同步後端。

import * as store from '../store.js';
import { h, busyIco, modal, toast, pasteDialog } from '../ui.js';
import { uiIcon } from '../uiicons.js';
import { parseItinerary, fromRows, annotate, fmtTime } from '../itinerary.js';
import { stayOptions, spotTimes, stayText } from '../spottime.js';
import { parseISO, nightsDays } from '../daterange.js';
import { replan, spotsSig, rowTimes, rowDay, nameKey, photosOf } from '../reimport.js';

// 停留時間的選項跟景點設定頁共用（js/spottime.js）——
// 「非預設值會顯示成『不設定』」那個坑不要在兩個地方各踩一次

// 主入口。回傳 { items, usedAi, title } 或 null（使用者取消）。
// 給了 tripId（v1.147.0，「調整行程」最下面的「重新匯入行程表」）＝匯進已經有的旅程：確認清單改成
// 「留著的／新加的／會移除的」，回傳 { rows, stays, usedAi }，由 reimport.js 的 applyReimport 一次寫完。
export default async function openImport({ cityHint = '', tripId = '' } = {}) {
  const trip = tripId ? store.get(tripId) : null;
  const names = trip ? store.spotsOf(tripId).map((s) => s.name) : [];
  const into = trip ? { startDate: trip.startDate, endDate: trip.endDate, names } : null;
  const src = await pickSource(names.length > 0);
  if (!src) return null;

  let parsed = null;
  let usedAi = false;

  if (src === 'text') {
    const text = await askText();
    if (!text) return null;
    parsed = parseItinerary(text, { into });
  } else {
    const files = await pickFiles(src);
    if (!files || !files.length) return null;
    const got = await runAi(files);
    if (!got) return null;
    parsed = fromRows(got.rows, '', { into });
    usedAi = true;
    if (got.microUsd) parsed.warnings.push(`這次辨識花了約 US$${(got.microUsd / 1e6).toFixed(3)}`);
  }

  if (!parsed.items.length && !parsed.unparsed.length) {
    await modal({ title: '沒讀到景點', body: h('p', {}, '找不到景點。改用「直接打字」，一行一個試試。') });
    return null;
  }

  const confirmed = await confirmItems(parsed, cityHint, tripId);
  if (!confirmed) return null;
  return tripId ? { ...confirmed, usedAi } : { items: confirmed, usedAi, title: parsed.title || '' };
}

// ---------- 步驟 1：選來源 ----------
function pickSource(again) {
  return new Promise((resolve) => {
    const root = document.getElementById('modalRoot');
    const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    const big = (icon, label, sub, v) => h('button', { class: 'imp-src', onclick: () => close(v) },
      h('span', { class: 'imp-src-i' }, icon),
      h('span', {}, h('span', { class: 'imp-src-t' }, label), h('span', { class: 'imp-src-s' }, sub)));

    const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === overlay) close(null); } },
      h('div', { class: 'modal-card', role: 'dialog', 'aria-modal': 'true' },
        h('h2', { class: 'modal-title' }, again ? '重新匯入行程表' : '匯入行程表'),
        h('div', { class: 'modal-body' },
          h('p', { class: 'sm muted', style: 'margin:0 0 14px' },
            again ? '名字一樣的景點會留著照片和任務。換掉之前，先列給你看。' : '把行程表變成拍照任務。'),
          big('⌨️', '直接打字或貼上', '最單純，不用網路也能用', 'text'),
          big(uiIcon('camera', 28), '拍照片或從相簿選', '需要 AI 辨識文字，會先問過你', 'photo'),
          big('📄', '選 PDF 檔', '需要 AI 辨識文字，會先問過你', 'pdf'),
        ),
        h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => close(null) }, '取消')),
      ));
    root.append(overlay);
    document.addEventListener('keydown', onKey);
  });
}

// ---------- 步驟 2a：純文字 ----------
async function askText() {
  const ta = h('textarea', {
    class: 'field mono', rows: 10,
    placeholder: '一行一個，像這樣：\n\n第1天\n09:00 清水寺\n11:30 金閣寺\n14:00-16:30 錦市場\n\n第2天\n10:00 大阪城 停留2小時',
  });
  const ok = await modal({
    title: '貼上行程',
    body: h('div', {},
      h('p', { class: 'sm muted', style: 'margin:0 0 10px' },
        '從 LINE、Email 或 PDF 複製起來貼進來就好。格式亂一點沒關係，我會盡量讀，讀完再給你確認。'),
      ta),
    sticky: true,          // 貼了一整份行程，手指碰到視窗外面不能整份不見（v1.146.0；分帳那個表單早就這樣）
    actions: [{ label: '取消', value: false }, { label: '讀讀看', value: true, primary: true,
      check: () => !!ta.value.trim() || (toast('還沒貼上東西'), false) }],
  });
  return ok ? ta.value.trim() : null;
}

// ---------- 步驟 2b：選檔案 ----------
function pickFiles(kind) {
  return new Promise((resolve) => {
    const inp = h('input', {
      type: 'file',
      accept: kind === 'pdf' ? 'application/pdf' : 'image/*',
      multiple: kind !== 'pdf',
      style: 'position:fixed;left:-9999px;width:1px;height:1px',
    });
    let done = false;
    const finish = (v) => { if (done) return; done = true; inp.remove(); resolve(v); };
    inp.addEventListener('change', () => finish([...(inp.files || [])].slice(0, 5)));
    // 使用者按了取消時 change 不會觸發：新的瀏覽器有 cancel 事件就用它。沒有的才等視窗回到前景再收尾——
    // 給 8 秒：從 iCloud 下載或轉檔要好幾秒，以前只等 0.6 秒，選好的照片會被當成取消（2026-12-18）
    if ('oncancel' in inp) inp.addEventListener('cancel', () => finish(null));
    else window.addEventListener('focus', () => setTimeout(() => finish(inp.files && inp.files.length ? [...inp.files] : null), 8000), { once: true });
    document.body.append(inp);
    inp.click();
  });
}

// ---------- 步驟 3：AI 辨識（含金鑰與明確告知）----------
async function runAi(files) {
  const { deviceAiReady, aiReadItinerary } = await import('../ai.js');

  if (!(await deviceAiReady())) {
    const got = await noKeyHelp();
    if (!got) return null;
    if (!(await deviceAiReady())) return null;
  }

  const total = files.reduce((s, f) => s + (f.size || 0), 0);
  if (total > 12 * 1024 * 1024) {
    await modal({ title: '檔案太大', body: h('p', {}, '超過 12MB 會很慢。請只選行程表那幾頁，或改用「直接打字」。') });
    return null;
  }

  // 明確告知 —— 這是「內容要離開這台手機」的唯一一個路口，一定要按過才走。
  const names = files.map((f) => f.name || '（未命名）').join('、');
  const go = await modal({
    title: '要把它傳給 AI 辨識嗎？',
    body: h('div', {},
      h('p', { style: 'margin:0 0 10px' }, h('b', {}, `${files.length} 個檔案：`), names),
      h('div', { class: 'imp-note' },
        h('p', { style: 'margin:0 0 6px' }, '📤 內容會傳到 Anthropic 的 Claude 服務辨識文字，用你自己的 API 金鑰。'),
        h('p', { style: 'margin:0 0 6px' }, '🖼️ 照片送出前會重新存一次，拍照地點等隱藏資訊不會跟著送。'),
        h('p', { style: 'margin:0 0 6px' }, '🗑️ 只傳這一次。辨識完 App 不會留下原始檔案。'),
        h('p', { style: 'margin:0' }, '💰 一張行程表大約 US$0.01～0.03，從你的金鑰額度扣。')),
      h('p', { class: 'sm muted', style: 'margin:10px 0 0' }, '不想上傳，可用手機文字辨識後改「直接打字」。')),
    actions: [{ label: '不要，改打字', value: false }, { label: '好，開始辨識', value: true, primary: true }],
  });
  if (!go) return null;

  const busy = busyBox('正在辨識行程表…', '第一次大概要 20～40 秒，請不要關掉');
  try {
    const payload = [];
    for (const f of files) payload.push(await shrink(f));
    const res = await aiReadItinerary({ files: payload });
    // 立刻放掉：base64 字串很大，而且是使用者的行程內容，不要留在記憶體裡等 GC
    payload.length = 0;
    if (res.error) {
      const msg = res.error === 'no-key' ? '這台手機還沒設定 AI 金鑰。'
        : res.error === 'over-cap' ? '這支金鑰的花費上限已經用完了。'
          : res.error === 'parse' ? 'AI 有回覆，但我看不懂它整理出來的格式。可以再試一次，或改用「直接打字」。'
            : res.error === 'cut' ? '內容太長，AI 還沒整理完就到上限了。請分成兩次匯入（例如前幾天一次、後幾天一次）。'
            : /401|authentication/i.test(res.error) ? '金鑰不正確，請重新設定。'
              : /abort|network|failed/i.test(res.error) ? '連不上網路，或是等太久了。'
                : '辨識失敗：' + res.error;
      await modal({ title: '沒辨識成功', body: h('p', {}, msg) });
      return null;
    }
    if (!res.rows.length) {
      await modal({ title: '沒讀到景點', body: h('p', {}, '找不到行程。確認拍的是行程表，或改用「直接打字」。') });
      return null;
    }
    return res;
  } finally {
    busy.remove();
  }
}

// 照片重繪成 JPEG：順便把 EXIF／GPS 拿掉，也把尺寸壓到 AI 讀得夠清楚就好的大小。
async function shrink(file) {
  const b64 = (blob) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
  if (file.type === 'application/pdf') return { mime: 'application/pdf', b64: await b64(file) };
  try {
    const bmp = await createImageBitmap(file);
    const max = 1600;                                     // 再大對辨識沒有幫助，只是變貴變慢
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * s);
    c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    c.width = c.height = 0;
    return { mime: 'image/jpeg', b64: await b64(blob) };
  } catch {
    return { mime: /^image\//.test(file.type) ? file.type : 'image/jpeg', b64: await b64(file) };
  }
}

// 沒金鑰時的兩條路：教他用手機內建辨識（免費、不外傳），或現在貼一支金鑰。
async function noKeyHelp() {
  const which = await modal({
    title: '照片需要文字辨識',
    body: h('div', {},
      h('p', { style: 'margin:0 0 12px' }, '把照片上的字讀出來，有兩個辦法：'),
      h('div', { class: 'imp-note' },
        h('p', { style: 'margin:0 0 6px' }, h('b', {}, '① 用手機內建的（免費、不外傳）')),
        h('p', { class: 'sm', style: 'margin:0 0 4px' }, 'iPhone：打開「照片」→ 找那個像「文字框」的圖示（⧉）並點它 → 全選 → 拷貝'),
        h('p', { class: 'sm', style: 'margin:0' }, 'Android：打開「Google 相簿」→ 點「Lens」→ 選取文字 → 複製'),
        h('p', { class: 'sm', style: 'margin:6px 0 0' }, '複製好之後回來選「直接打字或貼上」。找不到就請家人幫忙一次。')),
      h('p', { class: 'sm muted', style: 'margin:12px 0 0' }, '② 貼自己的 Claude 金鑰辨識（照片會傳出去）。')),
    actions: [{ label: '我去複製文字', value: 'manual' }, { label: '貼金鑰', value: 'key', primary: true }],
  });
  if (which !== 'key') return false;

  const key = await pasteDialog({
    title: '貼上 Claude 金鑰', secret: true, placeholder: 'sk-ant-…', okLabel: '測試並儲存',
    hint: '到 console.anthropic.com 申請。金鑰只存在這支手機，不會同步、不會出現在分享連結或備份裡。',
  });
  if (key === null) return false;

  const { looksLikeAnthropicKey, setDeviceKey } = await import('../aikeys.js');
  if (!looksLikeAnthropicKey(key)) { toast('這看起來不像 Claude 的金鑰'); return false; }
  const busy = busyBox('檢查金鑰…', '');
  try {
    const { aiTestKey } = await import('../ai.js');
    const r = await aiTestKey(key);
    if (!r.ok) { await modal({ title: '金鑰不能用', body: h('p', {}, r.message) }); return false; }
    await setDeviceKey({ key, capUsd: 2 });
    toast('金鑰已存在這支手機 ✓');
    return true;
  } finally { busy.remove(); }
}

// ---------- 步驟 4：確認與修改 ----------
async function confirmItems(parsed, cityHint, tripId) {
  const items = parsed.items.map((it) => ({ ...it, dayGuess: !!tripId && !parsed.dayKnown }));
  let nextId = items.length;

  const list = h('div', { class: 'imp-list' });
  const summary = h('div', { class: 'imp-sum' });

  // ---- 重新匯入（有 tripId）才用到的 ----
  const trip = tripId ? store.get(tripId) : null, had = trip ? store.spotsOf(tripId) : [];
  const gone = h('div', { class: 'imp-gone', hidden: true });      // 行程表上沒有的那一組，放在清單最上面
  const paints = [];                    // 每一列：照最新的比對結果更新自己
  let now = null, sig = '';             // replan() 的結果（寫進去的也是它）；算的那一刻，現有景點的樣子
  let typing = 0, goneAll = false;
  // 行程表上沒有的預設移除。兩種情形先留著：只貼了後面幾天的，沒寫到的那幾天；沒寫第幾天、而這趟不只一天的（看不出是不是整份）
  const wrote = new Set(items.map((i) => i.day));
  const part = !items.length || (parsed.dayKnown ? Math.min(...wrote) > 1 : had.some((s) => (s.day || 1) > 1));
  const choice = new Map();             // 使用者自己勾過的：景點 id → 要不要留
  const stays = (s) => choice.get(s.id) ?? (part && !(parsed.dayKnown && wrote.has(s.day || 1)));
  const reckon = () => { sig = spotsSig(tripId); now = replan(tripId, items, stays); };
  const spotOf = (it) => (now ? now.pair.get(it) || now.off.get(it) : null);     // 這一列是現有的哪一站（建旅程時一律沒有）

  // 上面那一組變高變矮時，手指正在看的那一列不動
  const hold = (fn) => {
    if (!tripId) { fn(); return; }
    const top = list.getBoundingClientRect().top;
    fn();
    const box = list.closest('.modal-body');
    if (box) box.scrollTop += list.getBoundingClientRect().top - top;
  };
  // 某一列改了：不重建清單（正在打字、正在轉時間的那一格不能被換掉），只更新標籤、上面那一組與統計
  const again = () => (tripId ? hold(() => { reckon(); for (const p of paints) p(); drawGone(); tally(); }) : tally());

  const span = Math.max(0, ...had.map((s) => s.day || 1), (trip && nightsDays(trip.startDate, trip.endDate) || { days: 0 }).days);     // 旅程現在有幾天
  const md = (at) => `${at.getMonth() + 1}/${at.getDate()}`;
  const dayTitle = (d) => {
    const at = trip && parseISO(trip.startDate);
    if (at) at.setDate(at.getDate() + d - 1);
    return `第 ${d} 天` + (at ? `（${md(at)}）` : '');
  };

  const draw = () => hold(() => {
    list.replaceChildren();
    paints.length = 0;
    if (tripId) { reckon(); drawGone(); }
    const days = (tripId ? [...now.days.keys()] : [...new Set(items.map((i) => i.day))]).sort((a, b) => a - b);
    for (const d of days) {
      list.append(h('div', { class: 'imp-day' }, dayTitle(d)));
      for (const it of tripId ? now.days.get(d) : items.filter((x) => x.day === d)) list.append(row(it));
      list.append(h('button', {
        class: 'imp-add', type: 'button',
        onclick: () => { items.push(blank(d, nextId++)); draw(); },
      }, '＋ 這一天再加一個'));
    }
    if (!days.length) {
      list.append(h('p', { class: 'muted sm', style: 'padding:12px 2px' }, '目前一個都沒有。'));
      list.append(h('button', { class: 'imp-add', type: 'button', onclick: () => { items.push(blank(1, nextId++)); draw(); } }, '＋ 加一個景點'));
    }
    if (parsed.unparsed.length) {
      list.append(h('div', { class: 'imp-day' }, `看不懂的 ${parsed.unparsed.length} 行`));
      parsed.unparsed.forEach((raw, i) => list.append(
        h('div', { class: 'imp-bad' },
          h('span', { class: 'imp-bad-t' }, raw),
          h('button', {
            class: 'btn btn-sm', type: 'button',
            onclick: (e) => {
              const it = blank(1, nextId++);
              it.name = raw.slice(0, 24);
              items.push(it);
              parsed.unparsed.splice(parsed.unparsed.indexOf(raw), 1);
              draw();
              void i; void e;
            },
          }, '手動加進來'))));
    }
    tally();
  });

  const picked = () => items.filter((i) => i.include && i.name.trim());
  const tally = () => {
    const re = !!now && now.pair.size + now.extra.length > 0;      // 旅程裡本來就有景點
    const on = re ? now.add : picked();
    const warn = on.filter((i) => (i.warnings || []).length);
    const n = re ? [`留 ${now.pair.size + now.left.length} 個`, now.add.length && `新加 ${now.add.length} 個`, now.drop.length && `移除 ${now.drop.length} 個`] : [];
    // 原生 replaceChildren 不會略過 null：沒有提醒時會變成「要建立 N 個景點null」（v1.87.1 掃出來）
    summary.replaceChildren(
      h('b', {}, re ? n.filter(Boolean).join('・') : `要建立 ${on.length} 個景點`),
      // 「有提醒」不是「有問題」。全部預設建立，這些只是我覺得值得多看一眼的
      ...(warn.length ? [h('span', { class: 'imp-warn-c' }, `　⚠ ${warn.length} 個有提醒`)] : []),
      ...(now && now.end ? [h('div', { class: 'imp-was' }, `天數變多，回程日會改成 ${md(parseISO(now.end))}`)] : []),
    );
  };

  // 新行程沒有的那一組（行程表沒寫，或那一列被取消勾選、按掉了）：勾著＝移除，取消勾選＝留著。
  // 照片不刪（reimport.js 不碰照片），所以每一站都寫有幾張
  const drawGone = () => {
    const all = now.extra, off = now.drop.length;
    gone.hidden = !all.length;
    const set = (spots, keep) => { for (const s of spots) choice.set(s.id, keep); reckon(); for (const p of paints) p(); drawGone(); tally(); };
    const pics = now.drop.reduce((n, s) => n + photosOf(s.id), 0);
    gone.replaceChildren(
      h('div', { class: 'imp-gone-h' },
        h('b', {}, ...(off === all.length ? [`會移除 ${off} 個`] : off ? [h('span', {}, `移除 ${off} 個，`), h('span', {}, `留著 ${all.length - off} 個`)] : [`${all.length} 個都留著`])),
        all.length > 1 ? h('button', { class: 'btn btn-ghost sm-btn', type: 'button', onclick: () => set(all, off > 0) }, off ? '全部留著' : '全部移除') : null),
      h('p', { class: 'sm muted', style: 'margin:4px 0 6px' },
        (now.pair.size ? '新行程沒有這幾個' : '沒有一個名字跟現有的一樣') + '，想留的取消勾選。' + (pics ? `${pics} 張照片不會刪，都還在「照片」。` : '')),
      ...(goneAll || all.length <= 6 ? all : all.slice(0, 4)).map((s) => {
        const keep = now.left.includes(s), n = photosOf(s.id);
        const chk = h('input', { type: 'checkbox', class: 'imp-chk', checked: !keep });
        chk.addEventListener('change', () => set([s], !chk.checked));
        return h('label', { class: 'imp-gone-row', dataset: { id: s.id } },
          h('span', { class: 'imp-chk-w' }, chk),
          h('span', { class: 'imp-gone-t' }, h('b', {}, s.name), h('span', { class: 'sm muted' }, `第 ${s.day || 1} 天` + (n ? `・${n} 張照片` : ''))),
          h('span', { class: 'imp-tag ' + (keep ? 'keep' : 'drop') }, keep ? '留著' : '移除'));
      }),
      ...(goneAll || all.length <= 6 ? [] : [h('button', { class: 'imp-add', type: 'button', onclick: () => { goneAll = true; drawGone(); } }, `看全部 ${all.length} 個`)]),
    );
  };

  const blank = (day, n) => ({
    id: 'new' + n, day, name: '', startMin: null, endMin: null, stayMin: null,
    stayGuess: true, timeApprox: false, include: true, kind: 'spot', raw: '', warnings: [],
  });

  function row(it) {
    const chk = h('input', { type: 'checkbox', class: 'imp-chk', checked: it.include });
    chk.addEventListener('change', () => { it.include = chk.checked; card.classList.toggle('off', !chk.checked); again(); });

    // 換完會是第幾天、幾點、停多久：留著的那一站，行程表沒寫的就是它原本的（reimport.js）
    const at = () => rowTimes(it, spotOf(it)), dayNow = () => rowDay(it, spotOf(it));
    const daySel = h('select', { class: 'imp-in imp-day-sel' },
      ...Array.from({ length: Math.max(6, Math.max(...items.map((x) => x.day)) + 1, span) }, (_, i) =>
        h('option', { value: String(i + 1), selected: dayNow() === i + 1 }, `第${i + 1}天`)));
    daySel.addEventListener('change', () => { it.day = parseInt(daySel.value, 10); it.dayGuess = false; draw(); });

    const time = h('input', { class: 'imp-in imp-time', type: 'time', value: fmtTime(at().startMin) });
    time.addEventListener('change', () => {
      const m = time.value.match(/^(\d{2}):(\d{2})$/);
      it.startMin = m ? +m[1] * 60 + +m[2] : null;
      it.timeApprox = false; it.timeSet = true;
      it.warnings = (it.warnings || []).filter((w) => !w.includes('時間'));
      redrawWarn(); again();
    });

    // 解析出來的時間不見得剛好是選單裡的那幾個（14:00-16:30 就是 150 分）。
    // 沒有對應選項時 select 會顯示「不設定」，看起來像被丟掉了 —— 所以把實際值補進去。
    const stay = h('select', { class: 'imp-in imp-stay' });
    const fillStay = () => {
      const cur = String(at().stayMin || '');
      if (stay.childElementCount && stay.value === cur) return;
      stay.replaceChildren(...stayOptions(at().stayMin).map((s) => h('option', { value: s.v, selected: cur === s.v }, s.label)));
    };
    fillStay();
    stay.addEventListener('change', () => { it.stayMin = stay.value ? parseInt(stay.value, 10) : null; it.stayGuess = false; it.staySet = true; again(); });

    const name = h('input', { class: 'imp-in imp-name', type: 'text', value: it.name, placeholder: '景點名稱', maxlength: 40 });
    name.addEventListener('input', () => {
      it.name = name.value;
      it.warnings = (it.warnings || []).filter((w) => !w.includes('名字'));
      redrawWarn();
      if (!tripId) { tally(); return; }
      clearTimeout(typing);                                       // 重新比對等手停下來再做：注音打到一半的字不要一直跳來跳去
      typing = setTimeout(() => { typing = 0; again(); }, 250);
    });

    const badge = had.length ? h('span', { class: 'imp-tag' })
      : h('span', { class: 'imp-badge', title: it.matched ? '這個景點我認得，會自動配圖與出題' : '' }, it.matched ? '✓' : '');
    const was = h('div', { class: 'imp-was', hidden: true });
    const warnBox = h('div', { class: 'imp-warn' });
    const redrawWarn = () => {
      const s = spotOf(it);
      // 留著的站：名字、是不是景點，早就在旅程裡了，只提醒時間
      const ws = !s ? it.warnings || []
        : it.startMin != null && it.timeApprox ? [spotTimes(s).startMin != null ? '行程表上的時間不確定，先用原本的' : '時間是我猜的'] : [];
      warnBox.replaceChildren(...(ws.length ? [h('span', {}, '⚠ ' + ws.join('、'))] : []));
      warnBox.hidden = !ws.length;
    };
    const paint = () => {                                         // 重新匯入：這一列是留著的還是新加的、跟原本差在哪
      const s = spotOf(it), o = spotTimes(s), d = dayNow(), t = at(), on = now.pair.has(it);
      if (had.length) {
        const tag = s ? (now.drop.includes(s) ? 'drop' : 'keep') : now.add.includes(it) ? 'add' : '';
        badge.className = 'imp-tag ' + tag;
        badge.textContent = { keep: '留', add: '新', drop: '移除' }[tag] || '';
      }
      daySel.value = String(d);
      if (document.activeElement !== time) time.value = fmtTime(t.startMin);
      fillStay();
      const old = o.startMin !== t.startMin || o.stayMin !== t.stayMin ? o.label || (o.stayMin ? stayText(o.stayMin) : '') : '';     // 會被蓋掉的時間；原本沒寫的不用講
      const diff = !on ? [] : [
        nameKey(it.name) !== nameKey(s.name) && `就是現有的「${s.name}」，名字不改`,
        (s.day || 1) !== d ? `原本第 ${s.day || 1} 天${old && ' ' + old}` : old && `原本 ${old}`,
      ].filter(Boolean);
      was.textContent = diff.join('・');
      was.hidden = !diff.length;
      redrawWarn();
    };

    // 名字放第一行、獨佔整個寬度 —— 那是長輩要看的東西。
    // 第二行才是「第幾天／幾點／停留多久」三個窄欄位；擠在同一行會全部被截掉。
    const card = h('div', { class: 'imp-row' + (it.include ? '' : ' off') },
      h('div', { class: 'imp-r1' }, h('label', { class: 'imp-chk-w' }, chk), name, badge,
        h('button', { class: 'imp-del', type: 'button', title: '刪掉這一筆',
          onclick: () => { items.splice(items.indexOf(it), 1); draw(); } }, '✕')),
      h('div', { class: 'imp-r2' }, daySel, time, stay),
      was, warnBox,
    );
    if (tripId) { paints.push(paint); paint(); } else redrawWarn();
    return card;
  }

  draw();

  // 對照策展地點庫，把「我不認得這個名字」標出來 —— 這是最值得長輩多看一眼的那幾筆
  if (!had.length) annotate(items, cityHint || (trip && trip.region) || '').then(() => draw()).catch(() => {});

  const notes = [...parsed.warnings];
  if (now && part && now.extra.length) {
    notes.push(parsed.dayKnown && wrote.size ? `只寫了第 ${[...wrote].sort((a, b) => a - b).join('、')} 天，其他天的景點先留著` : '看不出是不是整份行程，沒列到的景點先留著');
  }
  const wrap = h('div', { class: 'imp-wrap' + (tripId ? ' imp-re' : ''), tabindex: tripId ? '-1' : null },
    notes.length
      ? h('div', { class: 'imp-note' }, ...notes.map((w) => h('p', { style: 'margin:0 0 4px' }, '· ' + w)))
      : null,
    h('p', { class: 'sm muted', style: 'margin:10px 0' }, had.length
      ? '名字一樣的留著照片和任務，只換第幾天、順序和時間。旅伴的手機會跟著換；換完可以復原。'
      : '可直接改；取消勾選就不建立。'),
    summary, gone, list);
  const asked = modal({
    title: had.length ? '確認一下再換' : '確認一下再建立',
    body: wrap,
    sticky: true,          // 改到一半碰到視窗外面不能全部不見
    actions: [{ label: '取消', value: false }, { label: had.length ? '就這樣換' : '就這樣建立', value: true, primary: true,
      check: () => {
        if (!picked().length) { toast('一個景點都沒勾'); return false; }
        // 看到的要跟換上去的一樣：旅伴剛改過行程、或名字才打完還沒重新比對，就重算一次再請他看
        if (!tripId || (!typing && spotsSig(tripId) === sig)) return true;
        clearTimeout(typing); typing = 0;
        draw();
        toast('行程剛剛有更動，已重新比對，再看一次');
        return false;
      } }],
  });
  if (had.length) wrap.focus({ preventScroll: true });            // 不然一打開，框線會落在第一顆按鈕「全部留著」上，像是要人按它
  const ok = await asked;
  clearTimeout(typing);
  if (!ok) return null;
  if (tripId) return { rows: items, stays };

  return picked().map((i) => ({
    name: i.name.trim(), day: i.day,
    startMin: i.startMin, stayMin: i.stayMin,
  }));
}

function busyBox(title, sub) {
  const root = document.getElementById('modalRoot');
  const el = h('div', { class: 'modal-overlay' },
    h('div', { class: 'modal-card', style: 'text-align:center' },
      h('div', { class: 'modal-body' },
        h('div', { class: 'busy-stand' }, busyIco('list', 72)),
        h('p', { style: 'margin:0;font-weight:700' }, title),
        sub ? h('p', { class: 'sm muted', style: 'margin:6px 0 0' }, sub) : null)));
  root.append(el);
  return el;
}
