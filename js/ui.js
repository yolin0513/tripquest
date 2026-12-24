// DOM / UI 小工具

import { mascot, MASCOT_SPOT, moveMascot } from './glyphs.js';

// 只允許的網址協定（擋 javascript: / data:text 等注入向量；blob:/data:image 用於本機照片）
const SAFE_URL = /^(https?:|blob:|mailto:|tel:|geo:|#|\.?\/|data:image\/)/i;
const URL_ATTRS = new Set(['href', 'src', 'xlink:href', 'formaction', 'action', 'poster']);

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (URL_ATTRS.has(k)) {
      // 網址屬性：不合白名單就丟掉（避免 javascript: 之類）
      if (SAFE_URL.test(String(v).trim())) el.setAttribute(k, v);
    }
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}
// h() 不再支援 `html:` prop —— 動態字串一律走 textNode。
// 需要內嵌標記的地方（只有進度環的靜態 SVG）用下面 svgEl()，且輸入必須是本檔案內的常數字串。

// 灰色說明只留一行，其餘收進 ⓘ（2026-12-10 12:16 定案順序 8）：點 ⓘ 才在下面展開補充，再點收起。
// tag 用 p 或 div（開關列裡要 div）；more 留空就只是一行說明、不放 ⓘ
export function hintMore(short, more = '', { tag = 'p', cls = 'form-hint' } = {}) {
  const box = h(tag, { class: cls + ' hint1' }, h('span', { class: 'hint1-t' }, short));
  if (!more) return box;
  const extra = h('span', { class: 'hint-more', hidden: true }, more);
  const btn = h('button', { class: 'hint-i', type: 'button', 'aria-label': '更多說明', 'aria-expanded': 'false', onclick: (e) => {
    e.preventDefault(); e.stopPropagation();                // 開關列（label）裡點 ⓘ 不要順便切開關
    extra.hidden = !extra.hidden; btn.setAttribute('aria-expanded', String(!extra.hidden));
  } }, 'ⓘ');
  box.append(btn, extra);
  return box;
}

export function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
export function mount(node, ...children) { clear(node); node.append(...children.flat().filter(Boolean)); }

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

let toastTimer = null;
export function toast(msg, ms = 2400) {
  const el = document.getElementById('toast');
  if (!el) return;
  donePoseOff(el);   // 上一則帶吉祥物的提示（toastDone）還沒消失又來一則：牠跟著那一則走
  el.textContent = msg;
  el.hidden = false;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => { el.hidden = true; donePoseOff(el); }, 250);
  }, ms);
}

// 完成時刻的吉祥物（2026-12-11 Yolin「那兩項都做」(A)：住宿存好、加入景點、設定精靈完成）：
// 跟提示訊息（#toast）一起出現、一起消失——扣在那一條提示的上緣（mountPose，置中），所以尺寸（新姿勢一律 POSE_K）與位置固定、
// 只出現約 2.6 秒；提示本來就浮在分頁列上方、不蓋按鈕，圖本身 pointer-events: none（點不到、不擋底下的東西）。
// 探上來一次（cheer soft；減少動態效果時不動）。圖載不到：只有提示字（跟沒有吉祥物以前一樣）。
// 只有這三個地方用：都是「剛完成一件事」，跟「完成時刻與空狀態」的定案一致。kind 是 js/peeks.js 的新姿勢。
export const DONE_POSE = Object.freeze({ stay: 'suitcase', spot: 'map', wizard: 'star' });
export function toastDone(msg, moment) {
  toast(msg, 2600);
  const kind = DONE_POSE[moment];
  const el = document.getElementById('toast');
  if (!el || !kind) return;
  const shown = msg;
  import('./peeks.js').then((pk) => {
    if (el.hidden || el.textContent !== shown) return;   // 已經換成別則提示（或已經收掉）：不補掛
    // 一個畫面只放一張（規劃第 2 節）：頁面上已經有別張新姿勢（例：找景點搜不到時「手動輸入」上的湯圓）就只留字。
    // 精靈走完沒有景點那一種，這一道與 js/views/findspot.js 的「沒有景點就不給 wizard」互為備援，單獨移除不保證紅；移除前確認另一道仍在
    // v1.142.2（Yolin 2026-12-18：「行李箱那邊維持，鬍鬚只是出來一下子沒關係」）：按鈕上固定坐著的那幾隻（js/perch.js）不算，完成提示照樣出來
    if (document.querySelector('#app .pose-host > .gl-peek:not(.perch)')) return;
    const pose = pk.pose(kind, 'c');
    pose.classList.add('toast-pose');
    pose.dataset.moment = moment;   // 不吃點擊寫在 CSS（#toast > .toast-pose），只寫一處
    mountPose(el, pose);
    pk.cheer(pose, { soft: true });
  }).catch(() => {});
}
function donePoseOff(el) {
  const p = el.querySelector('.toast-pose');
  if (p) unmountPeek(p);
}

