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
  // 別人正在取的就等那一批，不再問一次（v1.148.0）：總覽與每一天的地圖同時要，同一個地點以前會問兩遍，
  // 而這一格是整趟每天 300 個——11 天的行程六支手機第一次打開就超過了。
  const busy = new Map();                           // placeId → 那一批的 Promise（{ reason, got }）
  async function ensure(ids, fetchCoords) {
    const want = [...new Set((ids || []).filter((x) => PID_RE.test(String(x || ''))))];
    const have = get(want);
    const miss = want.filter((x) => !have.has(x)), mine = miss.filter((x) => !busy.has(x));
    const jobs = new Set(miss.map((x) => busy.get(x)).filter(Boolean));
    const take = async (part) => {
      try {
        const r = await fetchCoords(part);
        if (!r || !r.ok) return { reason: (r && r.reason) || 'error', got: [] };
        put(r.results);
        return { reason: null, got: r.results || [] };
      } catch { return { reason: 'error', got: [] }; }
    };
    for (let i = 0; i < mine.length; i += BATCH) {
      const part = mine.slice(i, i + BATCH), job = take(part);
      for (const x of part) busy.set(x, job);
      job.then(() => { for (const x of part) busy.delete(x); });
      jobs.add(job);
    }
    let reason = null;
    for (const r of await Promise.all(jobs)) {
      if (r.reason) reason = r.reason;
      for (const x of r.got) if (x && want.includes(x.placeId) && Number.isFinite(x.lat) && Number.isFinite(x.lng)) have.set(x.placeId, { lat: x.lat, lng: x.lng });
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
