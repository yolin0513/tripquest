// 行程頁的地圖要畫在哪一種底圖上（v1.112；SPEC_Google地圖全面化 第二版）。
//
// 規則（投票後、Yolin 2026-12-11 15:27 定）：
//   · **有開 Google 的行程**＝這趟開了全行程共用（mapsShared），或任何一站有 Google 地點（googlePlaceId）。
//     → 每天的地圖、總覽畫在 Google 地圖上。
//     → 有 Google 地點的站：用 Google 的座標（每支手機自己取、只存本機 30 天，js/gcoords.js）。
//     → 沒有 Google 地點的站：**不畫**，列在圖下「沒位置的站」（不把免費地圖查來的座標畫上 Google 地圖）。
//     → 載不起來（沒網路、沒設第二把金鑰、共用被關／到期、額度用完、金鑰被拒）：**只列站名，不退回免費地圖**。
//   · **沒開 Google 的行程**：完全照舊（免費地圖；C6）。這支不會被叫到。
import { h, busyIco } from './ui.js';
import { googlePlaceIdOf } from './maps.js';
import { dayRealMap } from './realmap.js';
import { tripOverviewMap } from './overmap.js';
import { loadGoogleMaps, readyGoogleMaps, googleMap, listOnly, LIST_ONLY_TEXT } from './gmapengine.js';

export function isGoogleTrip(trip, spots) {
  if (!trip) return false;
  if (trip.mapsShared === true) return true;
  return (spots || []).some((s) => !!googlePlaceIdOf(s));
}

// 把站換成「只帶 Google 座標」的副本：有座標的帶 Google 的，其餘 lat／lng 拿掉（變成沒位置的站）
export function withGoogleCoords(spots, coords) {
  return spots.map((s) => {
    const pid = googlePlaceIdOf(s);
    const c = pid ? coords.get(pid) : null;
    const o = { ...s };
    if (c) { o.lat = c.lat; o.lng = c.lng; } else { delete o.lat; delete o.lng; }
    return o;
  });
}

// deps 可注入（測試用）；正式用 live()
async function deps() {
  const [mp, gc] = await Promise.all([import('./mapsproxy.js'), import('./gcoords.js')]);
  return { mp: await mp.live(), gc: gc.live() };
}
let keyCache = new Map();       // tripId → 第二把金鑰（同步路徑用；真正的來源是 mapsproxy 那邊這次畫面的記憶）

// 同步拿得到就同步畫（整頁重畫時不閃）：金鑰拿過、Maps JS 載好、每一站的座標本機都有
function syncReady(tripId, pids) {
  const key = keyCache.get(tripId);
  if (!key) return null;
  const gm = readyGoogleMaps(key);
  if (!gm) return null;
  let gcm;
  try { gcm = gcoordsSync(); } catch { return null; }
  if (!gcm) return null;
  const coords = gcm.get(pids);
  if (pids.some((p) => !coords.has(p))) return null;
  return { gm, coords };
}
let _gcSync = null;
function gcoordsSync() { return _gcSync; }

async function prepare(tripId, pids) {
  const { mp, gc } = await deps();
  _gcSync = gc;
  const k = await mp.jsKey(tripId);
  if (!k.ok) return { reason: k.reason };
  keyCache.set(tripId, k.key);
  let gm;
  try { gm = await loadGoogleMaps(k.key); }
  catch (e) { return { reason: e && e.message === 'auth' ? 'auth' : (navigator.onLine === false ? 'offline' : 'error') }; }
  const { coords, reason } = await gc.ensure(pids, (ids) => mp.coords(tripId, ids));
  // v1.135.0：一站都取不到座標、而且知道原因（額度到了、沒網路…）→ 講原因、列站名；
  // 以前照樣畫一張空地圖、每一站都說「沒有位子」，看起來像景點沒配好
  if (reason && !coords.size) return { reason };
  return { gm, coords };
}

// 一個先佔位、準備好再換成地圖（或清單）的元素
function deferred(build, fallbackItems) {
  const box = h('div', { class: 'daymap is-gloading' }, h('p', { class: 'rm-hint' }, busyIco('map'), 'Google 地圖載入中…'));
  // 整頁已經重畫過的話，box 在舊的那棵樹裡，換了也看不到——不影響
  build().then((el) => box.replaceWith(el)).catch(() => box.replaceWith(fallbackItems('error')));
  return box;
}

