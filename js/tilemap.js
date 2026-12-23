// 小型圖磚地圖（2026-11-05，3 代理投票 2:1「自己寫」，見 docs/VOTE_2026-11-05_地圖顯示.md）。
// 範圍鎖死（投票的守法）：整數縮放層級、北朝上、不旋轉、不慣性；縮放只用按鈕（雙指縮放第二版）；
// **單指上下滑照樣捲頁面**（touch-action: pan-y），拖地圖用雙指或滑鼠。超出這些就重開投票、改用函式庫。
//
// 圖磚：OpenStreetMap 官方圖磚。條款（operations.osmfoundation.org/policies/tiles/）要點：
// 著作權字樣要看得到、不能藏；遵守快取標頭；**禁止預先下載區域**——所以這裡只載「現在畫面上要的」那幾張，
// 而且要等地圖捲進畫面才載（不看的那天不抓）。測試用 window.__TQ_TILE_URL 換成本機假圖（同 __TQ_GEO_ENDPOINT 的慣例）。
import { h } from './ui.js';

export const TILE = 256;
export const Z_MIN = 2, Z_MAX = 18, Z_ONE = 15, Z_FIT_MAX = 16;
const tileURL = () => (typeof window !== 'undefined' && window.__TQ_TILE_URL) || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

// ---------- 純函式：Web Mercator（世界座標＝第 z 層的像素） ----------
export const worldSize = (z) => TILE * 2 ** z;
export function toWorld(lat, lng, z) {
  const s = worldSize(z);
  const la = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const r = (la * Math.PI) / 180;
  return { x: ((lng + 180) / 360) * s, y: ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * s };
}
export function fromWorld(x, y, z) {
  const s = worldSize(z);
  const lng = (x / s) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / s))) * 180) / Math.PI;
  return { lat, lng };
}
// 把所有點框進 w×h（留 pad）的最大整數層級；只有一點用 Z_ONE。pad 可以給 [左右, 上下]（圖釘上下比左右佔地方）
export function fitView(pts, w, h, pad = 36, max = Z_FIT_MAX) {
  if (!pts.length) return null;
  const [px, py] = Array.isArray(pad) ? pad : [pad, pad];
  let z = pts.length === 1 ? Math.min(max, Z_ONE) : max;
  if (pts.length > 1) {
    for (; z > Z_MIN; z--) {
      const ws = pts.map((p) => toWorld(p.lat, p.lng, z));
      const sx = Math.max(...ws.map((p) => p.x)) - Math.min(...ws.map((p) => p.x));
      const sy = Math.max(...ws.map((p) => p.y)) - Math.min(...ws.map((p) => p.y));
      if (sx <= w - 2 * px && sy <= h - 2 * py) break;
    }
  }
  // 中心取世界座標的外框中點（Mercator 下緯度的中點不是畫面的中點）
  const ws = pts.map((p) => toWorld(p.lat, p.lng, z));
  return { z, cx: (Math.min(...ws.map((p) => p.x)) + Math.max(...ws.map((p) => p.x))) / 2, cy: (Math.min(...ws.map((p) => p.y)) + Math.max(...ws.map((p) => p.y))) / 2 };
}
// 畫面要的圖磚：x 方向繞回、y 超出世界的不要
export function tilesFor(view, w, h) {
  const n = 2 ** view.z;
  const left = view.cx - w / 2, top = view.cy - h / 2;
  const x0 = Math.floor(left / TILE), x1 = Math.floor((left + w - 1) / TILE);
  const y0 = Math.max(0, Math.floor(top / TILE)), y1 = Math.min(n - 1, Math.floor((top + h - 1) / TILE));
  const out = [];
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
    out.push({ z: view.z, x: ((tx % n) + n) % n, y: ty, left: tx * TILE - left, top: ty * TILE - top });
  }
  return out;
}

