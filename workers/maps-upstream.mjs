// 地圖代理的「上游轉接層」（SPEC_Google地圖代理 §3、§4.3）。
//
// worker.mjs 只認識五個固定操作（resolve／search／status／nearby／recommend）與一個 testKey；
// 上游到底是哪一組 Google API，只寫在這一支。規格 §3：2026-12-09 14:41 Yolin 定
//   一＝Places API (New)（這一支現在的實作）；效果不好再試
//   二＝mapstools（「地圖 MCP」的 REST）
// 換成二時只改這一支，worker.mjs 與客戶端都不用動（介面見檔尾的 UPSTREAM）。
//
// 回傳約定（每個函式都一樣）：
//   { ok: true, units, data }              units＝這次對上游發了幾個會計費的請求（Worker 照它累加每日計數）
//   { ok: false, units, reason, detail }   reason ∈ invalid｜denied｜quota｜upstream｜network｜timeout
//     invalid  —— 上游明確說「金鑰無效」（ErrorInfo.reason＝API_KEY_INVALID）。**只有這一種**會讓 Worker 刪掉金鑰。
//     denied   —— 其他 403 類（API 沒啟用、帳單、參照網址被擋……）：絕不刪，原因洗過後回給客戶端。
//   detail 只放上游的 reason 代碼（大寫底線的那種）或狀態碼，不放上游原文——原文可能帶網址或金鑰片段。
//
// 計費（2026-12-09 讀官方文件：text-search、place-details、nearby-search、pricing 四頁；
//   「同一請求含多個等級的欄位，依最高者計費」）：
//   testKey   Text Search，FieldMask 只有 places.id            → Essentials (IDs Only)，免費、無上限
//   resolve   Text Search，id＋displayName＋formattedAddress＋userRatingCount
//                                                                → userRatingCount 把整個請求升到 **Enterprise**（每月前 1,000 次免費）
//             規格 §4.3 要評論數挑同名分身；拿掉 userRatingCount 就降回 Pro（每月前 5,000 次免費）。這是要 Yolin 決定的取捨。
//   search    Text Search，id＋displayName＋formattedAddress＋types＋userRatingCount → 同樣是 **Enterprise**（評論數是 Yolin 要的）
//   status    Place Details，id＋businessStatus＋googleMapsUri＋營業時間 → 營業時間屬 **Enterprise**（每月前 1,000 次免費）
//   nearby    Nearby Search，id／名稱／地址／座標／googleMapsUri＋currentOpeningHours.openNow
//                                                                → 文件只列父欄位 currentOpeningHours 屬 Enterprise；子欄位照父欄位推論＝Enterprise
//
// 錯誤回應的形狀（google.rpc 的 error.details[].reason）官方 Places 文件沒寫。**2026-12-09 實測**（故意打錯的金鑰打 places:searchText）：
// HTTP 400、error.status INVALID_ARGUMENT、details＝ErrorInfo（reason API_KEY_INVALID）＋LocalizedMessage——跟下面 classify 的判斷一致
// （mapsworkertest M15 照這個形狀造）。其他錯誤（403 API 沒啟用、429 配額）仍是照通用格式推論、沒實測。

const BASE = 'https://places.googleapis.com/v1';
const TIMEOUT_MS = 10000;
const timeout = () => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TIMEOUT_MS) : undefined);

// 類別白名單 → Places 的 includedTypes（worker.mjs 先擋白名單外的，這裡再對一次）
export const NEARBY_TYPES = {
  parking: 'parking',
  convenience: 'convenience_store',
  fuel: 'gas_station',
  hospital: 'hospital',
  pharmacy: 'pharmacy',
  police: 'police',
};

// 推薦景點（v1.108，SPEC_簡化排行程 §0-7、§11.3；Yolin 2026-12-11 09:25「做」）：四類，沒有「夜景」（沒有對應的類型，做出來就是猜的）。
// 只用 Places「Table A」裡的類型（includedTypes 收 Table A；寫錯一個整個請求 400）。
export const RECOMMEND_TYPES = {
  sight: ['tourist_attraction', 'museum', 'art_gallery', 'park', 'historical_landmark'],
  food: ['restaurant'],
  cafe: ['cafe', 'bakery'],
  shop: ['shopping_mall', 'department_store', 'gift_shop'],
};

