// 「下一站」是哪一站——純函式：不碰畫面、不讀資料，要用的東西全部由外面傳進來（scripts/nextstoptest.mjs，秒級）。
// 讀資料、接起來的那一層在 js/here.js；主頁、找附近、首頁旅程卡問的是同一個問題，答案只從這裡出。
//
// 2026-12-24 以前是「整趟照順序第一個任務沒拍完的站」。旅程中實際用起來有三個問題（Yolin 要求重新檢視時走一遍量到的）：
//   · 沒有每一站都拍照的人，第 3 天打開還是被帶回第 1 天那一站；
//   · 沒有任務的站（用 Google 找的店家、餐廳多半沒有）永遠輪不到，整趟都沒有任務時主頁根本沒有下一站；
//   · 只有少數站有任務、又都拍完時，旅程中途主頁就變成「任務全部完成了」。
// 現在旅程進行中以「今天」為準；沒設日期、還沒出發、已經結束，照舊是第一個沒拍完的。
import { spotTimes, etaChain } from './spottime.js';

// 今天的站裡，哪幾站算「走過了」。回一個 id 的 Set。算走過的三種：
//   1. 那一站拍過照片（人到了，下一站就是後面那一站；它剩下的任務在任務頁照樣展開著）；
//   2. 時間過了：知道幾點離開（幾點到＋停留），而且現在已經到了那個時間；
//   3. 後面有一站已經到了（拍過照片，或它的「幾點到」已經過了）。
// 幾點到、停留：使用者填的優先，沒填就用行程分頁那一套推（etaChain：存著的車程＋推算的停留）。推的只拿來決定指到哪一站，
// 不會變成畫面上的字；推不出來的站就只看照片。
// 自己填的時間還沒到的站，2、3 都不算（順序跟時間對不起來、或先去了後面那一站）：它是還沒去，不是走過了。
// 走得比原定晚：最後拍照的那一站是 12:30 拍的，後面那一站原定 11:30～12:30——人不可能已經去過，後面的時間一起往後順延再判。
//   nowMin 現在是今天的第幾分鐘；seen(spot) 拍過照片沒有；photoMin(spot) 今天在那一站最後一張照片是第幾分鐘（沒有就 null）；
//   legMinOf／noDataOf 同 etaChain；stayOf(spot) 推算的停留分鐘
export function passedIds(list, { nowMin, seen, photoMin = () => null, legMinOf = () => null, noDataOf = () => false, stayOf = () => null }) {
  const eta = etaChain(list, legMinOf, noDataOf, stayOf);
  let last = -1;                                    // 最後一個拍過照片的站
  list.forEach((s, i) => { if (seen(s)) last = i; });
  const shot = last >= 0 ? photoMin(list[last]) : null;
  let late = 0;
  if (shot != null) {
    const k = eta.findIndex((e, i) => i > last && e.arrive != null);
    if (k >= 0) late = Math.max(0, shot + (k === last + 1 ? legMinOf(list[last], list[k]) || 0 : 0) - eta[k].arrive);
  }
  const out = new Set();
  let laterReached = false;
  for (let i = list.length - 1; i >= 0; i--) {
    const s = list[i], t = spotTimes(s);
    const at = eta[i].arrive == null ? null : eta[i].arrive + (i > last ? late : 0);
    const stay = t.stayMin || stayOf(s);
    const been = seen(s);
    const notYet = t.startMin != null && at > nowMin;
    const left = at != null && stay > 0 && nowMin >= at + stay;
    if (been || (!notYet && (left || laterReached))) out.add(s.id);
    if (been || (at != null && at <= nowMin)) laterReached = true;
  }
  return out;
}

