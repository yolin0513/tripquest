// 「資料載入中」的遮罩（v1.136.0；Yolin 2026-12-17：「先透過吉祥物的動畫圖覆蓋住，寫明資料載入中……不要讓畫面一直閃」）。
// 行程頁自動查交通時間時蓋上去：四隻忙碌的吉祥物輪流出現、寫正在做什麼、做到第幾段。
//   · 查得很快（SHOW_AFTER 內就好）不蓋——蓋一下又收掉，本身就是一次閃。
//   · 一定有「先看行程」可以收掉；放著不管最多蓋 MAX_MS，網路很慢也不會被擋在外面。收掉之後照樣在背景查完。
//   · 掛在 body，不掛 #modalRoot：那裡有東西時 app.js 會當成使用者在忙、擋掉開 App 時的自動更新。
import { h } from './ui.js';

export const BUSY_ART = Object.freeze(['map', 'rolls', 'lens', 'scope'].map((n) => `./media/busy/${n}.png`));
const SHOW_AFTER = 400;
const MAX_MS = 20000;

export function busyCover(text) {
  let el = null, closed = false, line = null, say = '';
  const close = () => {
    closed = true;
    clearTimeout(t1); clearTimeout(t2);
    if (el) { el.remove(); el = null; }
  };
  const show = () => {
    if (closed) return;
    line = h('p', { class: 'busy-sub' }, say);
    el = h('div', { class: 'busy-cover', role: 'status' },
      h('div', { class: 'busy-art', 'aria-hidden': 'true' }, ...BUSY_ART.map((src) => h('img', { src, alt: '', width: 150, height: 150 }))),
      h('p', { class: 'busy-text' }, text),
      line,
      h('button', { class: 'btn btn-soft busy-skip', type: 'button', onclick: close }, '先看行程'));
    document.body.append(el);
  };
  const t1 = setTimeout(show, SHOW_AFTER);
  const t2 = setTimeout(close, MAX_MS);
  return { close, progress: (s) => { say = s; if (line) line.textContent = s; } };
}