// 通用互動對話框。回傳 Promise，resolve 值由呼叫端的按鈕決定。
// action.check：回 false 就不關（例：金額沒填）；sticky：點視窗外面不關（填到一半的表單，誤觸就全沒了）
export function modal({ title, body, actions, closeX = false, expose = null, sticky = false }) {
  const root = document.getElementById('modalRoot');
  return new Promise((resolve) => {
    const close = (val) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(val); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    if (expose) expose(close);
    const card = h('div', { class: 'modal-card', role: 'dialog', 'aria-modal': 'true' },
      closeX ? h('button', { class: 'modal-x', 'aria-label': '關閉', onclick: () => close(null) }, '✕') : null,
      title && h('h2', { class: 'modal-title' }, title),
      h('div', { class: 'modal-body' }, body),   // body 可為字串（→ textNode）或節點
      h('div', { class: 'modal-actions' },
        ...(actions || [{ label: '好', value: true, primary: true }]).map((a) =>
          h('button', {
            class: 'btn' + (a.primary ? ' btn-primary' : '') + (a.danger ? ' btn-danger' : ''),
            onclick: () => { if (!a.check || a.check() !== false) close(a.value); },
          }, a.label)
        )
      )
    );
    const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (!sticky && e.target === overlay) close(null); } }, card);
    root.append(overlay);
    document.addEventListener('keydown', onKey);
    const focusable = card.querySelector('input, textarea, button.btn-primary, button');
    // 人已經點進視窗裡的某一格（例：貼上視窗的輸入框）就不搶走
    if (focusable) setTimeout(() => { if (!card.contains(document.activeElement)) focusable.focus(); }, 30);
  });
}

// 平滑捲到某個位置。行程頁的「捲到今天」與底部分頁的「再按一次回到最上面」共用。
// top 可以給函式：每一格重新問一次要捲到哪（捲的途中上面的內容還在長高時，才停得準；調整行程用）。
export function smoothScrollTo(top) {
  const to = typeof top === 'function' ? top : () => top;
  // 尊重系統／App 的「減少動態效果」：直接跳過去，不做動畫
  if (document.documentElement.classList.contains('reduce-motion')) {
    window.scrollTo(0, to());
    return;
  }
  const from = window.scrollY;
  const dur = 320;                       // 要快：長輩不喜歡畫面慢慢飄
  const t0 = performance.now();
  let cancelled = false;

  // 使用者一碰畫面就讓給他，不要跟他搶
  const stop = () => { cancelled = true; };
  const opts = { passive: true };
  window.addEventListener('touchstart', stop, opts);
  window.addEventListener('wheel', stop, opts);
  window.addEventListener('keydown', stop);
  const cleanup = () => {
    window.removeEventListener('touchstart', stop, opts);
    window.removeEventListener('wheel', stop, opts);
    window.removeEventListener('keydown', stop);
  };

  const step = (now) => {
    if (cancelled) { cleanup(); return; }
    const p = Math.min(1, (now - t0) / dur);
    window.scrollTo(0, from + (to() - from) * (1 - Math.pow(1 - p, 3)));   // ease-out
    if (p < 1) requestAnimationFrame(step);
    else cleanup();
  };
  requestAnimationFrame(step);
}

