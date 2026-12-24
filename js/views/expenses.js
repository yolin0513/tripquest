// 分帳 —— 記一筆、看總覽、看「誰該給誰多少」。

import * as store from '../store.js';
import { h, toast, modal, confirmDialog, mountPose } from '../ui.js';
import { navigate, refreshPage } from '../router.js';
import { activeMemberId } from '../claim.js';
import { hashHue } from '../ids.js';
import { avatar } from '../ui.js';
import { loadCurrencies, currencyInfo, currencyForCountry, getRates, fmtMoney } from '../fx.js';
import { tripExpenses, saveExpense, deleteExpense, settleTrip, CATEGORIES, categoryOf, sharesFallback, normDay, dayTotals } from '../expenses.js';
import { dayForToday } from '../here.js';

// 這趟有幾天：日期區間與景點排到的最後一天，取大的；都沒有就是 0（表單不放「哪一天」）
function tripDayCount(trip) {
  let n = 0;
  if (trip.startDate && trip.endDate) {
    const a = new Date(trip.startDate + 'T00:00:00'), b = new Date(trip.endDate + 'T00:00:00');
    const d = Math.round((b - a) / 86400000) + 1;
    if (d >= 1 && d <= 366) n = d;
  }
  for (const s of store.spotsOf(trip.id)) if (normDay(s.day || 1) > n) n = normDay(s.day || 1);
  return n;
}
function dayDateText(trip, day) {
  if (!trip.startDate) return '';
  const d = new Date(trip.startDate + 'T00:00:00');
  d.setDate(d.getDate() + (day - 1));
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// 這一頁的下一次重畫是誰叫的（新姿勢的動作要分「導覽進來」與「自己重畫」）。
// 路由只把「真的導覽進來」（fresh）給主頁與行程頁（js/app.js）；補給這一頁要改 app.js 或 router.js，兩支都是測試挑選器的骨架放大器。
// refreshPage 只從各頁自己叫（js/ 底下其餘地方沒有呼叫），所以這一頁叫之前記下原因、下一次畫讀掉：沒有原因＝導覽進來。
//   'saved'＝記一筆按存檔（硬幣丟進錢包）；'quiet'＝其他自己重畫（切換幣別、刪一筆）——都不再跳一次。
let redrawCause = null;
function redraw(cause) { redrawCause = cause; refreshPage(); }

export default async function expenses(tripId, { drawPage, setTop }) {
  const cause = redrawCause;
  redrawCause = null;
  const trip = store.get(tripId);
  if (!trip) { navigate('/', { replace: true }); return; }
  setTop({ title: '分帳', action: { icon: '＋', label: '記一筆', onClick: () => openEdit(tripId, null) } });
  await loadCurrencies();
  // 新姿勢（Yolin 2026-11-18 晚上）：棉棉。圖載不到：照舊沒有吉祥物（還沒有花費那一格照舊是 💰）。
  const pk = await import('../peeks.js').catch(() => null);
  const putPose = (host, kind, side) => {
    if (!pk || !host) return null;
    const el = pk.pose(kind, side);
    mountPose(host, el);
    if (!cause) pk.cheer(el);   // 導覽進來：跳上來（減少動態效果時 cheer 不動）
    return el;
  };

  const members = store.membersOf(trip.groupId);
  if (members.length < 1) {
    // 要包在 .page 裡 —— 少了它就沒有底部留白，內容會被底部功能列蓋住
    // 新姿勢：棉棉從「去旅程設定加旅伴」上緣探頭揮手（規劃 S3）
    const go = h('button', { class: 'btn btn-primary', style: 'margin-top:10px', onclick: () => navigate(`/trip/${tripId}/settings`) }, '去旅程設定加旅伴');
    // 掛上去的話上面留多少空間由 CSS（.empty .btn.has-peek）決定，行內的 margin-top 會蓋過它，拿掉
    if (putPose(go, 'hi', 'c')) go.style.removeProperty('margin-top');   // 空白區塊置中排、按鈕不是整行寬：圖也置中（.empty .btn > .gl-peek 本來就置中）
    drawPage(h('div', { class: 'page' }, h('div', { class: 'empty' },
      h('p', {}, '先在「旅程設定」加旅伴，才能分帳。'),
      go)));
    return;
  }

  const base = trip.baseCurrency || currencyForCountry(trip.country) || 'TWD';
  const list = tripExpenses(tripId);

  const page = h('div', { class: 'page' });
  drawPage(page);

  if (!list.length) {
    // 新姿勢：💰 拿掉，棉棉抱著錢包從「＋ 記第一筆」上緣探頭（規劃 S1）；圖載不到才留 💰
    const first = h('button', { class: 'btn btn-primary btn-block btn-big', onclick: () => openEdit(tripId, null) }, '＋ 記第一筆');
    const el = putPose(first, 'purse', 'c');   // 空白區塊置中排：圖也置中
    page.append(
      h('div', { class: 'empty' },
        el ? null : h('div', { class: 'empty-emoji' }, '💰'),
        h('p', {}, '還沒有任何花費'),
        h('p', { class: 'muted sm' }, '記下誰付錢，自動算誰還誰。')),
      first,
    );
    return;
  }

  const rates = await getRates();
  const s = settleTrip(tripId, base, rates);

  // 查名字：現在的旅伴照舊；已移除的旅伴用墓碑上的名字＋「（已移除）」；連墓碑都沒有的才寫「（未指定）」。
  // 結清方案、「每個人」、明細副標都用這一個（v1.74.9 以前已移除的人一律寫成「（未指定）」）。
  const former = store.formerMembersOf(trip.groupId);
  const nameOf = memberNamer(members, former);

  // 查不到匯率的花費整筆沒有算進去（R1）：每個幣別一行，講出多少錢、幾筆、沒算進哪裡。
  // 不寫「可能不準」——那句講不出錯在哪、錯多少。
  const noteLines = (s.unconverted || []).map((u) =>
    `另有 ${fmtMoney(u.total, u.code)}（${u.count} 筆）查不到匯率，沒有算進合計與結清方案。`);
  // R4：沒有付款人（或付款人已不在這趟的旅伴裡）的花費：算進合計，但沒辦法算誰該給誰
  if (s.noPayer) noteLines.push(`有 ${s.noPayer} 筆沒有付款人，沒有算進結清方案。`);
  // 全部都換算不了（第一次開又離線、或這趟只有查不到匯率的外幣）：算不出來就照實講，不顯示 0 元
  const nothingCounted = s.counted === 0;

  // ---- 總覽 ----
  // 新姿勢：同一張棉棉抱錢包坐在總覽卡右上緣（規劃 S2）。導覽進來跳上來；記一筆按存檔回到這頁，只把一枚硬幣丟進錢包（不再跳）；
  // 其他自己重畫不動。
  const sumCard = h('div', { class: 'exp-summary' },
    h('div', { class: 'exp-total' },
      h('span', { class: 'muted sm' },
        (s.counted === s.count ? `共 ${s.count} 筆` : `共 ${s.count} 筆（${s.counted} 筆算進合計、${s.count - s.counted} 筆沒有）`)
        + `・以${currencyInfo(base).name}計`),
      nothingCounted
        ? h('div', { class: 'exp-total-none', style: 'font-weight:800;font-size:1.15rem;margin:6px 0' }, '還沒有可以換算的花費')
        : h('div', { class: 'exp-total-num' }, fmtMoney(s.totals.grand, base)),
      h('div', { class: 'muted sm' }, members.length && !nothingCounted ? `每人平均 ${fmtMoney(s.totals.grand / members.length, base)}` : ''),
    ),
    ...noteLines.map((t) => h('p', { class: 'form-hint exp-unconv' }, '⚠ ' + t)),
    rates ? h('p', { class: 'form-hint' }, `匯率更新：${fmtFxDate(rates.updatedAt)}${rates.stale ? '（離線快取）' : ''}`) : null,
  );
  const sumPose = pk ? pk.pose('purse', 'r') : null;
  if (sumPose) {
    mountPose(sumCard, sumPose);
    if (!cause) pk.cheer(sumPose);
    else if (cause === 'saved') pk.cheer(sumPose, { still: true, add: ['pk-coin-go'] });
  }
  page.append(sumCard);

  // ---- 每天花多少（只有標了第幾天的才分得進去；沒標的照實寫筆數，不猜它是哪一天） ----
  const dt = dayTotals(list, base, rates);
  if (dt.days.length) {
    page.append(h('div', { class: 'section-label' }, '每天花多少'));
    page.append(h('div', { class: 'stack exp-days' }, ...dt.days.map((d) => h('div', { class: 'exp-day', dataset: { day: String(d.day) } },
      h('span', { class: 'exp-day-n' }, `第 ${d.day} 天`, dayDateText(trip, d.day) ? h('span', { class: 'muted sm' }, ' ' + dayDateText(trip, d.day)) : null),
      h('span', { class: 'exp-day-c muted sm' }, `${d.count} 筆` + (d.unconverted ? `，另有 ${d.unconverted} 筆查不到匯率沒算` : '')),
      h('span', { class: 'exp-day-amt' }, d.count ? fmtMoney(d.total, base) : '算不出來')))));
    if (dt.noDay) page.append(h('p', { class: 'form-hint exp-noday' }, `另有 ${dt.noDay} 筆沒標日期。`));
  }

  // ---- 結清方案 ----
  page.append(h('div', { class: 'section-label' }, '結清方案（最少轉帳）'));
  // 使用者最可能只看這一區就去轉帳，所以同一句再講一次
  for (const t of noteLines) page.append(h('p', { class: 'form-hint exp-unconv' }, '⚠ ' + t));
  if (nothingCounted) {
    page.append(h('div', { class: 'card about exp-settle-none' }, h('p', { class: 'sm' }, '查到匯率之後才算得出來。')));
  } else if (!s.transfers.length) {
    page.append(h('div', { class: 'card about' }, h('p', { class: 'sm' }, '目前大家打平，不用還來還去 🎉')));
  } else {
    page.append(h('div', { class: 'stack' }, ...s.transfers.map((t) =>
      h('div', { class: 'exp-settle' },
        avatar(nameOf(t.from), hashHue(t.from)),
        h('span', { class: 'exp-settle-txt' },
          h('b', {}, nameOf(t.from)), ' 給 ', h('b', {}, nameOf(t.to))),
        h('span', { class: 'exp-settle-amt' }, fmtMoney(t.amount, base)),
      ))));
  }

  // ---- 每個人 ----
  page.append(h('div', { class: 'section-label' }, '每個人'));
  if (nothingCounted) {
    // 一筆都換算不了時，「付了 NT$0.00・打平」是用 0 冒充算不出來
    page.append(h('p', { class: 'form-hint' }, '查到匯率才算得出誰該收、該付。'));
  } else page.append(h('div', { class: 'stack' }, ...[
    ...members,
    // 已移除的旅伴只在這一趟有帳時才列（付過錢，或淨額不是 0），排在現在的旅伴後面
    ...former.filter((m) => (s.totals.byMember[m.id] || 0) !== 0 || (s.balances[m.id] || 0) !== 0),
  ].map((m) => {
    const bal = s.balances[m.id] || 0;
    const paid = s.totals.byMember[m.id] || 0;
    return h('div', { class: 'exp-person' },
      avatar(m.displayName, hashHue(m.id)),
      h('div', { class: 'exp-person-main' },
        h('div', { style: 'font-weight:700' }, nameOf(m.id)),
        h('div', { class: 'muted sm' }, `付了 ${fmtMoney(paid, base)}`)),
      // balances 已經捨入到最小單位（R5），所以「打平」就是恰好 0。v1.74.6 以前門檻是 0.5：
      // 應付 0.40 顯示成打平，結清方案裡卻又有一筆 0.40。
      h('div', { class: 'exp-person-bal ' + (bal > 0 ? 'pos' : bal < 0 ? 'neg' : '') },
        bal === 0 ? '打平' : (bal > 0 ? `應收 ${fmtMoney(bal, base)}` : `應付 ${fmtMoney(-bal, base)}`)),
    );
  })));

  // ---- 明細 ----
  page.append(h('div', { class: 'section-label' }, '明細'));
  page.append(h('div', { class: 'stack' }, ...list.map((e) => {
    const cat = categoryOf(e.category);
    const partN = (e.participants || []).length;
    return h('button', { class: 'exp-item', onclick: () => openEdit(tripId, e) },
      h('span', { class: 'exp-item-cat' }, cat.emoji),
      h('span', { class: 'exp-item-main' },
        h('span', { class: 'exp-item-title' }, e.title),
        h('span', { class: 'muted sm' }, (normDay(e.day) ? `第 ${normDay(e.day)} 天 · ` : '') + `${nameOf(e.payerId)} 付 · ${partN} 人分`
          + (sharesFallback(e) ? ' · 份數都是 0，先照平均分' : ''))),
      h('span', { class: 'exp-item-amt' }, fmtMoney(e.amount, e.currency)),
    );
  })));

  page.append(h('button', { class: 'btn btn-soft btn-block', style: 'margin-top:16px', onclick: () => changeBase(tripId, base) }, `顯示幣別：${base}（點這裡換）`));
}

async function changeBase(tripId, cur) {
  const C = await loadCurrencies();
  const actions = C.list.map((c) => ({ label: `${c.code}　${c.name}`, value: c.code }));
  actions.push({ label: '取消', value: null });
  const pick = await modal({ title: '用哪個幣別顯示總帳？', actions });
  if (pick) { await store.patch(tripId, { baseCurrency: pick }); toast('已切換'); redraw('quiet'); }
}

// ---------- 記一筆 / 編輯 ----------
// 主頁的「記一筆」（2026-12-24）：在原地開同一張表單，存好留在主頁。還沒有旅伴就分不了帳，照舊帶去分帳頁（那裡講要先加旅伴）
export async function addExpense(tripId) {
  const trip = store.get(tripId);
  if (!trip || !store.membersOf(trip.groupId).length) { navigate(`/trip/${tripId}/expenses`); return; }
  await openEdit(tripId, null, { stay: true });
}

async function openEdit(tripId, existing, { stay = false } = {}) {
  const trip = store.get(tripId);
  const members = store.membersOf(trip.groupId);
  const C = await loadCurrencies();
  const guess = trip.baseCurrency || currencyForCountry(trip.country) || 'TWD';

  const st = existing ? { ...existing } : {
    tripId, groupId: trip.groupId, title: '', category: 'food',
    amount: 0, currency: guess, payerId: members.find((m) => m.id === activeMemberId(tripId))?.id || members[0]?.id || '',   // 多半是自己付的自己記
    participants: members.map((m) => m.id), shares: null,
  };
  let amountStr = existing ? String(existing.amount || '') : '';

  const amountEl = h('div', { class: 'numpad-display' }, amountStr || '0');
  const curBtn = h('button', { class: 'btn btn-soft', onclick: async () => {
    const actions = C.list.map((c) => ({ label: `${c.symbol} ${c.code} ${c.name}`, value: c.code }));
    actions.push({ label: '取消', value: null });
    const pk = await modal({ title: '幣別', actions });
    if (pk) { st.currency = pk; curBtn.textContent = pk; }
  } }, st.currency);

  const titleEl = h('input', { class: 'field', type: 'text', maxlength: 40, placeholder: '例：晚餐、計程車', value: st.title });

  const catRow = h('div', { class: 'quick-pick' });
  const drawCat = () => catRow.replaceChildren(...CATEGORIES.map((c) =>
    h('button', { class: (st.category === c.id ? 'on ' : '') + 'chip-sm', onclick: () => { st.category = c.id; drawCat(); } }, `${c.emoji} ${c.label}`)));
  drawCat();

  const payRow = h('div', { class: 'quick-pick' });
  const drawPay = () => payRow.replaceChildren(...members.map((m) =>
    h('button', { class: (st.payerId === m.id ? 'on ' : '') + 'chip-sm', onclick: () => { st.payerId = m.id; drawPay(); } }, m.displayName)));
  drawPay();

  // 哪一天。旅程進行中，新的一筆預設今天（2026-12-24；原本一律「不標」是投票分歧採的保守做法，Yolin 說這次不用管以前的決定）：
  // 旅途中記帳記的幾乎都是當下花的，不標的話「每天花多少」就沒有它。旅程外照舊「不標」；舊的照它原本存的，不替它補。
  // 天數多的行程（10 天就有 11 顆、佔 5～6 排）平常只放幾顆：旅程中是今天、昨天、不標，其餘按「其他天」才攤開。
  st.day = normDay(st.day);
  const nDays = Math.max(tripDayCount(trip), st.day || 0);
  const nowDay = dayForToday(trip) > 0 && dayForToday(trip) <= nDays ? dayForToday(trip) : null;
  if (!existing && nowDay) st.day = nowDay;
  let allDays = !nowDay && nDays <= 4;
  const dayRow = h('div', { class: 'quick-pick exp-dayrow' });
  const dayChip = (d, text) => h('button', { class: (st.day === d ? 'on ' : '') + 'chip-sm', type: 'button', 'aria-pressed': String(st.day === d),
    dataset: { day: d == null ? '' : String(d) }, onclick: () => { st.day = d; drawDay(); } }, text);
  const dayText = (d) => `第 ${d} 天` + (dayDateText(trip, d) ? ` ${dayDateText(trip, d)}` : '');
  const drawDay = () => {
    if (allDays) { dayRow.replaceChildren(dayChip(null, '不標'), ...Array.from({ length: nDays }, (_, i) => dayChip(i + 1, dayText(i + 1)))); return; }
    const near = nowDay ? [nowDay, nowDay - 1].filter((d) => d > 0) : [];
    dayRow.replaceChildren(...[
      ...near.map((d) => dayChip(d, `${d === nowDay ? '今天' : '昨天'}・第 ${d} 天`)),
      st.day != null && !near.includes(st.day) ? dayChip(st.day, dayText(st.day)) : null,   // 選了別天：那一天留在這一排看得到
      dayChip(null, '不標'),
      h('button', { class: 'chip-sm exp-moredays', type: 'button', onclick: () => { allDays = true; drawDay(); } }, near.length ? '其他天 ▾' : '選哪一天 ▾'),
    ].filter(Boolean));
  };
  drawDay();

  const partWrap = h('div', { class: 'stack' });
  st.participants = st.participants || members.map((m) => m.id);
  st.shares = st.shares || null;
  const drawParts = () => {
    partWrap.replaceChildren(...members.map((m) => {
      const on = st.participants.includes(m.id);
      const w = st.shares ? (st.shares[m.id] ?? '') : '';
      return h('label', { class: 'exp-part' + (on ? ' on' : '') },
        h('input', { type: 'checkbox', checked: on, onchange: (ev) => {
          if (ev.target.checked) { if (!st.participants.includes(m.id)) st.participants.push(m.id); }
          else st.participants = st.participants.filter((x) => x !== m.id);
          drawParts();
        } }),
        h('span', { class: 'exp-part-name' }, m.displayName),
        st.shares ? h('input', {
          class: 'field exp-share', type: 'number', min: 0, step: 1, value: w, placeholder: '份',
          oninput: (ev) => {
            // 負數一律當 0，而且輸入框上就改掉（R2），不留一個看得到、算的時候卻不是它的數字
            const v = Number(ev.target.value) || 0;
            if (v < 0) ev.target.value = '0';
            st.shares[m.id] = Math.max(0, v);
          },
        }) : null,
      );
    }));
  };
  drawParts();

  const splitToggle = h('button', { class: 'btn btn-ghost btn-block', onclick: () => {
    if (st.shares) { st.shares = null; }
    else { st.shares = {}; for (const m of members) st.shares[m.id] = st.participants.includes(m.id) ? 1 : 0; }
    splitToggle.textContent = st.shares ? '改回平均分攤' : '改成自訂比例（填份數）';
    drawParts();
  } }, '改成自訂比例（填份數）');

  const numpad = bigNumpad({
    onKey: (k) => {
      if (k === 'del') amountStr = amountStr.slice(0, -1);
      else if (k === '.') { if (!amountStr.includes('.')) amountStr = (amountStr || '0') + '.'; }
      else { if (amountStr === '0') amountStr = k; else amountStr = (amountStr + k).slice(0, 12); }
      amountEl.textContent = amountStr || '0';
    },
  });

  const body = h('div', { class: 'exp-form' },
    h('div', { class: 'numpad-row' }, curBtn, amountEl),
    numpad,
    field('這筆是什麼', titleEl),
    fieldGroup('分類', catRow),
    fieldGroup('誰付的', payRow),
    // 放在「誰付的」後面：settletest、membergonetest 依順序取第 1、2 排（分類、付款人）
    nDays ? fieldGroup('哪一天', dayRow) : null,
    fieldGroup('分給誰', h('div', {}, partWrap, splitToggle)),
  );

  // 漏填就留在原地講（以前是先關視窗才檢查，打好的品名和分攤全沒了）
  const wrong = () => {
    if (!(parseFloat(amountStr) > 0)) return '金額要大於 0';
    if (!st.participants.length) return '至少選一個人分';
    if (st.shares && st.participants.reduce((s, m) => s + Math.max(0, Number(st.shares[m]) || 0), 0) <= 0) return '份數至少要有一個人大於 0';
    return '';
  };
  const res = await modal({
    title: existing ? '編輯這筆' : '記一筆花費',
    body, sticky: true,
    actions: [
      ...(existing ? [{ label: '刪除', value: 'del', danger: true }] : []),
      { label: '取消', value: null },
      { label: '儲存', value: 'save', primary: true, check: () => { const why = wrong(); if (why) toast(why); return !why; } },
    ],
  });

  if (res === 'del') {
    if (await confirmDialog('刪除這筆花費？', { danger: true, okLabel: '刪除' })) { await deleteExpense(existing.id); toast('已刪除'); redraw('quiet'); }
    return;
  }
  if (res !== 'save') return;
  const amt = parseFloat(amountStr) || 0;
  await saveExpense({ ...st, id: existing?.id, amount: amt, title: titleEl.value.trim() });
  if (stay) { toast(`已記到「分帳」${st.day ? `・第 ${st.day} 天` : ''}`); return; }   // 從主頁叫的：不重畫、不留重畫的原因（不然下次進分帳頁會被當成「剛存檔」）
  toast('已記錄');
  redraw('saved');   // 其餘都從這一頁叫，原因一定由這一頁的下一次畫讀掉
}

// 分帳頁查名字用的函式（見 expenses() 裡的說明）。
function memberNamer(members, former) {
  const now = new Map(members.map((m) => [m.id, m.displayName]));
  const gone = new Map(former.map((m) => [m.id, m.displayName]));
  return (id) => (now.has(id) ? now.get(id)
    : gone.has(id) ? `${gone.get(id) || '旅伴'}（已移除）`
      : '（未指定）');
}

// 包「單一輸入框」用：點標題字會聚焦那個框，這是對的。
function field(label, control) {
  return h('label', { class: 'form-field' }, h('span', { class: 'form-label' }, label), control);
}

// 包「一組控制項」用（一排 chip、勾選清單＋按鈕）：**不能用 <label>**。
// label 會把點擊轉發給裡面第一個控制項——被點的 chip 重繪後離開 DOM，冒泡到 label 時
// 就被轉發給第一顆，選擇落回第一個人；手指落在標題字上也會去點第一顆（v1.74.3 前實測：
// 點「小美」得到「阿公」、點「分給誰」三個字會取消阿公的勾）。class 不變，版面不變。
function fieldGroup(label, control) {
  return h('div', { class: 'form-field', role: 'group', 'aria-label': label }, h('span', { class: 'form-label' }, label), control);
}

function fmtFxDate(s) {
  const d = new Date(s);
  if (isNaN(d)) return s || '';
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

// 大鍵盤
function bigNumpad({ onKey }) {
  const wrap = h('div', { class: 'numpad' });
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
  for (const k of keys) {
    wrap.append(h('button', {
      class: 'numpad-key' + (k === 'del' ? ' numpad-del' : ''), type: 'button',
      onclick: () => onKey(k),
    }, k === 'del' ? '⌫' : k));
  }
  return wrap;
}
