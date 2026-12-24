// 日期列：所有天數排成一列、黏在標題列下面、一直看得到（不是下拉選單、也不是上一天／下一天的箭頭——
// 那兩種會把「這趟有幾天」藏起來）。天數多時橫向捲，選中的那格會捲進畫面。
// 任務頁、行程分頁、調整行程共用（2026-12-24 從 js/views/trip.js 搬出來）。
import * as store from './store.js';
import { h } from './ui.js';
import { weekdayLabel, dayRoute } from './tripday.js';
import { paperPlane } from './glyphs.js';

// 行程有幾天（開始到結束，含頭尾）；缺日期或倒過來就 0
export function tripSpanDays(t) {
  if (!t.startDate || !t.endDate) return 0;
  const a = new Date(t.startDate + 'T00:00:00'), b = new Date(t.endDate + 'T00:00:00');
  const n = Math.round((b - a) / 86400000) + 1;
  return Number.isFinite(n) && n > 0 && n < 400 ? n : 0;
}

// 第 day 天的日期「12/24」；沒設出發日就是空字串
export function dayDate(t, day) {
  if (!t.startDate) return '';
  const d = new Date(t.startDate + 'T00:00:00');
  d.setDate(d.getDate() + (day - 1));
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function dayProgress(daySpots) {
  let done = 0, total = 0;
  for (const s of daySpots) { const p = store.spotProgress(s.id); done += p.done; total += p.total; }
  return { done, total };
}

// overview：最前面多一格「總覽」（整趟所有天畫在同一張地圖；Yolin 2026-11-05 選 A），它是「全部」，各天是它的細目。
// planning：調整行程用的——還沒排的天寫「還沒排」、用虛線框，不放紙飛機（那一列已經黏在畫面上，越矮越好）。
export function dayStrip(dayNums, byDay, t, { todayDay, sel, onPick, overview = false, planning = false }) {
  const cells = new Map();
  if (overview) {
    cells.set(0, h('button', { class: 'ds-day ds-all', dataset: { day: '0' }, 'aria-label': `總覽，全部 ${dayNums.length} 天的地圖`, onclick: () => onPick(0) },
      h('span', { class: 'ds-num' }, '總覽'),
      h('span', { class: 'ds-sub' }, `全部 ${dayNums.length} 天`)));
  }
  for (const d of dayNums) {
    const list = byDay.get(d) || [];
    const dp = dayProgress(list);
    const done = !planning && dp.total > 0 && dp.done === dp.total;
    const dstr = dayDate(t, d);
    const wk = weekdayLabel(t.startDate, d);
    const isToday = todayDay === d && todayDay > 0;
    const empty = planning && !list.length;
    // 2026-11-05 Yolin：日期列不列站名（原本第三行是當天第一站）。讀屏的 aria-label 照樣念得到第一站。
    const first = dayRoute(list.slice(0, 1));
    cells.set(d, h('button', {
      class: 'ds-day' + (isToday ? ' is-today' : '') + (done ? ' done' : '') + (empty ? ' is-empty' : ''),
      dataset: { day: String(d) },
      'aria-label': `第 ${d} 天${dstr ? '，' + dstr + (wk ? ' ' + wk : '') : ''}${isToday ? '，今天' : ''}${first ? '，從' + first + '開始' : ''}${done ? '，全部完成' : ''}${empty ? '，還沒排' : ''}`,
      onclick: () => onPick(d),
    },
      h('span', { class: 'ds-num' }, `第 ${d} 天`),
      // 2026-11-05 Yolin 挑版本一：「第 N 天」大字＋小字日期，**不顯示星期**（讀屏的 aria-label 照樣念星期）
      h('span', { class: 'ds-sub' }, empty ? '還沒排' : isToday ? '今天' : (dstr || (done ? '✓ 完成' : `${list.length} 站`))),
    ));
  }
  // 紙飛機（原創圖形，js/glyphs.js）：停在選中那一格正上方、機頭朝右（下一天）；換天時飛過去（減少動態時直接跳）
  const plane = planning ? null : h('span', { class: 'ds-plane', 'aria-hidden': 'true' }, paperPlane());
  // v1.135.0（Yolin 2026-12-17：「橫軸請加上一個滾輪進度條，讓使用者看得出來那邊可以滑動」）：自己畫一條——
  // iPhone 的原生捲軸只在捲的時候閃一下、樣式也改不了。看得完整排（不能捲）就不出現。放在日期列原本的下邊距裡，高度不變。
  const track = h('div', { class: 'ds-track' }, plane, ...cells.values());
  const thumb = h('i'), bar = h('div', { class: 'ds-bar', 'aria-hidden': 'true', hidden: true }, thumb);
  const el = h('nav', { class: 'daystrip' + (planning ? ' is-planning' : ''), 'aria-label': `共 ${dayNums.length} 天，選一天看行程` }, track, bar);
  const paintBar = () => {
    const all = track.scrollWidth, see = track.clientWidth;
    bar.hidden = !(see > 0 && all > see + 1);
    if (bar.hidden) return;
    thumb.style.width = (see / all) * 100 + '%';
    thumb.style.left = Math.max(0, Math.min(1 - see / all, track.scrollLeft / all)) * 100 + '%';
  };
  track.addEventListener('scroll', paintBar, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(paintBar).observe(track);
  const select = (d) => {
    for (const [n, c] of cells) {
      c.classList.toggle('on', n === d);
      c.setAttribute('aria-pressed', String(n === d));
    }
    const c = cells.get(d);
    if (c && plane) plane.style.left = (c.offsetLeft + c.offsetWidth / 2) + 'px';
    // 選中的那一格捲進日期列中央（只捲日期列，不捲整頁）
    if (c && el.isConnected) {
      const target = c.offsetLeft - (track.clientWidth - c.offsetWidth) / 2;
      track.scrollTo({ left: Math.max(0, target), behavior: document.documentElement.classList.contains('reduce-motion') ? 'auto' : 'smooth' });
    }
  };
  select(sel);
  // 第一次畫上去時還沒有版面，等掛上之後再把選中那格捲進來。
  // 黏住的位置照標題列**實際**的高度：它是 min-height，還加了 iPhone 瀏海的安全區、字級大時也會長高，
  // 寫死 --topbar-h 的話日期列會滑進標題列底下被蓋住。
  requestAnimationFrame(() => {
    const tb = document.getElementById('topbar');
    if (tb) el.style.top = tb.offsetHeight + 'px';
    select(sel);
    paintBar();
  });
  return { el, select, track };
}
