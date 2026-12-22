// Google 座標的本機存放（v1.112；SPEC_Google地圖全面化 第二版；Yolin 2026-12-11 15:27 A 同意 Y4）。
//
// 只做一件事：place ID → Google 的經緯度，給「畫在 Google 地圖上」用。
// 條款（Service Specific Terms 15.3）允許經緯度暫存最多 30 天，place ID 可以一直存。所以：
//   · 只存在**這支手機**的 localStorage（一個鍵 tripquest.gcoord），**不寫進任何記錄、不同步、不進匯出與備份**
//     （匯出只讀 IndexedDB 的 records；這裡不在那裡）。
//   · 每筆帶取得時間；讀的時候超過 30 天的當作沒有、順手刪掉；寫的時候也清一次。
//   · 拿到的座標**不准**拿去畫在免費地圖（OSM）、示意圖、海報上——呼叫端只有 js/gmapengine.js 那條路，
//     加上 v1.116.0 調整行程頁的「排順序」（js/views/plan.js 的 suggestDayGoogle：只在記憶體裡算直線距離、不送第三方、不寫進記錄），
//     與 v1.146.0 找景點頁挑最近的城市（js/views/findspot.js 的 nearFirst：同樣只算直線距離，而且只讀已經存著的、不為它去取）。
// 依賴用參數注入（storage、now、fetchCoords），測試在 node 裡直接跑。

export const GCOORD_KEY = 'tripquest.gcoord';
export const GCOORD_TTL = 30 * 86400000;
const BATCH = 20;                                   // 對 Worker 的 MAPS.maxIds
const PID_RE = /^[A-Za-z0-9_-]{10,300}$/;

export function createGcoords({ storage, now = () => Date.now() } = {}) {
  const read = () => {
    try { const o = JSON.parse(storage.getItem(GCOORD_KEY) || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; }
    catch { return {}; }
  };
  const write = (o) => { try { storage.setItem(GCOORD_KEY, JSON.stringify(o)); } catch { /* 存不下就下次再取 */ } };
  const fresh = (v, t) => Array.isArray(v) && v.length === 3 && Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]) && t - v[2] < GCOORD_TTL && v[2] <= t;

  // 刪掉過期（與壞掉）的；回刪了幾筆
  function purge() {
    const o = read(), t = now();
    let n = 0;
    for (const k of Object.keys(o)) if (!fresh(o[k], t)) { delete o[k]; n++; }
    if (n) write(o);
    return n;
  }
  // 讀：回 Map(placeId → { lat, lng })，只含沒過期的
  function get(ids) {
    const o = read(), t = now(), out = new Map();
    let stale = false;
    for (const id of ids) {
      const v = o[id];
      if (fresh(v, t)) out.set(id, { lat: v[0], lng: v[1] });
      else if (v !== undefined) stale = true;
    }
    if (stale) purge();
    return out;
  }
  function put(results) {
    const o = read(), t = now();
    for (const k of Object.keys(o)) if (!fresh(o[k], t)) delete o[k];
    for (const r of results || []) {
      if (r && PID_RE.test(String(r.placeId || '')) && Number.isFinite(r.lat) && Number.isFinite(r.lng)
        && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) o[r.placeId] = [r.lat, r.lng, t];
    }
    write(o);
  }
  // 確保這些 place ID 都有座標：本機沒有（或過期）的分批向 Worker 取（fetchCoords(ids) → { ok, results, reason }）。
  // 回 { coords: Map, reason }——reason 是取不到時的原因（有一部分取到也照樣回已有的）。
  async function ensure(ids, fetchCoords) {
    const want = [...new Set((ids || []).filter((x) => PID_RE.test(String(x || ''))))];
    const have = get(want);
    const miss = want.filter((x) => !have.has(x));
    let reason = null;
    for (let i = 0; i < miss.length; i += BATCH) {
      const r = await fetchCoords(miss.slice(i, i + BATCH));
      if (!r || !r.ok) { reason = (r && r.reason) || 'error'; break; }
      put(r.results);
      for (const x of r.results || []) if (x && Number.isFinite(x.lat) && Number.isFinite(x.lng)) have.set(x.placeId, { lat: x.lat, lng: x.lng });
    }
    return { coords: have, reason };
  }
  return { get, put, purge, ensure };
}

let _live = null;
export function live() {
  if (!_live) _live = createGcoords({ storage: globalThis.localStorage });
  return _live;
}