// 從一串選項裡挑一個。選項做成大按鈕（長輩點得到），內容多的時候靠 .modal-body 捲動。
// options: [{ value, label, sub?, tag? }]，回傳選到的 value；取消回傳 undefined。
export function chooseFrom({ title, hint, options, value }) {
  const root = document.getElementById('modalRoot');
  return new Promise((resolve) => {
    const overlay = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === overlay) close(undefined); } });
    const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(undefined); };

    const body = h('div', {}, hint ? h('p', { class: 'sm muted', style: 'margin:0 0 12px' }, hint) : null);
    for (const o of options) {
      const on = o.value === value;
      body.append(h('button', { class: 'pick-row' + (on ? ' on' : ''), onclick: () => close(o.value) },
        h('span', { class: 'pick-row-main' },
          h('span', { class: 'pick-row-label' }, o.label),
          o.sub ? h('span', { class: 'muted sm' }, o.sub) : null,
        ),
        o.tag ? h('span', { class: 'pick-row-tag' }, o.tag) : null,
        on ? h('span', { class: 'pick-row-tick' }, '✓') : null,
      ));
    }

    overlay.append(h('div', { class: 'modal-card', role: 'dialog', 'aria-modal': 'true' },
      h('h2', { class: 'modal-title' }, title),
      h('div', { class: 'modal-body' }, body),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn', onclick: () => close(undefined) }, '取消')),
    ));
    root.append(overlay);
    document.addEventListener('keydown', onKey);
  });
}

export async function confirmDialog(message, { danger = false, okLabel = '確定', cancelLabel = '取消' } = {}) {
  return modal({
    // pre-line：訊息裡的換行要真的換行（確認匯出照片、發布相簿都會列好幾條）
    body: h('p', { style: 'white-space:pre-line' }, message),
    actions: [
      { label: cancelLabel, value: false },
      { label: okLabel, value: true, primary: !danger, danger },
    ],
  });
}

export async function promptDialog(message, { value = '', placeholder = '', okLabel = '確定', multiline = false, hint = '' } = {}) {
  const input = multiline
    ? h('textarea', { class: 'field', rows: 4, placeholder })
    : h('input', { class: 'field', type: 'text', placeholder, value });
  input.value = value;
  const res = await modal({
    body: h('div', {}, h('p', { style: 'margin:0 0 8px' }, message), input,
      hint ? h('p', { class: 'form-hint', style: 'margin:8px 0 0' }, hint) : null),
    actions: [
      { label: '取消', value: false },
      { label: okLabel, value: true, primary: true },
    ],
  });
  return res ? input.value.trim() : null;
}

// 一個視窗填好幾格（2026-12-18）。以前是連開兩個視窗，第二個按「取消」照樣存，改名時還會把電話清掉。
// fields：[{ key, label, value, placeholder, type, multiline, required }]；回 { key: 字 }，取消回 null
export async function formDialog({ title, fields, okLabel = '確定' }) {
  const ins = fields.map((f) => {
    const el = f.multiline ? h('textarea', { class: 'field', rows: 3, placeholder: f.placeholder || '' })
      : h('input', { class: 'field', type: f.type || 'text', placeholder: f.placeholder || '' });
    el.value = f.value || '';
    return el;
  });
  const res = await modal({
    title, sticky: true,
    body: h('div', { class: 'form-dialog' }, ...fields.map((f, i) => h('label', { class: 'form-field' }, h('span', { class: 'form-label' }, f.label), ins[i]))),
    actions: [{ label: '取消', value: false }, { label: okLabel, value: true, primary: true, check: () => {
      const i = fields.findIndex((f, k) => f.required && !ins[k].value.trim());
      if (i < 0) return true;
      toast(`${fields[i].label}要填`); ins[i].focus();
      return false;
    } }],
  });
  return res ? Object.fromEntries(fields.map((f, i) => [f.key, ins[i].value.trim()])) : null;
}