// ---------- 元件 ----------
// opts.height：地圖高（px）。回傳 { el, project, fit, focus, zoomBy, onRender, onStatus, onTap, home }。
// googleMap 有的 slim（收掉 ＋／－）這裡沒有：免費地圖不能兩指縮放，那兩顆拿掉就沒有辦法放大。
export function tileMap({ height = 260, onHome = null } = {}) {
  const tiles = h('div', { class: 'tm-tiles', 'aria-hidden': 'true' });
  const over = h('div', { class: 'tm-over' });
  const btn = (cls, label, txt, fn) => h('button', { class: 'tm-btn ' + cls, type: 'button', 'aria-label': label, title: label, onclick: fn }, txt);
  const ctrls = h('div', { class: 'tm-ctrls' },
    btn('tm-zin', '放大', '＋', () => zoomBy(1)),
    btn('tm-zout', '縮小', '－', () => zoomBy(-1)),
    btn('tm-home', '回到整天路線', '⌂', () => { home(); if (onHome) onHome(); }));
  const attr = h('div', { class: 'tm-attr' }, '© ',
    h('a', { href: 'https://www.openstreetmap.org/copyright', target: '_blank', rel: 'noopener' }, 'OpenStreetMap'), ' contributors');
  const el = h('div', { class: 'tm', style: `height:${height}px` }, tiles, over, ctrls, attr);
  // 圖上有免費路線服務算出來的線時加註（FOSSGIS 的使用條件：標出處、附「回報地圖錯誤」連結；js/routeart.js 的 withRoads 叫）
  let credited = false;
  const credit = () => {
    if (credited) return;
    credited = true;
    attr.append('・路線 ', h('a', { href: 'https://routing.openstreetmap.de/about.html', target: '_blank', rel: 'noopener' }, 'FOSSGIS'),
      '・', h('a', { href: 'https://www.openstreetmap.org/fixthemap', target: '_blank', rel: 'noopener' }, '回報錯誤'));
  };

  let view = null, homeView = null, homePts = [], homeOpt = {}, started = false, gen = 0;
  const renderFns = [], statusFns = [];
  const imgs = new Map();                                   // key → img（重畫時沿用，不重抓）
  const size = () => ({ w: el.clientWidth || 340, h: height });

  function render() {
    if (!view) return;
    const { w, h: hh } = size();
    if (started) {
      const want = tilesFor(view, w, hh);
      const keep = new Set();
      const g = ++gen;
      let loaded = 0, failed = 0;
      const report = () => { if (g === gen) for (const f of statusFns) f({ loaded, failed, total: want.length }); };
      for (const t of want) {
        const key = `${t.z}/${t.x}/${t.y}`;
        keep.add(key);
        let im = imgs.get(key);
        if (!im) {
          im = h('img', { class: 'tm-tile', alt: '', crossorigin: 'anonymous' });   // CORS 回應：Service Worker 才存得到讀得到標頭的那份（實測 OSM 有回 CORS）
          im.dataset.state = 'loading';
          im.addEventListener('load', () => { im.dataset.state = 'ok'; });
          im.addEventListener('error', () => { im.dataset.state = 'err'; });
          im.src = tileURL().replace('{z}', t.z).replace('{x}', t.x).replace('{y}', t.y);
          imgs.set(key, im); tiles.append(im);
        }
        im.style.transform = `translate(${Math.round(t.left)}px,${Math.round(t.top)}px)`;
        const st = im.dataset.state;
        if (st === 'ok') loaded++; else if (st === 'err') failed++;
        else {
          const done = (ok) => { ok ? loaded++ : failed++; report(); };
          im.addEventListener('load', () => done(true), { once: true });
          im.addEventListener('error', () => done(false), { once: true });
        }
      }
      for (const [k, im] of imgs) if (!keep.has(k)) { im.remove(); imgs.delete(k); }
      report();
    }
    for (const f of renderFns) f();
  }
  let raf = 0;
  const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); };

  // 世界座標 → 容器內像素
  function project(lat, lng) {
    if (!view) return { x: -999, y: -999 };
    const { w, h: hh } = size();
    const p = toWorld(lat, lng, view.z);
    return { x: p.x - view.cx + w / 2, y: p.y - view.cy + hh / 2 };
  }
  function place(v) { view = { z: Math.max(Z_MIN, Math.min(Z_MAX, v.z)), cx: v.cx, cy: v.cy }; el.dataset.z = String(view.z); render(); }
  // is-home：畫面現在就是呼叫端說的「整天／整趟」那一眼（fit 時帶 home:true）；使用者一動過就不是了。
  // 樣式靠它決定要不要收掉「回到整天路線」那顆鈕，呼叫端靠它決定重畫時要不要記住目前的畫面。
  const moved = () => el.classList.remove('is-home');
  // opt：pad（數字或 [左右, 上下]）、max（最多放大到第幾級）、nudge（v → v，把鏡頭挪一點讓標籤不被蓋住；座標是整個世界＝1×1）、home
  function fit(pts, opt = {}) {
    homePts = pts; homeOpt = opt;
    const { w, h: hh } = size();
    let v = fitView(pts, w, hh, opt.pad, opt.max);
    // 三顆按鈕（右上角一直排，約 66×166 含圖釘半徑）會蓋住站、而左邊比較空 → 換到左邊。
    // 只在「整天／整趟」那一眼決定：點一站、點一段時鏡頭會動，按鈕跟著換邊的話手指會按錯
    if (v && opt.home) {
      const under = (left) => pts.filter((p) => { const q = toWorld(p.lat, p.lng, v.z), x = q.x - v.cx + w / 2; return q.y - v.cy + hh / 2 < 166 && (left ? x < 66 : x > w - 66); }).length;
      el.classList.toggle('is-ctrl-left', under(false) > under(true));
    }
    if (v && opt.nudge) {
      const s = worldSize(v.z), n = opt.nudge({ x: v.cx / s, y: v.cy / s, z: v.z });
      v = { z: v.z, cx: n.x * s, cy: n.y * s };
    }
    homeView = v;
    el.classList.toggle('is-home', !!(v && opt.home));
    if (homeView) place(homeView);
  }
  const home = () => fit(homePts, homeOpt);
  function setView(v) { moved(); place(v); }
  function focus(lat, lng, z) {
    const zz = Math.max(view ? view.z : Z_ONE, z || Z_ONE);
    const p = toWorld(lat, lng, zz);
    setView({ z: zz, cx: p.x, cy: p.y });
  }
  function zoomBy(d) {
    if (!view) return;
    const z = Math.max(Z_MIN, Math.min(Z_MAX, view.z + d));
    if (z === view.z) return;
    const k = 2 ** (z - view.z);
    setView({ z, cx: view.cx * k, cy: view.cy * k });
  }

  // 拖：滑鼠一指、觸控兩指（單指觸控交給頁面捲動）
  const ptrs = new Map();
  let lastMid = null;
  const mid = () => { const a = [...ptrs.values()]; return { x: a.reduce((s, p) => s + p.x, 0) / a.length, y: a.reduce((s, p) => s + p.y, 0) / a.length }; };
  const dragging = () => [...ptrs.values()].some((p) => p.mouse) || ptrs.size >= 2;
  el.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.tm-ctrls, .tm-attr, button, a')) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, mouse: e.pointerType === 'mouse' });
    if (dragging()) { lastMid = mid(); try { el.setPointerCapture(e.pointerId); } catch { /* 有些環境不支援 */ } }
  });
  el.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (!dragging() || !view || !lastMid) return;
    const m = mid();
    view.cx -= m.x - lastMid.x; view.cy -= m.y - lastMid.y;
    lastMid = m;
    moved();
    el.classList.add('is-dragging');
    later();
  });
  const up = (e) => { ptrs.delete(e.pointerId); lastMid = dragging() ? mid() : null; if (!dragging()) el.classList.remove('is-dragging'); };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  // 點了地圖哪裡（容器內的位置）：不含按鈕、圖釘、出處連結。用滑鼠拖完放開也會收到一次 click，移動超過 6px 的不算
  const tapFns = [];
  let downAt = null;
  el.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, true);
  el.addEventListener('click', (e) => {
    if (e.target.closest('button, a')) return;
    if (downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 6) return;
    const r = el.getBoundingClientRect();
    for (const f of tapFns) f(e.clientX - r.left - el.clientLeft, e.clientY - r.top - el.clientTop);
  });

  // 捲進畫面才開始抓圖磚（不看的那天不抓；OSM 條款也要求只抓需要的）
  const start = () => { if (started) return; started = true; render(); };
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver((es) => { if (es.some((x) => x.isIntersecting)) { io.disconnect(); start(); } });
    io.observe(el);
  } else start();
  // 寬度變了（轉向、第一次排版）就重畫
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (homeView && view && homeView.z === view.z && homeView.cx === view.cx) home(); else render(); }).observe(el);

  return {
    el, over, project, fit, focus, zoomBy, home, setView, credit,
    view: () => view,
    onRender: (f) => renderFns.push(f),
    onStatus: (f) => statusFns.push(f),
    onTap: (f) => tapFns.push(f),
  };
}
