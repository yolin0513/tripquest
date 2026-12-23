// Google 地圖（Maps JavaScript API）當底圖（v1.112；SPEC_Google地圖全面化 第二版；Yolin 2026-12-11 15:27 A 同意）。
//
// 一句話：有開 Google 的行程，每天的地圖與總覽改畫在 Google 地圖上；圖釘、站名標籤、回放照舊是我們自己的 DOM，
// 疊在 Google 地圖上面（官方的 OverlayView 給投影，我們自己定位）。沒開 Google 的行程完全不經過這支（C6）。
//
// 為什麼不用 AdvancedMarker：它要另外建 Map ID（Google Cloud 多一步）；我們的圖釘本來就是自己畫的 DOM，
// 用 OverlayView 的投影就夠了。
//
// 介面跟 js/tilemap.js 的 tileMap() 一樣（el、over、project、fit、focus、zoomBy、home、setView、view、onRender、onStatus），
// realmap.js、overmap.js 只要把 tileMap 換成這個；onStatus 只在「載不起來」時報一次全部失敗（呼叫端退成清單）。
//
// 條款（2026-12-11 讀官方頁面，規格附錄 A）：
//   · Google 的座標只畫在 Google 地圖上（15.2）——開過 Google 的行程，這裡載不起來時**不退回 OSM**，只列清單。
//   · Google 標誌與條款連結由 Maps JS 自己畫在地圖左下、右下；我們的按鈕在右上，不蓋住。
//
// 測試：window.__TQ_GMAPS_LOADER（給一個假的 google.maps；scripts/mapsuitest.mjs）。**測試不打真的 Google、不用真金鑰。**
import { h } from './ui.js';
import { reducesMotion } from './prefs.js';

export const GM_LOAD_TIMEOUT = 15000;
let loading = null;                // Promise<google.maps>
let loadedKey = '';
let authFailed = false;
let readyGm = null;
const authFns = new Set();

// 載入 Maps JS（一次；同一把金鑰重複呼叫回同一個 Promise）。失敗回 reject，呼叫端退成清單。
export function loadGoogleMaps(key) {
  const w = globalThis;
  if (typeof w.__TQ_GMAPS_LOADER === 'function') {
    if (!loading || loadedKey !== key) { loadedKey = key; loading = Promise.resolve().then(() => w.__TQ_GMAPS_LOADER(key)); loading.then((gm) => { readyGm = gm; }, () => { loading = null; }); }
    return loading;
  }
  if (authFailed) return Promise.reject(new Error('auth'));
  if (loading && loadedKey === key) return loading;
  if (loading && loadedKey !== key) return Promise.reject(new Error('key-changed'));   // 換了金鑰要重開 App 才換得掉（Maps JS 一頁只能載一次）
  loadedKey = key;
  loading = new Promise((resolve, reject) => {
    const cb = '__tqGmapsReady';
    const timer = setTimeout(() => { reject(new Error('timeout')); }, GM_LOAD_TIMEOUT);
    w[cb] = async () => {
      clearTimeout(timer);
      try { if (w.google.maps.importLibrary) await w.google.maps.importLibrary('maps'); resolve(w.google.maps); }
      catch (e) { reject(e); }
    };
    // 金鑰被拒（參照網址不對、API 沒啟用、帳單）：Maps JS 會呼叫這個全域函式
    w.gm_authFailure = () => { authFailed = true; for (const f of authFns) { try { f(); } catch { /* noop */ } } };
    const s = document.createElement('script');
    s.src = 'https://maps.googleapis.com/maps/api/js?key=' + encodeURIComponent(key)
      + '&v=weekly&loading=async&language=zh-TW&region=TW&callback=' + cb;
    s.async = true;
    s.onerror = () => { clearTimeout(timer); reject(new Error('network')); };
    document.head.append(s);
  });
  loading.then((gm) => { readyGm = gm; }, () => { if (!authFailed) loading = null; });
  return loading;
}
// 已經載好（同步拿得到）的 google.maps；沒有回 null——行程頁整頁重畫時直接畫，不閃一下「載入中」
export function readyGoogleMaps(key) { return readyGm && loadedKey === key && !authFailed ? readyGm : null; }