const F_TEST = 'places.id';
const F_RESOLVE = 'places.id,places.displayName,places.formattedAddress,places.userRatingCount';
// places.rating：v1.104（SPEC_簡化排行程 §0-8）顯示 ★；跟 userRatingCount 同一個計費級別（Text Search Enterprise）。只顯示、不存。
const F_SEARCH = 'places.id,places.displayName,places.formattedAddress,places.types,places.userRatingCount,places.rating';
const F_STATUS ='id,businessStatus,googleMapsUri,regularOpeningHours,currentOpeningHours';
const F_NEARBY = 'places.id,places.displayName,places.shortFormattedAddress,places.location,places.googleMapsUri,places.currentOpeningHours.openNow';
// recommend：跟 search 一樣不要座標（places.location 不在 FieldMask），有評論數與評分（Nearby Search Enterprise，同 search 的計費級別）
const F_RECOMMEND = 'places.id,places.displayName,places.shortFormattedAddress,places.types,places.userRatingCount,places.rating';

// 從上游錯誤讀出分類。看 ErrorInfo 的 reason，不看 HTTP 狀態碼：
// 金鑰無效 Google 通常回 400（不是 403），而 403 也可能是 API 沒啟用——只看狀態碼會刪錯。
async function classify(res) {
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  const err = (body && body.error) || {};
  const reasons = (Array.isArray(err.details) ? err.details : [])
    .map((d) => d && d.reason).filter((r) => typeof r === 'string' && /^[A-Z0-9_]{3,64}$/.test(r));
  if (reasons.includes('API_KEY_INVALID')) return { reason: 'invalid', detail: 'API_KEY_INVALID' };
  if (res.status === 429 || reasons.includes('RATE_LIMIT_EXCEEDED') || err.status === 'RESOURCE_EXHAUSTED') {
    return { reason: 'quota', detail: reasons[0] || String(res.status) };
  }
  if (res.status === 403 || res.status === 401 || err.status === 'PERMISSION_DENIED') {
    return { reason: 'denied', detail: reasons[0] || String(res.status) };
  }
  return { reason: 'upstream', detail: reasons[0] || String(res.status) };
}

