// 用地圖帶路 —— 盡量用「地名」而不是座標組 Google Maps 連結，
// 這樣使用者在 Google Maps 上看到的是看得懂的地名。
// 這些是 Google Maps 的 universal link，手機裝了 App 會直接喚起 App。

// 太通用、搜不到的名稱（自由輸入的無名地點才會出現）
const GENERIC = /^(午餐|晚餐|早餐|宵夜|吃飯|用餐|中餐|下午茶|喝咖啡|休息|住宿|飯店|旅館|民宿|hotel|集合|會合|停車|買東西|購物|逛街|自由活動|回程|出發|返程|未命名|這裡|那裡|待定|待安排|其他|tbd|—|\.{2,})/i;

// 回傳「拿去搜尋的字串」，或 null（代表要退回座標）
export function bestQuery(spot) {
  if (!spot) return null;
  const name = String(spot.name || spot.nameLocal || '').trim();
  const region = String(spot.region || '').trim();
  const district = String(spot.district || '').trim();
  const wiki = spot.wikiRef || {};
  const wikiTitle = wiki.title ? String(wiki.title).trim() : '';

  // 用顯示名（使用者看得懂的中文）；只有當維基標題是「當地語言」名稱時才改用它
  // （例如日本景點的日文名，在 Google Maps 命中率較高）
  let base = name;
  if (wikiTitle.length >= 2 && wiki.lang && wiki.lang !== 'zh' && wiki.lang !== 'zh-tw') base = wikiTitle;
  if (!base && wikiTitle.length >= 2) base = wikiTitle;

  // 名稱不夠明確 → 交給呼叫端退回座標
  const usable = base.length >= 2 && !(spot.source === 'auto' && GENERIC.test(base));
  if (!usable) return null;

  // 加地區 / 行政區前綴幫助搜對地方（名稱裡沒有才加）
  const parts = [base];
  if (region && !base.includes(region)) parts.push(region);
  else if (district && !base.includes(district)) parts.push(district);
  return parts.join(' ');
}

function coord(spot) {
  return (spot && spot.lat != null && spot.lng != null) ? `${spot.lat},${spot.lng}` : null;
}

// 在地圖上「顯示」這個景點
export function mapsSearchUrl(spot) {
  const q = bestQuery(spot);
  const target = q || coord(spot);
  if (!target) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(target)}${pid(spot, 'query_place_id')}`;
}

// 有 Google place ID（2026-12-09 地圖代理 P1／P4 寫進景點的）就一起帶上：Google 地圖會直接開那一個地點，
// 不靠名稱猜（同名分店）。沒有就一個字都不加——既有連結完全不變。
const PID_RE = /^[A-Za-z0-9_-]{10,300}$/;
// 景點庫編號的樣子：全小寫英數與連字號（data/places 135 筆都是；scripts/mapsclienttest.mjs 的 C12 逐筆核對、有新的不合就紅）。
const CURATED_ID_RE = /^[a-z0-9-]+$/;
// 這一站的 Google place ID（v1.104 起存在 googlePlaceId；SPEC_簡化排行程 §0-9）。
// 舊資料（v1.101～v1.103）把 Google 的 ID 寫在 placeId——讀的時候相容、**不回寫**（改寫既有資料要 Yolin 決定）：
//   placeId 長得像 place ID、又不像景點庫編號（Google 的 ID 有大寫，景點庫的是全小寫）才當成 Google 的。
//   這也接得住 v1.103 以前「Google 候選靠名字對到景點庫、placeId 被 Google ID 蓋掉」的那種景點。
// 景點庫編號一律不當成 place ID：以前 135 筆裡有 113 筆符合 PID_RE，導航連結會帶一個 Google 不認得的 ID。
export function googlePlaceIdOf(spot) {
  if (!spot) return null;
  const g = spot.googlePlaceId;
  if (typeof g === 'string' && PID_RE.test(g)) return g;
  const p = spot.placeId;
  if (typeof p === 'string' && PID_RE.test(p) && !CURATED_ID_RE.test(p)) return p;
  return null;
}
function pid(spot, param) {
  const g = googlePlaceIdOf(spot);
  return g ? `&${param}=${encodeURIComponent(g)}` : '';
}

// 搜尋結果、推薦景點的每一列「🗺️ 地圖」（2026-12-11 Yolin：「只看名字不知道是什麼，需要實際開啟Google map看照片和評論」）。
// 還沒加進行程的候選用：有 place ID（Google 的列）就帶 query_place_id，Google 地圖直接開那一家；
// 沒有（景點庫、免費地圖的列）就用「名稱＋地址」當搜尋字（地址已經含名稱就只用地址）。官方免金鑰連結，不經代理、不花次數。
export function mapsLookUrl({ name = '', addr = '', placeId = '' } = {}) {
  const n = String(name || '').trim(), a = String(addr || '').trim();
  const q = a && n && a.includes(n) ? a : [n, a].filter(Boolean).join(' ');
  if (!q) return null;
  const p = typeof placeId === 'string' && PID_RE.test(placeId) ? `&query_place_id=${encodeURIComponent(placeId)}` : '';
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p ? n || q : q)}${p}`;
}

// 「導航到」這個景點
export function mapsDirUrl(spot) {
  const q = bestQuery(spot);
  const target = q || coord(spot);
  if (!target) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target)}${pid(spot, 'destination_place_id')}`;
}

// 這個景點的地圖連結是用名稱（true）還是退回座標（false）—— 供文案 / 除錯用
export function isNameBased(spot) {
  return bestQuery(spot) != null;
}