// 貼上（v1.135.0；Yolin 2026-12-17：「請回復成按下按鈕後跑出貼上的視窗以及貼上按鈕，現在這個按鈕模式會造成誤會」）。
// 金鑰、邀請連結共用：按鈕 → 馬上開視窗（輸入框，右邊一顆小的「貼上」；v1.136.0 Yolin 2026-12-17）→ 按「貼上」把剪貼簿填進輸入框 → 按確定。
// iPhone 在「貼上」那一下還會跳出系統自己的「貼上」小框（網頁讀剪貼簿一定要再點一次，關不掉），所以視窗裡先講明；
// 視窗已經開著，系統小框不會再被後來才開的視窗蓋掉（v1.103 當時的問題）。
// readText() 必須在按下去那一刻、第一個 await 之前發出，才算使用者按的。
export function pasteButton(field, status) {
  return h('button', { class: 'btn btn-soft paste-btn', type: 'button', onclick: () => {
    let clip = null;
    try { if (navigator.clipboard && navigator.clipboard.readText) clip = navigator.clipboard.readText(); } catch { /* 沒有剪貼簿 API */ }
    if (!clip) { status.textContent = '這個瀏覽器不能幫你貼。請長按輸入框，選「貼上」。'; return; }
    status.textContent = '如果跳出「貼上」，再點它一下。';
    clip.then((raw) => {
      const got = String(raw || '').trim();
      if (!got) { status.textContent = '剪貼簿是空的，先去複製再回來按一次。'; return; }
      field.value = got;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      status.textContent = field.type === 'password' ? '已貼上（為了安全只顯示成點點）。' : '已貼上。';
    }, () => { status.textContent = '沒有讀到剪貼簿。再按一次，或長按輸入框選「貼上」。'; });
  } }, '貼上');
}
// 回貼上的字；取消回 null；沒貼東西就按確定回空字串
export async function pasteDialog({ title, hint = '', okLabel = '確定', placeholder = '', multiline = false, secret = false }) {
  const field = multiline
    ? h('textarea', { class: 'field', rows: 4, placeholder })
    : h('input', { class: 'field' + (secret ? ' mono' : ''), type: secret ? 'password' : 'text', autocomplete: 'off', spellcheck: false, placeholder });
  const status = h('p', { class: 'form-hint paste-status', role: 'status' }, '先複製好，再按「貼上」。');
  const res = await modal({
    title,
    body: h('div', {}, h('div', { class: 'paste-row' }, field, pasteButton(field, status)), status, hint ? h('p', { class: 'form-hint' }, hint) : null),
    actions: [{ label: '取消', value: false }, { label: okLabel, value: true, primary: true }],
  });
  return res ? field.value.trim() : null;
}

// 等待時放在字旁邊的小張忙碌吉祥物（v1.145.0；Yolin 2026-12-18：「需要查詢或等待一小段時間的地方…加上吉祥物忙碌圖片，規格先縮小放文字旁」）。
// kind 照情境挑（他定的：「連線中不要是查地圖的樣子，要是像拿著天線找訊號那樣」）：
//   map 看地圖、rolls 抱地圖卷、lens 放大鏡找、scope 望遠鏡看遠方（這四張同 js/busycover.js）；
//   antenna 舉天線找訊號（連線、同步）、list 讀清單（匯入行程表）、craft 剪底片（做相簿、影片、海報）、upload 抱照片跑（照片上傳下載）。
// 緊急求助頁不放（12-17 定案：真的出事時看的）。圖載不到就什麼都沒有，字照舊在。
export const BUSY_KINDS = Object.freeze(['map', 'rolls', 'lens', 'scope', 'antenna', 'list', 'craft', 'upload']);
export function busyIco(kind, size = 32) {
  const k = BUSY_KINDS.includes(kind) ? kind : 'map';
  const img = h('img', { class: 'busy-ico', src: `./media/busy/${k}.png`, alt: '', width: size, height: size, 'aria-hidden': 'true' });
  img.dataset.kind = k;
  img.onerror = () => img.remove();
  return img;
}

