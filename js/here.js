// 「今天是第幾天、現在在哪一站、下一站去哪、今晚住哪」——讀資料的那一層；挑哪一站的規則在 js/nextstop.js（純函式）。
// 主頁、任務頁、找附近、首頁旅程卡共用同一份答案：以前主頁說第 1 天、任務頁開著今天的，兩頁對不起來。
import * as store from './store.js';
import { passedIds, pickNext, pickHolds, flightSoon } from './nextstop.js';
import { tripPhase } from './tripday.js';
import { spotTimes } from './spottime.js';
import { stayForSpot } from './theme.js';
import { storedLegMin } from './autolegs.js';
import { LEG_NO_DURATION, legModeOf } from './legs.js';
import { staysOf } from './stays.js';
import { flightsOf } from './flights.js';

// 今天是這趟的第幾天：0 = 還沒開始、-1 = 已結束、null = 沒設日期、正整數 = 進行中
export function dayForToday(t) {
  const p = tripPhase(t.startDate, t.endDate);
  return { none: null, before: 0, after: -1, during: p.day }[p.phase];
}

// 旅程結束了沒：只看結束日（過了那天 23:59:59）。沒填結束日的不算結束
export function tripEnded(t) {
  if (!t.endDate) return false;
  return new Date(t.endDate + 'T23:59:59') < new Date();
}

export const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// 今晚住（規劃 5.1）：今天落在 [入住, 退房) 的住宿；只填了入住日的，只有入住那天算。點了用地圖帶過去（有地址用地址、沒有用名稱）。
// 住宿沒有「入住時間」這個欄位，所以不寫時間（規劃寫的「・入住時間」做不到，照實不寫）。日期是使用者填的，不從站名推。
export const tonightStays = (tripId) => staysOn(tripId, todayIso());
export function staysOn(tripId, today) {
  return !today ? [] : staysOf(tripId).filter((s) => s.checkIn && (s.checkOut ? s.checkIn <= today && today < s.checkOut : s.checkIn === today));
}

// 在「換一站」挑的飯店（v1.136.0 起每一天住的都能挑）：只記在這支手機、只管今天；不寫進會同步的 here 記錄——那一筆存的是景點編號
const hereStayKey = (tripId) => 'tripquest.hereStay.' + tripId;
export function pickedStay(tripId) {
  try {
    const v = JSON.parse(localStorage.getItem(hereStayKey(tripId)) || 'null');
    return v && v.day === todayIso() ? staysOf(tripId).find((s) => s.id === v.id) || null : null;
  } catch { return null; }
}
export function setPickedStay(tripId, stay) {
  try {
    if (stay) localStorage.setItem(hereStayKey(tripId), JSON.stringify({ id: stay.id, day: todayIso() }));
    else localStorage.removeItem(hereStayKey(tripId));
  } catch { /* 存不了就照自動的 */ }
}

const when = (x) => x.takenAt || x.createdAt || 0;
const shotsOf = (spotId) => store.questsOf(spotId).flatMap((q) => store.submissionsOf(q.id));

// 使用者自己挑的「現在這一站」（會同步給全家），還算數才回它的 id，不算數回 null。
// 旅程進行中只認今天挑的；forNext＝主頁的下一站，再多兩種放手（規則見 nextstop.js 的 pickHolds）。
export function hereSpotOf(tripId, { forNext = false } = {}) {
  const id = store.getHereSpot(tripId);
  if (!id) return null;
  const t = store.get(tripId), rec = store.hereRecord(tripId);
  const during = !!t && dayForToday(t) > 0;
  if (!during || !rec) return id;
  const s = store.get(id), tm = spotTimes(s);
  const lastPhoto = forNext ? Math.max(0, ...shotsOf(id).map((x) => x.createdAt || 0)) : 0;
  const stay = tm.stayMin || stayForSpot(s);
  // 離開時間只看那一站自己填的「幾點到」，而且那一站要排在今天：排在別天的站，它的時間不是今天的時間
  const leaveMin = tm.startMin != null && (s.day || 1) === dayForToday(t) ? tm.startMin + stay : null;
  return pickHolds({ at: rec.updatedAt, now: new Date(), during, forNext, lastPhoto, leaveMin }) ? id : null;
}

// 判斷「走過了沒」要用的東西：現在幾點、今天在那一站最後一張照片幾點、存著的車程、推算的停留
function clockOf(now) {
  return {
    nowMin: now.getHours() * 60 + now.getMinutes(),
    photoMin: (s) => {
      const at = shotsOf(s.id).map((x) => new Date(when(x))).filter((d) => d.toDateString() === now.toDateString());
      return at.length ? Math.max(...at.map((d) => d.getHours() * 60 + d.getMinutes())) : null;
    },
    legMinOf: storedLegMin,
    noDataOf: (a, b) => LEG_NO_DURATION.includes(legModeOf(a, b)) && storedLegMin(a, b) == null,
    stayOf: (s) => stayForSpot(s),
  };
}

// 「帶我去」要帶去哪（v1.135.0；Yolin 2026-12-17：「請自動加入當天的飯店」；2026-12-24 起旅程中以今天為準）：
// 回 { spot } 或 { stay } 或 null。先後：今天挑的飯店 → 自己挑的那一站 → 今天第一個還沒走過的站 → 今晚的飯店 → 之後日子的第一站。
// 整趟全部拍完、後面也沒有站時回 null（主頁換成「任務全部完成了」那張，飯店照舊在下面「今晚住」那一列）。
export function nextStop(tripId, t = store.get(tripId)) {
  const todayDay = dayForToday(t);
  const manualId = hereSpotOf(tripId, { forNext: true });
  return pickNext({
    spots: store.spotsOf(tripId), todayDay, stats: (s) => store.spotProgress(s.id),
    tonight: todayDay > 0 ? tonightStays(tripId)[0] || null : null,
    manual: manualId ? store.get(manualId) : null,
    pickedStay: tripEnded(t) ? null : pickedStay(tripId),
    ...clockOf(new Date()),
  });
}

// 旅程中主頁要提的航班：今天還沒飛完的、或明天的（規則見 nextstop.js 的 flightSoon）；不在旅程中回 null
export function flightNow(tripId, t = store.get(tripId)) {
  if (!(dayForToday(t) > 0)) return null;
  const now = new Date(), next = new Date(now);
  next.setDate(next.getDate() + 1);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return flightSoon(flightsOf(tripId), { iso: iso(now), tomorrow: iso(next), nowMin: now.getHours() * 60 + now.getMinutes() });
}

// 今天還沒走過的站（照順序；不在旅程中就是空的）：主頁「今天接下來」用
export function leftToday(tripId, t = store.get(tripId)) {
  const todayDay = dayForToday(t);
  if (!(todayDay > 0)) return [];
  const list = store.spotsOf(tripId).filter((s) => (s.day || 1) === todayDay);
  const passed = passedIds(list, { ...clockOf(new Date()), seen: (s) => store.spotProgress(s.id).done > 0 });
  return list.filter((s) => !passed.has(s.id));
}
