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

// 跟 tileMap 同介面的 Google 底圖。gm＝google.maps（或測試的假物件）
export function googleMap(gm, { height = 260, onHome = null } = {}) {
  const mapDiv = h('div', { class: 'gm-canvas', style: 'position:absolute;inset:0' });
  const over = h('div', { class: 'tm-over' });
  const btn = (cls, label, txt, fn) => h('button', { class: 'tm-btn ' + cls, type: 'button', 'aria-label': label, title: label, onclick: fn }, txt);
  const ctrls = h('div', { class: 'tm-ctrls' },
    btn('tm-zin', '放大', '＋', () => zoomBy(1)),
    btn('tm-zout', '縮小', '－', () => zoomBy(-1)),
    btn('tm-home', '回到整天路線', '⌂', () => { home(); if (onHome) onHome(); }));
  const el = h('div', { class: 'tm is-google', style: `height:${height}px` }, mapDiv, over, ctrls);

  const renderFns = [], statusFns = [];
  let homePts = [], proj = null;
  const map = new gm.Map(mapDiv, {
    center: { lat: 0, lng: 0 }, zoom: 2,
    disableDefaultUI: true, clickableIcons: false, keyboardShortcuts: false,
    gestureHandling: 'cooperative',          // 手機上單指捲頁、兩指移地圖（跟原本的免費地圖一樣）
  });
  const ov = new gm.OverlayView();
  ov.onAdd = () => {};
  ov.onRemove = () => {};
  ov.draw = () => { proj = ov.getProjection(); render(); };
  ov.setMap(map);
  const render = () => { el.dataset.z = String(map.getZoom()); for (const f of renderFns) f(); };
  map.addListener('bounds_changed', render);

  function project(lat, lng) {
    const p = proj || ov.getProjection();
    if (!p) return { x: -999, y: -999 };
    const q = p.fromLatLngToContainerPixel(new gm.LatLng(lat, lng));
    return q ? { x: q.x, y: q.y } : { x: -999, y: -999 };
  }
  function fit(pts) {
    homePts = pts;
    if (!pts.length) return;
    if (pts.length === 1) { map.setCenter({ lat: pts[0].lat, lng: pts[0].lng }); map.setZoom(15); return; }
    const b = new gm.LatLngBounds();
    for (const p of pts) b.extend({ lat: p.lat, lng: p.lng });
    map.fitBounds(b, 36);
  }
  const home = () => fit(homePts);
  function focus(lat, lng, z) {
    map.setCenter({ lat, lng });
    if ((map.getZoom() || 0) < (z || 15)) map.setZoom(z || 15);
  }
  function zoomBy(d) { map.setZoom(Math.max(2, Math.min(21, (map.getZoom() || 2) + d))); }
  function view() { const c = map.getCenter(); return c ? { z: map.getZoom(), lat: c.lat(), lng: c.lng() } : null; }
  function setView(v) { if (v && Number.isFinite(v.lat) && Number.isFinite(v.lng)) { map.setCenter({ lat: v.lat, lng: v.lng }); map.setZoom(v.z); } }

  // 金鑰在用的時候被拒（gm_authFailure）：報一次全部失敗，呼叫端退成清單
  const onAuth = () => { for (const f of statusFns) f({ loaded: 0, failed: 1, total: 1, reason: 'auth' }); };
  authFns.add(onAuth);

  return {
    el, over, project, fit, focus, zoomBy, home, setView, view, map,
    onRender: (f) => renderFns.push(f),
    onStatus: (f) => statusFns.push(f),
  };
}

// 載不起來、沒有金鑰、離線……時的退路：只列站名（開過 Google 的行程不退回免費地圖，規格第二版）。
export const LIST_ONLY_TEXT = {
  offline: '目前沒有網路，Google 地圖畫不出來，先列出這幾站。',
  nojs: '開行程者還沒設定「畫地圖用的金鑰」，先列出這幾站。',
  off: '這趟的 Google 地圖共用沒有開，先列出這幾站。',
  closed: '這趟的 Google 地圖共用已經關掉了，先列出這幾站。',
  expired: '這趟的 Google 地圖共用已經到期，先列出這幾站。',
  quota: '今天的 Google 地圖額度用完了，先列出這幾站（明天會恢復）。',
  auth: 'Google 拒絕了畫地圖用的金鑰（網址限制或沒啟用 Maps JavaScript API），先列出這幾站。',
  error: 'Google 地圖暫時載入不了，先列出這幾站。',
};
export function listOnly(items, reason) {
  return h('div', { class: 'daymap is-listonly', dataset: { reason: String(reason || 'error') } },
    h('p', { class: 'rm-offline', role: 'status' }, LIST_ONLY_TEXT[reason] || LIST_ONLY_TEXT.error),
    items.length ? h('ol', { class: 'gm-list' }, ...items.map((x) => h('li', {}, x))) : null);
}