// 鏡頭滑過去要多久（毫秒）。比播放器停一站的時間短（×1 是 1800、×4 是 450），滑完才換下一步
export const FLY_MS = 420;
const FIT_PAD = 36, FIT_ZMAX = 18, FIT_ZONE = 15;
// Web Mercator，整個世界＝1×1（層級 z 的像素＝乘 256×2^z）
function mercator(lat, lng) {
  const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return { x: (lng + 180) / 360, y: (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 };
}
function unmercator(x, y) { return { lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, lng: x * 360 - 180 }; }
// 把這幾點框進 w×h（四邊留白）的鏡頭：最大的整數層級＋外框中點。只有一點（或幾點疊在一起）用街區級。
// 自己算、不用 fitBounds：要先知道終點才能一路滑過去（fitBounds 是直接跳）。
// 選項（不給就跟以前一樣）：pad＝四邊留白（數字或 [左右, 上下]）；max＝最多放大到第幾級；
// nudge＝v → v，把鏡頭挪一點讓標籤不被蓋住（座標是整個世界＝1×1）。
export function fitTarget(pts, w, h, { pad = FIT_PAD, max = FIT_ZMAX, nudge = null } = {}) {
  const [px, py] = Array.isArray(pad) ? pad : [pad, pad];
  const ws = pts.map((p) => mercator(p.lat, p.lng));
  const x0 = Math.min(...ws.map((p) => p.x)), x1 = Math.max(...ws.map((p) => p.x));
  const y0 = Math.min(...ws.map((p) => p.y)), y1 = Math.max(...ws.map((p) => p.y));
  const fx = x1 > x0 ? Math.log2(Math.max(1, w - 2 * px) / (256 * (x1 - x0))) : Infinity;
  const fy = y1 > y0 ? Math.log2(Math.max(1, h - 2 * py) / (256 * (y1 - y0))) : Infinity;
  const f = Math.min(fx, fy);
  const z = Number.isFinite(f) ? Math.max(2, Math.min(max, Math.floor(f))) : Math.min(max, FIT_ZONE);
  const at = { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z }, v = nudge ? nudge(at) : at;
  const c = unmercator(v.x, v.y);
  return { lat: c.lat, lng: c.lng, z };
}

// 跟 tileMap 同介面的 Google 底圖。gm＝google.maps（或測試的假物件）。
// slim：手機（觸控）上收掉 ＋／－，已經在整天／整趟那一眼時連 ⌂ 也收掉——Google 地圖兩指就能縮放，不必多兩顆鈕。
//       用滑鼠的裝置照樣留著（樣式在 css/style.css 的 .tm.is-slim）。
export function googleMap(gm, { height = 260, onHome = null, slim = false } = {}) {
  const mapDiv = h('div', { class: 'gm-canvas', style: 'position:absolute;inset:0' });
  const over = h('div', { class: 'tm-over' });
  const btn = (cls, label, txt, fn) => h('button', { class: 'tm-btn ' + cls, type: 'button', 'aria-label': label, title: label, onclick: fn }, txt);
  const ctrls = h('div', { class: 'tm-ctrls' },
    btn('tm-zin', '放大', '＋', () => zoomBy(1)),
    btn('tm-zout', '縮小', '－', () => zoomBy(-1)),
    btn('tm-home', '回到整天路線', '⌂', () => { home(); if (onHome) onHome(); }));
  const el = h('div', { class: 'tm is-google' + (slim ? ' is-slim' : ''), style: `height:${height}px` }, mapDiv, over, ctrls);

  const renderFns = [], statusFns = [];
  let homePts = [], homeOpt = {}, proj = null;
  // atFit：畫面現在是 fit 出來的（使用者還沒自己動過）；is-home：而且那一眼就是呼叫端說的「整天／整趟」（fit 時帶 home:true）
  let atFit = false, fitW = 0, fitZ = NaN, jumping = false;
  const moved = () => { atFit = false; el.classList.remove('is-home'); };
  const map = new gm.Map(mapDiv, {
    center: { lat: 0, lng: 0 }, zoom: 2,
    disableDefaultUI: true, clickableIcons: false, keyboardShortcuts: false,
    gestureHandling: 'cooperative',          // 手機上單指捲頁、兩指移地圖（跟原本的免費地圖一樣）
    isFractionalZoomEnabled: true,           // 點陣底圖預設只吃整數層級；開了，滑過去時中間的層級才畫得出來（v1.130.0）
  });
  const ov = new gm.OverlayView();
  ov.onAdd = () => {};
  ov.onRemove = () => {};
  ov.draw = () => { proj = ov.getProjection(); render(); };
  ov.setMap(map);
  const render = () => {
    const z = map.getZoom();
    el.dataset.z = String(z);
    // 兩指縮放沒有 dragstart：層級離 fit 停下的那一級夠遠，就是使用者自己動過了
    if (atFit && !jumping && !el.dataset.fly && Math.abs(z - fitZ) > 0.01) moved();
    for (const f of renderFns) f();
  };
  map.addListener('bounds_changed', render);

  function project(lat, lng) {
    const p = proj || ov.getProjection();
    if (!p) return { x: -999, y: -999 };
    const q = p.fromLatLngToContainerPixel(new gm.LatLng(lat, lng));
    return q ? { x: q.x, y: q.y } : { x: -999, y: -999 };
  }
  // 鏡頭一次到位（中心與層級同一刻換；沒有 moveCamera 的舊版或測試假物件就分兩步）
  const jump = (c) => {
    jumping = true;
    try {
      if (typeof map.moveCamera === 'function') map.moveCamera({ center: { lat: c.lat, lng: c.lng }, zoom: c.z });
      else { map.setCenter({ lat: c.lat, lng: c.lng }); map.setZoom(c.z); }
    } finally { jumping = false; }
  };
  // 滑過去（v1.130.0；Yolin 2026-12-15：「放大前畫面會閃一下才放大，沒有辦法順順的放大縮小，不要直接瞬過去的感覺」）：
  // 層級照時間線性走（畫面上就是等速放大縮小），中心跟著層級收斂——讓目的地在畫面上的位移是直線，不會中途滑出畫面。
  // 終點停在整數層級（點陣底圖停在小數層級會一直糊）。新的鏡頭動作、使用者拖地圖、元素不在畫面上了，都會讓進行中的這一趟停下。
  let flyGen = 0;
  const stopFly = () => { flyGen += 1; delete el.dataset.fly; };
  function fly(to, ms) {
    const c0 = map.getCenter(), z0 = map.getZoom();
    const canFly = ms > 0 && el.isConnected && typeof map.moveCamera === 'function' && c0 && Number.isFinite(z0) && z0 > 2.5 && !reducesMotion()
      && typeof requestAnimationFrame === 'function';
    stopFly();
    if (!canFly) { jump(to); return; }
    const a = mercator(c0.lat(), c0.lng()), b = mercator(to.lat, to.lng);
    if (Math.abs(z0 - to.z) < 0.01 && Math.hypot(a.x - b.x, a.y - b.y) * 256 * 2 ** z0 < 1) { jump(to); return; }   // 本來就在那裡
    const my = flyGen, k0 = 2 ** z0, k1 = 2 ** to.z, t0 = performance.now();
    el.dataset.fly = '1';
    const tick = (now) => {
      if (my !== flyGen) return;
      if (!el.isConnected) { stopFly(); return; }
      const t = Math.min(1, (now - t0) / ms);
      if (t >= 1) { delete el.dataset.fly; jump(to); return; }
      const e = t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2;          // 慢進慢出
      const z = z0 + (to.z - z0) * e, k = 2 ** z;
      const u = Math.abs(k1 - k0) < 1e-9 ? e : (1 / k0 - 1 / k) / (1 / k0 - 1 / k1);
      const c = unmercator(a.x + (b.x - a.x) * u, a.y + (b.y - a.y) * u);
      map.moveCamera({ center: c, zoom: z });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  // 第一次 fit 時元素還沒放進頁面、量不到寬度（先當 340），放進去之後寬度不一樣就照真的寬度重框一次（直接到位，不滑）。
  map.addListener('dragstart', () => { stopFly(); moved(); });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
    const w = mapDiv.clientWidth;
    if (!atFit || !w || w === fitW || !homePts.length || el.dataset.fly) return;
    fitW = w;
    const to = fitTarget(homePts, w, mapDiv.clientHeight || height, homeOpt);
    fitZ = to.z;
    jump(to);
  }).observe(mapDiv);
  // opt：fitTarget 的選項，再加 home:true＝這一眼就是整天／整趟
  function fit(pts, opt = {}) {
    homePts = pts; homeOpt = opt;
    if (!pts.length) return;
    atFit = true; fitW = mapDiv.clientWidth || 0;
    el.classList.toggle('is-home', !!opt.home);
    const to = fitTarget(pts, mapDiv.clientWidth || 340, mapDiv.clientHeight || height, opt);
    fitZ = to.z;
    fly(to, FLY_MS);
  }
  const home = () => fit(homePts, homeOpt);
  function focus(lat, lng, z) {
    moved();
    fly({ lat, lng, z: Math.max(Math.round(map.getZoom() || 0), z || 15) }, FLY_MS);
  }
  function zoomBy(d) { stopFly(); moved(); map.setZoom(Math.max(2, Math.min(21, Math.round(map.getZoom() || 2) + d))); }
  function view() { const c = map.getCenter(); return c ? { z: map.getZoom(), lat: c.lat(), lng: c.lng() } : null; }
  function setView(v) { if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng)) { stopFly(); moved(); map.setCenter({ lat: v.lat, lng: v.lng }); map.setZoom(v.z); } }
  // Google 自己畫的標誌（左下）與條款連結（右下）在哪：站名、交通牌子擺的時候避開，不蓋住（條款）。尺寸是官方樣式的大小抓寬一點
  function keepOut() {
    const w = mapDiv.clientWidth || 340, hh = mapDiv.clientHeight || height;
    return [{ x: 0, y: hh - 28, w: 74, h: 28 }, { x: w - 200, y: hh - 16, w: 200, h: 16 }];
  }

  // 點了地圖哪裡（容器內的位置）。用 Google 自己的 click 事件：手勢由它判斷，兩指縮放、拖地圖不會被當成點
  const tapFns = [];
  map.addListener('click', (e) => {
    if (!e || !e.latLng) return;
    const q = project(e.latLng.lat(), e.latLng.lng());
    for (const f of tapFns) f(q.x, q.y);
  });

  // 金鑰在用的時候被拒（gm_authFailure）：報一次全部失敗，呼叫端退成清單
  const onAuth = () => { for (const f of statusFns) f({ loaded: 0, failed: 1, total: 1, reason: 'auth' }); };
  authFns.add(onAuth);

  return {
    el, over, project, fit, focus, zoomBy, home, setView, view, map, keepOut,
    onRender: (f) => renderFns.push(f),
    onStatus: (f) => statusFns.push(f),
    onTap: (f) => tapFns.push(f),
  };
}