// SVG 進度環
// 等待中的畫面一定要有字。長輩看到一顆沒有說明的轉圈圈，會以為當掉了就把 App 關掉
// —— 而關掉的往往正是「本來再等三秒就好了」的那一次。
// 2026-11-13 起轉圈上面站一隻吉祥物（載入中那一隻，見 js/glyphs.js 的 MASCOT_SPOT）；字照舊一定要有。
export function spinnerBox(text, sub = '') {
  const box = h('div', { class: 'center-fill wait-box', style: 'min-height:140px' },
    mascot(MASCOT_SPOT.loading, 84),
    h('div', { class: 'spinner' }),
    h('p', { class: 'wait-text' }, text),
    sub ? h('p', { class: 'muted sm', style: 'margin:6px 0 0;text-align:center' }, sub) : null,
  );
  moveMascot(box.firstChild);   // 鷹拿望遠鏡左右慢慢看，等待時一直重複（v1.85.0）；減少動態效果時不動
  return box;
}

export function ring(ratio, { size = 44, stroke = 5, label } = {}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(1, ratio)));
  const done = ratio >= 1;
  return h('div', { class: 'ring' + (done ? ' ring-done' : ''), style: `width:${size}px;height:${size}px` }, ...[
    fromSVG(`<svg viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--ring-track)" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--ring-fill)" stroke-width="${stroke}"
        stroke-linecap="round" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"
        transform="rotate(-90 ${size / 2} ${size / 2})"/>
    </svg>`),
    h('span', { class: 'ring-label' }, done ? '✓' : (label ?? Math.round(ratio * 100) + '%')),
  ]);
}

// 只給進度環用：str 必須是本檔案內以數值內插組成的常數 SVG 字串，不接受外部輸入。
function fromSVG(str) {
  const wrap = document.createElement('div');
  wrap.innerHTML = str.trim();
  return wrap.firstChild;
}

export function avatar(name, hue) {
  const ch = (name || '?').trim().slice(0, 1).toUpperCase();
  return h('span', {
    class: 'avatar',
    style: `--h:${hue ?? 210}`,
    title: name,
  }, ch);
}

export function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return (n / 1024 ** i).toFixed(i ? 1 : 0) + ' ' + u[i];
}

export function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso + (iso.length <= 10 ? 'T00:00:00' : ''));
  if (isNaN(d)) return iso;
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

// 把吉祥物的探頭圖（js/peeks.js 的 peek）掛到卡片或照片外框上（2026-11-13 第四段之二）：
// 圖是卡片的子元素（點吉祥物＝點卡片）；卡片掛 .has-peek、帶 --pk-rise，CSS 照這個高度在卡片上面留空間，
// 吉祥物露出來的那一塊才不會壓到上一個區塊。放在這裡而不是 peeks.js：呼叫的一方都已經有 ui.js，peeks.js 才能用到時才載。
export function mountPeek(host, el) {
  host.classList.add('has-peek');
  host.style.setProperty('--pk-rise', el.style.getPropertyValue('--pk-rise'));
  host.append(el);
  return host;
}
// 新姿勢（js/peeks.js 的 pose()）掛到按鈕或卡片上：跟 mountPeek 一樣，另外標 .pose-host——
// 宿主上面留出牠露出來的高度（CSS .pose-host），不必每個宿主各寫一條。點牠＝點宿主（圖是宿主的子元素）。
export function mountPose(host, el) {
  mountPeek(host, el);
  host.classList.add('pose-host');
  return host;
}
// 拿掉一張掛上去的探頭圖，宿主回到沒掛時的樣子（主頁下雨／下雪那一句的探頭圖晚到時，新姿勢的下一站卡／倒數卡那一張讓位）
export function unmountPeek(el) {
  const host = el && el.parentNode;
  if (!host) return;
  el.remove();
  host.classList.remove('has-peek', 'pose-host');
  host.style.removeProperty('--pk-rise');
}