// 下一站。回 { spot }、{ stay } 或 null（null＝沒有要去的地方了：整趟都拍完，或旅程中今天走完、今晚沒填住宿、後面也沒有站）。
//   spots    整趟的站（照天、照順序）
//   todayDay 今天是第幾天（正整數＝進行中；null 沒設日期、0 還沒出發、-1 已結束）
//   stats(s) 那一站的任務 { done, total }
//   tonight  今晚住的飯店（沒有就 null）
//   manual   使用者自己挑的那一站（還算數的；沒有就 null）；pickedStay 今天在「換一站」挑的飯店
//   其餘同 passedIds
export function pickNext({ spots, todayDay, stats, tonight = null, manual = null, pickedStay = null, ...clock }) {
  if (pickedStay) return { stay: pickedStay };
  if (manual) return { spot: manual };
  const undone = spots.filter((s) => { const p = stats(s); return p.total > 0 && p.done < p.total; });
  if (!(todayDay > 0)) return undone[0] ? { spot: undone[0] } : null;

  const today = spots.filter((s) => (s.day || 1) === todayDay);
  const seen = (s) => stats(s).done > 0;
  const passed = passedIds(today, { ...clock, seen });
  const next = today.find((s) => !passed.has(s.id));
  if (next) return { spot: next };
  // 今天走完了：今晚的飯店 → 之後日子的第一站。都沒有就是 null，不回頭帶去前幾天沒拍完的站（人不會為了補一張照片回去）
  const later = spots.find((s) => (s.day || 1) > todayDay && !seen(s));
  const allDone = !undone.length && spots.some((s) => stats(s).total > 0);
  if (allDone && !later) return null;
  if (tonight) return { stay: tonight };
  return later ? { spot: later } : null;
}

// 旅程中主頁要不要提航班：今天還沒飛完的 → 明天的；再後面的不提（行程分頁那一天看得到）。回 { f, day: '今天'｜'明天' } 或 null。
//   今天的航班什麼時候收掉：抵達時間過了；沒填抵達就看起飛時間；兩個都沒填（或隔天才抵達）那一天就一直放著。
//   list 照起飛日、起飛時間排好的航班；iso 今天、tomorrow 明天（YYYY-MM-DD）；nowMin 現在是今天的第幾分鐘
export function flightSoon(list, { iso, tomorrow, nowMin }) {
  const min = (v) => { const m = /^(\d\d):(\d\d)$/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : null; };
  const over = (f) => {
    if (f.arrDate && f.arrDate !== iso) return false;
    const end = min(f.arrTime) ?? min(f.depTime);
    return end != null && nowMin >= end;
  };
  const f = list.find((x) => x.depDate === iso && !over(x));
  if (f) return { f, day: '今天' };
  const next = list.find((x) => x.depDate === tomorrow);
  return next ? { f: next, day: '明天' } : null;
}

// 使用者自己挑的「現在這一站」還算不算數。只在旅程進行中會放手（沒設日期、還沒出發、結束後照舊，跟以前一樣）：
//   · 不是今天挑的 → 不算（昨天挑了、那一站的任務沒拍完，今天一早打開不該還停在昨天那一站）；
//   · forNext（主頁的下一站）再多兩種：挑了之後在那一站拍了照片（到了，該看下一站了）、
//     那一站的離開時間在挑了之後才過。挑的時候時間就已經過了＝他知道自己晚了，尊重他挑的。
//   at 挑的時間（毫秒）、now 現在（Date）、lastPhoto 那一站最後一張照片的時間（毫秒，沒有就 0）、leaveMin 離開時間（今天的第幾分鐘，不知道就 null）
export function pickHolds({ at, now, during, forNext = false, lastPhoto = 0, leaveMin = null }) {
  if (!during) return true;
  const a = new Date(at || 0);
  if (a.getFullYear() !== now.getFullYear() || a.getMonth() !== now.getMonth() || a.getDate() !== now.getDate()) return false;
  if (!forNext) return true;
  if (lastPhoto > a.getTime()) return false;
  const mins = (d) => d.getHours() * 60 + d.getMinutes();
  return !(leaveMin != null && mins(a) < leaveMin && mins(now) >= leaveMin);
}
