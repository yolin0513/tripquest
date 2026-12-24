// 住宿清單（2026-11-05 投票：docs/VOTE_2026-11-05_航班待買住宿.md；Yolin 同日四題都 OK）。
//
// 型別 `stay`，一間一筆，掛 tripId。進 merge.js 的 TRACKED（2:1）：name／dates／addr／note 四組——
// 一人改名稱、一人改日期，兩邊都留下；入住與退房同一組，不合出半套日期；
// 名稱與地點代號、座標也同一組（v1.151.0），不合出「新飯店的名字配舊飯店的地圖」。
//
// 規矩（三票一致）：
//   · 存**實際日期**（YYYY-MM-DD），不存「第幾晚」：行程整段往後挪，飯店不會跟著偷偷搬到沒訂過的晚上。
//   · 行程日期改了不平移、不刪；落在行程外照實寫「不在行程日期內」。
//   · 不連 spot；**不准**從站名（飯店、民宿）、花費類別「住宿」、geocode 的 hotel、maps.js 的 GENERIC 推「這是住宿」。
//   · 晚數＝使用者填的退房日減入住日（算術、不是推測）；缺一個日期就不寫晚數，不寫「0 晚」。

import * as store from './store.js';

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const normDate = (v) => (typeof v === 'string' && ISO.test(v) && !Number.isNaN(new Date(v + 'T00:00:00').getTime()) ? v : null);
const dayNum = (iso) => Math.round(new Date(iso + 'T00:00:00').getTime() / 86400000);

// 住宿的 Google 地圖連結（今晚住、行程分頁那一列）：有 Google 的 place ID 就帶上，Google 地圖照它定位。
// 2026-12-11 Yolin 定案「住宿的座標改用 Google」：照 Google 條款（SPEC_Google地圖代理「只有 place ID 可以寫進記錄」），
// Google 的座標不存、也不畫在免費地圖上——位置交給 place ID；沒有 place ID 才照地址／名稱查。
// Google 的網址規格：帶 destination_place_id／query_place_id 時，destination／query 也要一起給（文字當備援）。
export function stayMapUrl(s, mode = 'dir') {
  const q = encodeURIComponent(s.address || s.name || '');
  const pid = s.placeId ? encodeURIComponent(s.placeId) : '';
  return mode === 'dir'
    ? `https://www.google.com/maps/dir/?api=1&destination=${q}${pid ? '&destination_place_id=' + pid : ''}`
    : `https://www.google.com/maps/search/?api=1&query=${q}${pid ? '&query_place_id=' + pid : ''}`;
}

export function staysOf(tripId) {
  return store.exportRecords()
    .filter((r) => r.type === 'stay' && r.tripId === tripId && !r.deleted)
    .sort((a, b) => (a.checkIn ? 0 : 1) - (b.checkIn ? 0 : 1)
      || String(a.checkIn || '').localeCompare(String(b.checkIn || ''))
      || ((a.createdAt || 0) - (b.createdAt || 0))
      || String(a.id).localeCompare(String(b.id)));
}

// 前一晚住哪（v1.129.0；路線圖從前一晚的住宿出發）：iso 是那一天的日期，回「前一天晚上」住的那一間，沒有就 null。
// 判斷跟行程頁「今晚住」同一條：入住日 <= 那一晚 < 退房日；沒填退房日的只算入住那一晚。用 UTC 算前一天（日期字串沒有時區）。
export function prevNightOf(stays, iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return null;
  const d = new Date(iso + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() - 1);
  const prev = d.toISOString().slice(0, 10);
  return (stays || []).find((s) => s.checkIn && (s.checkOut ? s.checkIn <= prev && prev < s.checkOut : s.checkIn === prev)) || null;
}

// 兩個日期都有、退房晚於入住才回晚數；其餘 null（畫面就不寫晚數）
export function nightsOf(s) {
  const a = normDate(s.checkIn), b = normDate(s.checkOut);
  if (!a || !b) return null;
  const n = dayNum(b) - dayNum(a);
  return n >= 1 ? n : null;
}

// 相對行程：{ inTrip: true, from, to }（第 from～to 晚）／{ inTrip: false }／null（算不出：缺日期或行程沒日期）
export function tripNights(s, trip) {
  const n = nightsOf(s);
  const st = normDate(trip && trip.startDate), en = normDate(trip && trip.endDate);
  if (n == null || !st) return null;
  const from = dayNum(s.checkIn) - dayNum(st) + 1;
  const to = from + n - 1;
  const lastNight = en ? dayNum(en) - dayNum(st) : null;        // 最後一晚＝回程前一天
  if (from < 1 || (lastNight != null && to > lastNight)) return { inTrip: false };
  return { inTrip: true, from, to };
}

export function checkStay(v) {
  const name = String(v.name || '').trim();
  if (!name) return '要寫住哪裡';
  const a = normDate(v.checkIn), b = normDate(v.checkOut);
  if (a && b && dayNum(b) <= dayNum(a)) return '退房要比入住晚';
  return '';
}

export async function saveStay(tripId, v, existing = null) {
  const rec = {
    name: String(v.name || '').trim(),
    checkIn: normDate(v.checkIn), checkOut: normDate(v.checkOut),
    address: String(v.address || '').trim(), note: String(v.note || '').trim(),
  };
  // Google 找到的才有 placeId（Places 的 ID 可以存）；座標只有 v1.103.6～v1.106 存過（兩個都要是數字）。新加的一間沒有就不寫這幾欄
  if (v.placeId) rec.placeId = String(v.placeId);
  if (Number.isFinite(v.lat) && Number.isFinite(v.lng)) { rec.lat = v.lat; rec.lng = v.lng; }
  if (!existing) return store.put({ type: 'stay', tripId, ...rec });
  // 修改：名稱、代號、座標講的是同一間，四個一起送。換了一間（名稱或代號不一樣）→ 這次沒有的就是空的：上一間的代號與座標不留，
  // 打開表單這段時間旅伴替上一間選好的地點也不會配到這一間的名字。還是同一間 → 座標照舊
  const same = rec.name === existing.name && (rec.placeId || '') === (existing.placeId || '');
  const full = { placeId: '', lat: same ? existing.lat : null, lng: same ? existing.lng : null, ...rec };
  return store.patch(existing.id, onlyChanged(existing, full, [['name', 'placeId', 'lat', 'lng'], ['checkIn', 'checkOut'], ['address'], ['note']]));
}

// 只送跟打開表單時不一樣的那幾組（2026-12-18；航班也用）。整份送出的話，我只改備註，
// 旅伴在這段時間改好的日期會被我手上的舊日期蓋回去。同一組的一起送：不合出沒人填過的組合。
export function onlyChanged(old, rec, groups) {
  const out = {};
  for (const g of groups) {
    const ks = g.filter((k) => k in rec);
    if (ks.some((k) => (rec[k] ?? '') !== (old[k] ?? ''))) for (const k of ks) out[k] = rec[k];
  }
  return out;
}

export async function removeStay(id) { return store.remove(id); }
