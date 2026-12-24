// 從住宿出發、回住宿那兩段怎麼去（v1.150.0；docs/VOTE_20261224_住宿兩段怎麼去.md）。
// 「這一天有沒有這兩段、是哪一間」只在這裡判斷：行程頁、路線圖、調整行程都問 stayEnds()。
//
// 存在哪（都掛在景點上，住宿那一筆記錄完全不動）：
//   從住宿出發 → 那一天第 1 站的 legFrom／legMode／legMin／legMinOf。跟站與站之間同一組欄位，只是 legFrom 寫的是住宿的鑰匙。
//   回住宿     → 那一天最後一站的 backTo／backMode／backMin（全新的一組；只有一站的那天兩段都掛在同一站，所以不能共用上面那組）。
// 鑰匙＝「住宿記錄 id@名稱與地點代號的短雜湊」。讀的時候對得上才算，對不上就是「還沒設定」，資料不清掉——
//   跟 legs.js 的 legFrom 同一套：換了第 1 站、那一晚改住別間都會退回還沒設定，換回來就還在。
//   只用 id 的話，把這一筆住宿改成另一間飯店，舊的選擇會套到沒人選過的一段。
//   用雜湊不用原字：legFrom 會跟著「任務代碼」出去（舊版 App 也會），不能把飯店名稱帶出去。
import { hashStr } from './poster/deco.js';
import { haversine } from './geo.js';
import { googlePlaceIdOf } from './maps.js';
import { staysOn } from './here.js';
import { staysOf, prevNightOf } from './stays.js';
import { dayIso } from './tripday.js';

const HERE = 60;                                            // 公尺：第 1 站（最後一站）就是住的那一間（跟 routeart.js 的 near 同一個大小）

export const stayKey = (st) => `${st.id}@${hashStr(`${st.placeId || ''}|${st.name || ''}`).toString(36)}`;

// 住宿 → 可以當「前一站／這一站」用的樣子（legs.js、autolegs.js、路線圖都照景點那樣讀它）
const nodeOf = (st, tripId, day) => ({ id: stayKey(st), stay: true, tripId, day, name: st.name, placeId: st.placeId || '', googlePlaceId: st.placeId || '', lat: st.lat, lng: st.lng });

const pos = (p) => (p.lat != null && p.lng != null ? { lat: Number(p.lat), lng: Number(p.lng) } : null);
function samePlace(st, s) {
  const a = googlePlaceIdOf(st), b = googlePlaceIdOf(s), p = pos(st), q = pos(s);
  if (a && b && a === b) return true;
  if (p && q) return haversine(p, q) < HERE;
  return !(a && b) && !!st.name && st.name === s.name;      // 位置比不出來：名字一字不差才算
}

// from／to：前一晚、今晚住的那一筆（沒有就 null）；spots：那一天的站，照順序。
// 回 { origin, tonight, out, back }：
//   origin／tonight：給路線圖的兩個點（那一天沒有站也有 tonight）；
//   out／back：要不要有「從住宿出發」「回住宿」那一段，有就是同一個點，沒有是 null（那天沒有站、那一站就是住的那一間）。
export function endsOf({ from = null, to = null }, spots, tripId = '', day = 1) {
  const first = spots[0], last = spots[spots.length - 1];
  const origin = from ? nodeOf(from, tripId, day) : null, tonight = to ? nodeOf(to, tripId, day) : null;
  // 回程那一段轉成「到達站的樣子」：前一站＝最後一站
  if (tonight && last && last.backTo === tonight.id) Object.assign(tonight, { legFrom: last.id, legMode: last.backMode, legMin: last.backMin, legMinOf: `${last.id}>${last.backMode}` });
  return { origin, tonight, out: origin && first && !samePlace(origin, first) ? origin : null, back: tonight && last && !samePlace(tonight, last) ? tonight : null };
}
export function stayEnds(trip, day, spots) {
  const iso = dayIso(trip, day);                            // 行程沒日期（或那一趟已經不在了）→ null，兩頭都沒有
  return iso ? endsOf({ from: prevNightOf(staysOf(trip.id), iso), to: staysOn(trip.id, iso)[0] }, spots, trip.id, day) : endsOf({}, spots);
}

// 「怎麼去」那個面板要寫到哪裡：站與站之間、從住宿出發寫在到達站；回住宿寫在最後一站自己的那一組。
//   row：那一列在畫面上的代號；spot：寫哪一站；set(方式, 分鐘或 null)／none：要寫進去的欄位；has(記錄, 方式, 分鐘)：記錄還是不是剛剛存的那一筆
export function legSlot(prev, s) {
  if (s.stay) return {
    row: `back:${prev.id}`, spot: prev.id,
    set: (k, min) => ({ backTo: s.id, backMode: k, backMin: min }),
    none: { backTo: null, backMode: null, backMin: null },
    has: (r, k, min) => r.backTo === s.id && r.backMode === k && (r.backMin ?? null) === min,
  };
  return {
    row: s.id, spot: s.id,
    set: (k, min) => ({ legFrom: prev.id, legMode: k, legMin: min, legMinOf: min == null ? null : `${prev.id}>${k}` }),
    // legAutoFrom：自己清掉的，不要又自動填回來。住宿那一段本來就不自動查，不去動它（那一欄記的是站與站之間查過哪一段）
    none: { legFrom: null, legMode: null, legMin: null, legMinOf: null, ...(prev.stay ? {} : { legAutoFrom: prev.id }) },
    has: (r, k, min) => r.legFrom === prev.id && r.legMode === k && (r.legMin ?? null) === min,
  };
}