// 成就慶祝畫面
// withMascot：把打勾的圓換成吉祥物（完成任務那一隻，見 js/glyphs.js 的 MASCOT_SPOT）——完成任務、解鎖新徽章（addphoto.js）；
// 其他慶祝照舊是打勾。
// btnPeek：從第一顆按鈕上緣探頭的那一張（v1.95.0 解鎖新徽章：小鳳不再站在標題上，改扣在「太棒了」上緣；js/peeks.js 做好、呼叫的一方決定動不動）。
//   有給、也有按鈕：標題上面不再放整隻；按鈕上面留出牠露出來的高度（CSS .celebrate .btn.has-peek）。點牠＝點那顆按鈕。
//   （v1.85.0～v1.94.0 的 move：標題上面那一隻原地彈跳兩下——只有解鎖新徽章用，v1.95.0 換成這個，move 一起拿掉。）
// peek：完成任務時的探頭圖（js/peeks.js；呼叫的一方挑好哪一張）。有照片就掛在照片上緣、標題上面不再另外放一隻；
// 沒拿到照片（縮圖讀不到）就照舊在標題上面放整隻（MASCOT_SPOT.done）。
// say：探頭的那一隻講的那一句（js/says.js 的 sayOnPeek 做好的元素，v1.87.0）。只在照片上有探頭圖時放（對話框要指著牠）；
// 沒拿到照片就不放——標題上面那一隻沒有對話框的位置。
export function celebrate({ title, lines = [], photoURL, actions = [], withMascot = false, btnPeek = null, peek = null, say = null }) {
  const root = document.getElementById('modalRoot');
  return new Promise((resolve) => {
    const close = (v) => { wrap.remove(); conf.remove(); resolve(v); };
    const conf = confetti();
    const onPhoto = !!(withMascot && peek && photoURL);
    const onBtn = !!(withMascot && !onPhoto && btnPeek && actions.length);
    const photo = photoURL ? h('img', { class: 'celebrate-photo', src: photoURL, alt: '' }) : null;
    const shot = onPhoto ? mountPeek(h('div', { class: 'celebrate-shot' }, photo), peek) : null;
    if (shot && say) { shot.append(say); shot.classList.add('has-say'); }   // 照片上面要留得下那一句：見 roomForSay（放進畫面之後才量得到）
    const wrap = h('div', { class: 'celebrate' },
      onPhoto || onBtn ? null
        : withMascot
          ? h('div', { class: 'celebrate-mascot' }, mascot(MASCOT_SPOT.done, 132))
          : h('div', { class: 'celebrate-badge' }, '✓'),
      h('h2', {}, title || '完成了！'),
      ...lines.map((l) => h('p', {}, l)),
      onPhoto ? shot : photo,
      ...actions.map((a, i) => {
        const b = h('button', {
          class: 'btn ' + (a.primary ? 'btn-primary' : 'btn-soft') + ' btn-block btn-big',
          onclick: () => close(a.value),
        }, a.label);
        return onBtn && i === 0 ? mountPeek(b, btnPeek) : b;
      }),
    );
    root.append(conf, wrap);
    if (shot && say) roomForSay(shot, say);
    if (navigator.vibrate) { try { navigator.vibrate([40, 60, 40]); } catch { /* noop */ } }
    if (!actions.length) setTimeout(() => close(null), 2200);
  });
}