// 一次上游請求。金鑰只放 X-Goog-Api-Key 標頭，永遠不進網址（規格 §4.2）。
async function call(url, { key, fieldMask, method = 'GET', body }) {
  let res;
  try {
    res = await fetch(url, {
      method,
      signal: timeout(),
      headers: {
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': fieldMask,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    return { ok: false, reason: (e && e.name === 'TimeoutError') ? 'timeout' : 'network', detail: '' };
  }
  if (!res.ok) return { ok: false, ...(await classify(res)) };
  try { return { ok: true, json: await res.json() }; } catch { return { ok: false, reason: 'upstream', detail: 'parse' }; }
}

const text = (v) => (v && typeof v.text === 'string' ? v.text : '');

// ---------- 貼金鑰時的測試：免費的取 ID 查詢 ----------
async function testKey(key) {
  const r = await call(BASE + '/places:searchText', {
    key, fieldMask: F_TEST, method: 'POST', body: { textQuery: 'Taipei 101', pageSize: 1 },
  });
  if (!r.ok) return { ok: false, units: 1, reason: r.reason, detail: r.detail };
  return { ok: true, units: 1, data: { ok: true } };
}

// ---------- resolve：景點名稱 → 候選 place ID ----------
// names：[{ q, lat?, lng? }]，worker.mjs 已夾到最多 20 個、每個名稱 ≤ 80 字。
async function resolve(key, { names }) {
  const out = [];
  let units = 0;
  for (const n of names) {
    const body = { textQuery: n.q, pageSize: 3, languageCode: 'zh-TW' };
    if (Number.isFinite(n.lat) && Number.isFinite(n.lng)) {
      body.locationBias = { circle: { center: { latitude: n.lat, longitude: n.lng }, radius: 30000 } };
    }
    units++;
    const r = await call(BASE + '/places:searchText', { key, fieldMask: F_RESOLVE, method: 'POST', body });
    if (!r.ok) {
      if (r.reason === 'invalid' || r.reason === 'denied' || r.reason === 'quota') return { ok: false, units, reason: r.reason, detail: r.detail };
      out.push({ q: n.q, error: r.reason, candidates: [] });
      continue;
    }
    const cands = [];
    for (const p of (r.json && r.json.places) || []) {
      if (!p || typeof p.id !== 'string') continue;
      cands.push({
        placeId: p.id,
        name: text(p.displayName),
        addr: typeof p.formattedAddress === 'string' ? p.formattedAddress : '',
        reviews: Number.isFinite(p.userRatingCount) ? p.userRatingCount : 0,
      });
    }
    out.push({ q: n.q, candidates: cands.slice(0, 3) });
  }
  return { ok: true, units, data: { results: out } };
}

// ---------- search：開行程者搜尋景點（P4，Yolin 2026-12-09 14:41 加）----------
// 依評論數排序，幫使用者分辨「同名但不是景點」的地方。評論數只給候選清單看，客戶端不存。
// 座標刻意不要（places.location 不在 FieldMask）：Google 的座標不准寫進景點記錄、不准畫上 OSM 地圖，
// 客戶端改用回來的正式名稱與地址去問 Nominatim。
async function search(key, { q, lat, lng }) {
  const body = { textQuery: q, pageSize: 10, languageCode: 'zh-TW' };
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    body.locationBias = { circle: { center: { latitude: lat, longitude: lng }, radius: 50000 } };
  }
  const r = await call(BASE + '/places:searchText', { key, fieldMask: F_SEARCH, method: 'POST', body });
  if (!r.ok) return { ok: false, units: 1, reason: r.reason, detail: r.detail };
  const out = [];
  for (const p of (r.json && r.json.places) || []) {
    if (!p || typeof p.id !== 'string') continue;
    out.push({
      placeId: p.id,
      name: text(p.displayName),
      addr: typeof p.formattedAddress === 'string' ? p.formattedAddress : '',
      types: (Array.isArray(p.types) ? p.types : []).filter((t) => typeof t === 'string').slice(0, 6),
      reviews: Number.isFinite(p.userRatingCount) ? p.userRatingCount : 0,
      rating: Number.isFinite(p.rating) && p.rating >= 0 && p.rating <= 5 ? Math.round(p.rating * 10) / 10 : null,
    });
  }
  out.sort((a, b) => b.reviews - a.reviews);
  return { ok: true, units: 1, data: { results: out.slice(0, 10) } };
}

// ---------- status：place ID → 是否歇業、營業時間 ----------
function hours(h) {
  if (!h || typeof h !== 'object') return null;
  const periods = (Array.isArray(h.periods) ? h.periods : []).map((p) => ({
    open: p && p.open ? { day: p.open.day, hour: p.open.hour, minute: p.open.minute } : null,
    close: p && p.close ? { day: p.close.day, hour: p.close.hour, minute: p.close.minute } : null,
  }));
  return {
    weekday: Array.isArray(h.weekdayDescriptions) ? h.weekdayDescriptions.filter((s) => typeof s === 'string').slice(0, 7) : [],
    periods,
    openNow: typeof h.openNow === 'boolean' ? h.openNow : null,
    special: (Array.isArray(h.specialDays) ? h.specialDays : [])
      .map((d) => d && d.date ? `${d.date.year}-${String(d.date.month).padStart(2, '0')}-${String(d.date.day).padStart(2, '0')}` : null)
      .filter(Boolean),
  };
}

async function status(key, { ids }) {
  const out = [];
  let units = 0;
  for (const id of ids) {
    units++;
    const r = await call(BASE + '/places/' + encodeURIComponent(id) + '?languageCode=zh-TW', { key, fieldMask: F_STATUS });
    if (!r.ok) {
      if (r.reason === 'invalid' || r.reason === 'denied' || r.reason === 'quota') return { ok: false, units, reason: r.reason, detail: r.detail };
      out.push({ placeId: id, error: r.reason });
      continue;
    }
    const p = r.json || {};
    const bs = p.businessStatus;
    out.push({
      placeId: id,
      closed: bs === 'CLOSED_PERMANENTLY' ? 'permanent' : bs === 'CLOSED_TEMPORARILY' ? 'temporary' : null,
      hours: hours(p.currentOpeningHours) || hours(p.regularOpeningHours),
      regular: hours(p.regularOpeningHours),
      mapsUri: typeof p.googleMapsUri === 'string' ? p.googleMapsUri : '',
    });
  }
  return { ok: true, units, data: { results: out } };
}

// ---------- coords：place ID → 座標（v1.112，SPEC_Google地圖全面化 第二版）----------
// Place Details 只取 id＋location＝**Place Details Essentials**（每月前 10,000 次免費；2026-12-11 讀官方欄位表）。
// 用途只有一個：畫在 Google 地圖上。客戶端只存在那支手機、30 天到期刪（條款 15.3），不寫進記錄、不同步。
async function coords(key, { ids }) {
  const out = [];
  let units = 0;
  for (const id of ids) {
    units++;
    const r = await call(BASE + '/places/' + encodeURIComponent(id), { key, fieldMask: 'id,location' });
    if (!r.ok) {
      if (r.reason === 'invalid' || r.reason === 'denied' || r.reason === 'quota') return { ok: false, units, reason: r.reason, detail: r.detail };
      out.push({ placeId: id, error: r.reason });
      continue;
    }
    const loc = (r.json || {}).location || {};
    const lat = Number(loc.latitude), lng = Number(loc.longitude);
    out.push(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { placeId: id, lat, lng } : { placeId: id, error: 'nolocation' });
  }
  return { ok: true, units, data: { results: out } };
}

// ---------- nearby：類別＋中心 → 最多 5 筆 ----------
async function nearby(key, { cat, lat, lng, radius, max }) {
  const type = NEARBY_TYPES[cat];
  if (!type) return { ok: false, units: 0, reason: 'upstream', detail: 'BAD_CATEGORY' };
  const r = await call(BASE + '/places:searchNearby', {
    key, fieldMask: F_NEARBY, method: 'POST',
    body: {
      includedTypes: [type], maxResultCount: max, rankPreference: 'DISTANCE', languageCode: 'zh-TW',
      locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
    },
  });
  if (!r.ok) return { ok: false, units: 1, reason: r.reason, detail: r.detail };
  const out = [];
  for (const p of (r.json && r.json.places) || []) {
    const loc = (p && p.location) || {};
    if (!Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) continue;
    out.push({
      placeId: typeof p.id === 'string' ? p.id : '',
      name: text(p.displayName),
      addr: typeof p.shortFormattedAddress === 'string' ? p.shortFormattedAddress : '',
      lat: loc.latitude, lng: loc.longitude,
      openNow: p.currentOpeningHours && typeof p.currentOpeningHours.openNow === 'boolean' ? p.currentOpeningHours.openNow : null,
      mapsUri: typeof p.googleMapsUri === 'string' ? p.googleMapsUri : '',
    });
    if (out.length >= max) break;
  }
  return { ok: true, units: 1, data: { results: out } };
}

// ---------- recommend：一站附近、一類，熱門前 20 筆 → 依評論數排 ----------
// Nearby Search 只能照熱門度（POPULARITY）或距離排，沒有「照評論數」；拿熱門前 20 回來自己照評論數重排（§0-7）。
// 一次查詢＝一個中心、一類＝上游一次。評論數、評分只給畫面看，客戶端不存。
async function recommend(key, { cat, lat, lng, radius }) {
  const types = RECOMMEND_TYPES[cat];
  if (!types) return { ok: false, units: 0, reason: 'upstream', detail: 'BAD_CATEGORY' };
  const r = await call(BASE + '/places:searchNearby', {
    key, fieldMask: F_RECOMMEND, method: 'POST',
    body: {
      includedTypes: types, maxResultCount: 20, rankPreference: 'POPULARITY', languageCode: 'zh-TW',
      locationRestriction: { circle: { center: { latitude: lat, longitude: lng }, radius } },
    },
  });
  if (!r.ok) return { ok: false, units: 1, reason: r.reason, detail: r.detail };
  const out = [];
  for (const p of (r.json && r.json.places) || []) {
    if (!p || typeof p.id !== 'string') continue;
    out.push({
      placeId: p.id,
      name: text(p.displayName),
      addr: typeof p.shortFormattedAddress === 'string' ? p.shortFormattedAddress : '',
      types: (Array.isArray(p.types) ? p.types : []).filter((t) => typeof t === 'string').slice(0, 6),
      reviews: Number.isFinite(p.userRatingCount) ? p.userRatingCount : 0,
      rating: Number.isFinite(p.rating) && p.rating >= 0 && p.rating <= 5 ? Math.round(p.rating * 10) / 10 : null,
    });
    if (out.length >= 20) break;
  }
  out.sort((a, b) => b.reviews - a.reviews);
  return { ok: true, units: 1, data: { results: out } };
}

// 換上游（規格 §3 的選項二）時，換掉這個物件的函式即可；簽名與回傳約定照檔頭。
// ---------- legs：一段（兩個 place ID）→ 走路、開車、大眾運輸各一次 computeRoutes（v1.113，Yolin 12-11 C5）----------
// 只用基本功能（不帶 TRAFFIC_AWARE、不帶中途點）＝Compute Routes Essentials。大眾運輸算哪一級官方頁沒寫明，推論是 Essentials
// （頁面上 Pro 的觸發條件只列 TRAFFIC_AWARE 與中途點）。FieldMask 只要時間＋大眾運輸的車種（對應到 train／bus 用）。
// 回分鐘數（無條件進位）；某一種查不到（沒有路線、該方式不通）就是 null。金鑰無效／被拒／額度用完整個中止。
const ROUTES = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const F_LEG = 'routes.duration';
const F_LEG_TRANSIT = 'routes.duration,routes.legs.steps.transitDetails.transitLine.vehicle.type';
const RAIL = new Set(['RAIL', 'METRO_RAIL', 'SUBWAY', 'TRAM', 'MONORAIL', 'HEAVY_RAIL', 'COMMUTER_TRAIN', 'HIGH_SPEED_TRAIN', 'LONG_DISTANCE_TRAIN', 'FUNICULAR', 'CABLE_CAR', 'GONDOLA_LIFT']);
const BUS = new Set(['BUS', 'INTERCITY_BUS', 'TROLLEYBUS', 'SHARE_TAXI']);
export function transitKindOf(route) {
  const types = [];
  for (const lg of (route && route.legs) || []) for (const st of (lg && lg.steps) || []) {
    const t = st && st.transitDetails && st.transitDetails.transitLine && st.transitDetails.transitLine.vehicle && st.transitDetails.transitLine.vehicle.type;
    if (typeof t === 'string') types.push(t);
  }
  if (!types.length) return null;                 // 只有走路的「大眾運輸」路線＝沒有大眾運輸
  if (types.some((t) => RAIL.has(t))) return 'train';
  if (types.some((t) => BUS.has(t))) return 'bus';
  if (types.includes('FERRY')) return 'boat';
  return 'train';
}
const minutesOf = (d) => {
  const m = /^(\d+(?:\.\d+)?)s$/.exec(typeof d === 'string' ? d : '');
  return m ? Math.max(1, Math.ceil(Number(m[1]) / 60)) : null;
};
async function legs(key, { from, to, depart }) {
  const out = { walk: null, car: null, transit: null, transitKind: null };
  let units = 0;
  for (const [mode, travelMode] of [['walk', 'WALK'], ['car', 'DRIVE'], ['transit', 'TRANSIT']]) {
    units++;
    const body = { origin: { placeId: from }, destination: { placeId: to }, travelMode, languageCode: 'zh-TW' };
    if (mode === 'transit' && depart) body.departureTime = depart;
    const r = await call(ROUTES, { key, fieldMask: mode === 'transit' ? F_LEG_TRANSIT : F_LEG, method: 'POST', body });
    if (!r.ok) {
      if (r.reason === 'invalid' || r.reason === 'denied' || r.reason === 'quota') return { ok: false, units, reason: r.reason, detail: r.detail };
      continue;                                    // 這一種查不到：留 null
    }
    const route = ((r.json && r.json.routes) || [])[0];
    const min = route ? minutesOf(route.duration) : null;
    if (min == null) continue;
    if (mode === 'transit') {
      const kind = transitKindOf(route);
      if (!kind) continue;
      out.transit = min; out.transitKind = kind;
    } else out[mode] = min;
  }
  return { ok: true, units, data: { leg: out } };
}

// ---------- shapes：幾段（各兩個 place ID＋怎麼去）→ 每段沿著路的線（v1.148.0，Yolin 2026-12-23「直接做沿路版」）----------
// 每段一次 computeRoutes、一樣只用基本功能（Essentials）；最多 10 段，一起發（一段一段等的話要好幾秒）。
// 只畫在 Google 地圖上；客戶端只存在那支手機 30 天（條款 15.3），不寫進記錄、不同步。
// segs：[[1 走路｜0 搭車, 編碼 polyline]…]；[]＝Google 說沒有路；null＝這一段這次出錯（客戶端過一陣子再問，不記成「沒有路」）。
// rail 只給日本以外用：Google 的大眾運輸在日本查不到（2026-12-23 實測），日本的鐵路由 App 自帶的資料畫。
const F_SHAPE = 'routes.polyline.encodedPolyline';
const F_SHAPE_RAIL = 'routes.legs.steps.polyline.encodedPolyline,routes.legs.steps.travelMode';
// 鐵路要給一個出發時刻，不給就是「現在」：半夜看地圖會變成沒有車。下一個 UTC 8 點＝台灣下午 4 點、日韓 5 點、歐洲早上
const dayTrain = () => { const d = new Date(Date.now() + 3600000); d.setUTCHours(d.getUTCHours() >= 8 ? 32 : 8, 0, 0, 0); return d.toISOString(); };
const lineOf = (x) => (x && x.polyline && typeof x.polyline.encodedPolyline === 'string' ? x.polyline.encodedPolyline : '');
async function shapes(key, { legs: list }) {
  const got = await Promise.all(list.map(({ from, to, mode }) => call(ROUTES, {
    key, fieldMask: mode === 'rail' ? F_SHAPE_RAIL : F_SHAPE, method: 'POST',
    body: {
      origin: { placeId: from }, destination: { placeId: to }, languageCode: 'zh-TW', polylineQuality: 'HIGH_QUALITY',
      ...(mode === 'rail' ? { travelMode: 'TRANSIT', departureTime: dayTrain(), transitPreferences: { allowedTravelModes: ['TRAIN', 'SUBWAY', 'LIGHT_RAIL', 'RAIL'] } }
        : { travelMode: mode === 'walk' ? 'WALK' : 'DRIVE' }),
    },
  })));
  const units = list.length;
  const stop = got.find((r) => !r.ok && (r.reason === 'invalid' || r.reason === 'denied' || r.reason === 'quota'));
  if (stop) return { ok: false, units, reason: stop.reason, detail: stop.detail };
  return { ok: true, units, data: { results: list.map(({ from, to, mode }, i) => {
    const r = got[i], route = r.ok ? ((r.json && r.json.routes) || [])[0] : null;
    let segs = r.ok ? [] : null;
    if (route && mode !== 'rail') { const p = lineOf(route); if (p) segs = [[mode === 'walk' ? 1 : 0, p]]; }
    if (route && mode === 'rail') {
      for (const lg of route.legs || []) for (const st of (lg && lg.steps) || []) { const p = lineOf(st); if (p) segs.push([st.travelMode === 'WALK' ? 1 : 0, p]); }
      if (!segs.some(([walk]) => !walk)) segs = [];        // 只有走路的「鐵路」＝那裡沒有鐵路
    }
    return { from, to, mode, segs };
  }) } };
}

export const UPSTREAM = { name: 'places-new', testKey, resolve, search, status, nearby, recommend, coords, legs, shapes };