// 前一晚、今晚的住宿（v1.129.0、v1.148.0）：住宿只存 place ID（Google 的座標照條款不存），座標跟景點走同一條路——每支手機畫圖時取、只存本機 30 天。
// 回「只帶 Google 座標」的副本；住宿上以前存的座標（免費地圖查的）一律不帶上 Google 地圖。其餘照帶：那兩段怎麼去記在節點上（js/staylegs.js，v1.150.0）。
const stayPid = (st) => (st ? googlePlaceIdOf({ googlePlaceId: st.placeId }) : null);
function stayWithCoords(st, coords) {
  if (!st) return null;
  const pid = stayPid(st), { lat, lng, ...rest } = st;
  const c = pid ? coords.get(pid) : null;
  // picked：住宿是從 Google 選的（有地點代號）但這次取不到座標——圖下那句話要跟「根本沒選過」分開寫
  return c ? { ...rest, placeId: pid, lat: c.lat, lng: c.lng } : { ...rest, picked: !!pid };
}

export function googleDayMap(tripId, daySpots, timeOf, opts = {}) {
  const pids = [...new Set([...daySpots.map((s) => googlePlaceIdOf(s)), stayPid(opts.originStay), stayPid(opts.tonightStay)].filter(Boolean))];
  const names = () => daySpots.map((s, i) => `${i + 1}. ${s.name || '（沒有名字）'}`);
  const fb = (reason) => listOnly(names(), reason);
  const make = (gm, coords) => dayRealMap(withGoogleCoords(daySpots, coords), timeOf, { ...opts, originStay: stayWithCoords(opts.originStay, coords), tonightStay: stayWithCoords(opts.tonightStay, coords), engine: (o) => googleMap(gm, o) });
  const now = syncReady(tripId, pids);
  if (now) return make(now.gm, now.coords);
  return deferred(async () => {
    const r = await prepare(tripId, pids);
    if (!r.gm) return fb(r.reason);
    return make(r.gm, r.coords);
  }, fb);
}

export function googleOverviewMap(tripId, byDay, dayNums, opts = {}) {
  const all = dayNums.flatMap((d) => byDay.get(d) || []);
  const oStays = opts.originStays || new Map(), tStays = opts.tonightStays || new Map();
  const pids = [...new Set([...all.map((s) => googlePlaceIdOf(s)), ...[...oStays.values(), ...tStays.values()].map(stayPid)].filter(Boolean))];
  const remapStays = (stays, coords) => new Map([...stays].map(([d, st]) => [d, stayWithCoords(st, coords)]));
  const remap = (coords) => new Map(dayNums.map((d) => [d, withGoogleCoords(byDay.get(d) || [], coords)]));
  const make = (gm, coords) => tripOverviewMap(remap(coords), dayNums, { ...opts, originStays: remapStays(oStays, coords), tonightStays: remapStays(tStays, coords), noPos: '景點都還沒有位置，畫不出地圖。到旅程設定按「幫景點配 Google 地點」。', engine: (o) => googleMap(gm, o) });
  const now = syncReady(tripId, pids);
  if (now) return make(now.gm, now.coords);
  // 退路：照樣列出每一天（點了看那一天），只是不畫地圖；不退回免費地圖
  const fb = (reason) => {
    const el = tripOverviewMap(remap(new Map()), dayNums, { ...opts, originStays: null, tonightStays: null });
    const e = el.querySelector('.om-empty');
    if (e) { e.textContent = LIST_ONLY_TEXT[reason] || LIST_ONLY_TEXT.error; e.classList.add('rm-offline'); e.setAttribute('role', 'status'); }
    el.classList.add('is-listonly'); el.dataset.reason = String(reason || 'error');
    return el;
  };
  return deferred(async () => {
    const r = await prepare(tripId, pids);
    if (!r.gm) return fb(r.reason);
    return make(r.gm, r.coords);
  }, fb);
}

export function _resetForTest() { keyCache = new Map(); _gcSync = null; }