// 載不起來、沒有金鑰、離線……時的退路：只列站名（開過 Google 的行程不退回免費地圖，規格第二版）。
export const LIST_ONLY_TEXT = {
  offline: '目前沒有網路，Google 地圖畫不出來，先列出這幾站。',
  nojs: '開行程者還沒設定「畫地圖用的金鑰」，先列出這幾站。',
  off: '這趟的 Google 地圖共用沒有開，先列出這幾站。',
  closed: '這趟的 Google 地圖共用已經關掉了，先列出這幾站。',
  expired: '這趟的 Google 地圖共用已經到期，先列出這幾站。',
  quota: '今天的 Google 地圖額度用完了，先列出這幾站（台灣時間早上 8 點恢復）。',
  coords: '這趟今天取 Google 座標的次數到了，先列出這幾站（台灣時間早上 8 點恢復）。',
  minute: 'Google 查詢太頻繁了，先列出這幾站，等一分鐘再打開。',
  'google-quota': 'Google 說這把金鑰的額度到了，先列出這幾站，過一陣子再打開。',
  auth: 'Google 拒絕了畫地圖用的金鑰（網址限制或沒啟用 Maps JavaScript API），先列出這幾站。',
  error: 'Google 地圖暫時載入不了，先列出這幾站。',
};
export function listOnly(items, reason) {
  return h('div', { class: 'daymap is-listonly', dataset: { reason: String(reason || 'error') } },
    h('p', { class: 'rm-offline', role: 'status' }, LIST_ONLY_TEXT[reason] || LIST_ONLY_TEXT.error),
    items.length ? h('ol', { class: 'gm-list' }, ...items.map((x) => h('li', {}, x))) : null);
}