// 慶祝畫面那一句（.say-pk）絕對定位在照片上緣上面，照片上面要留的高度＝
//   max(探頭圖露出來的高度＋40, 那一句的高度＋10（離照片上緣）＋8（離上面那一行字）)。
// 那一句排成幾行要看螢幕寬、探頭的是哪一張（--say-off）、字數——CSS 算不到，放進畫面之後量了再設。
// （v1.87.0 第一版在 CSS 寫死「露出來的高度＋40」：320 寬、夜市那一張、全部拍完排成四行，疊到上面那一行 20px，saytest S18 量到。）
// 轉螢幕時跟著重算；畫面關掉（不在頁面上了）就停。只改版面、不是動畫（動畫照舊只動 opacity／transform）。
function roomForSay(shot, say) {
  const rise = parseFloat(shot.style.getPropertyValue('--pk-rise')) || 0;
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => fit()) : null;
  const fit = () => {
    if (!shot.isConnected) { if (ro) ro.disconnect(); return; }
    shot.style.marginTop = `${Math.max(rise + 40, say.offsetHeight + 10 + 8)}px`;
  };
  fit();
  if (ro) ro.observe(say);
}

function confetti() {
  const wrap = h('div', { class: 'confetti' });
  // 減少動態效果：連產生都不產生。只靠 CSS 把時間壓成 0 的話，60 片會在一瞬間跳到畫面底下，
  // 那一瞬間的閃動正是要避免的。
  if (document.documentElement.classList.contains('reduce-motion')) return wrap;
  const colors = ['#4f8dff', '#ffb454', '#4fd6a6', '#ff6b8b', '#c58bff'];
  for (let i = 0; i < 60; i++) {
    wrap.append(h('i', {
      style: `left:${Math.random() * 100}%;background:${colors[i % colors.length]};` +
        `animation-duration:${1.6 + Math.random() * 1.8}s;animation-delay:${Math.random() * 0.5}s`,
    }));
  }
  setTimeout(() => wrap.remove(), 4200);
  return wrap;
}

export const KIND_META = {
  building: { icon: '🏛️', label: '建築' },
  food: { icon: '🍜', label: '美食' },
  thing: { icon: '📿', label: '事物' },
  view: { icon: '🌄', label: '風景' },
  culture: { icon: '🎎', label: '文化' },
  group: { icon: '👥', label: '合照' },
  custom: { icon: '✨', label: '自訂' },
};

// 數字跟它的單位黏在一起，不讓瀏覽器在中間斷行（2026-09-25）：「共 3／天」「完成 3／個以上」這種短片語被拆開，讀起來會卡。
// 用不斷行空白（U+00A0）取代一般空白。不用 white-space: nowrap 套整個元素——窄螢幕加特大字時整行斷不了，會畫出框外。
export const NBSP = String.fromCharCode(160);
export const qty = (n, unit) => `${n}${NBSP}${unit}`;             // 3 張、14 個
export const nth = (n, unit) => `第${NBSP}${n}${NBSP}${unit}`;     // 第 1 天
// 一小段字整塊換行（v1.146.0）：這一行放不下就整塊移到下一行；整塊比一行還寬（窄螢幕＋大字）才在裡面折，不會畫出框外（樣式 .chunk）
export const chunk = (text) => h('span', { class: 'chunk' }, text);
// 「完成 12 · 拍 12 張 · 互動 6」這種一串短項目：每一項是一塊、分隔點跟著前一項——
// 折行時不會變成「互／動 6」，下一行也不會用分隔點開頭。整串字跟直接用「 · 」接起來的一樣
export const dotted = (parts) => parts.filter(Boolean).flatMap((p, i, all) => (i === all.length - 1 ? [chunk(p)] : [chunk(`${p} ·`), ' ']));
