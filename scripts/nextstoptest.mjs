// 「下一站」是哪一站的規則（npm run nextstoptest；秒級、不開瀏覽器）
//
// 涵蓋的程式：js/nextstop.js、js/dayorder.js（時間、站、任務完成數全部自己造好傳進去，不靠現在幾點）
// 畫面上的入口：下一站卡、換一站由 hometest 的 C、D 兩節驗；改了時間或換天排到哪（P）由 plantest 的面板那一節驗。
import { passedIds, pickNext, pickHolds, flightSoon } from '../js/nextstop.js';
import { placeStop } from '../js/dayorder.js';

let pass = 0;
const yes = (cond, msg) => { if (cond) { pass++; console.log('✓ ' + msg); } else { console.log('✗ ' + msg); process.exitCode = 1; } };
const HM = (s) => { const [a, b] = s.split(':').map(Number); return a * 60 + b; };

// 造一站：name、第幾天、幾點到、停留；任務預設一個、沒做
const spot = (id, day, start = null, stay = null) => ({ id, day, ...(start ? { startMin: HM(start) } : {}), ...(stay ? { stayMin: stay } : {}) });
// done：拍過照片的站（Map：id → 做完幾個任務）；total：每站幾個任務（預設 1；0＝沒有任務的站）
function world(spots, { done = {}, total = {}, photo = {}, leg = 20, guess = 60 } = {}) {
  return {
    spots,
    stats: (s) => ({ done: done[s.id] || 0, total: total[s.id] ?? 1 }),
    photoMin: (s) => (photo[s.id] ? HM(photo[s.id]) : null),
    legMinOf: () => leg, stayOf: () => guess,
  };
}
const nameOf = (r) => (r === null ? 'null' : r.stay ? 'stay:' + r.stay.id : r.spot.id);
const next = (w, todayDay, now, more = {}) => nameOf(pickNext({ ...w, todayDay, nowMin: HM(now), ...more }));
const hotel = { id: 'H' };

// ---- N1 以今天為準：前幾天沒拍照不會被帶回去 ----
const three = [spot('a1', 1), spot('a2', 1), spot('b1', 2), spot('b2', 2), spot('c1', 3), spot('c2', 3)];
yes(next(world(three), 3, '08:00') === 'c1', `N1 第 3 天早上、前兩天一張都沒拍 → 今天第一站（實得 ${next(world(three), 3, '08:00')}）`);
yes(next(world(three), null, '08:00') === 'a1' && next(world(three), 0, '08:00') === 'a1' && next(world(three), -1, '08:00') === 'a1',
  'N1 沒設日期／還沒出發／已結束 → 照舊是整趟第一個沒拍完的');

// ---- N2 沒有任務的站也輪得到 ----
const none = { a1: 0, a2: 0, b1: 0, b2: 0, c1: 0, c2: 0 };
yes(next(world(three, { total: none }), 2, '08:00') === 'b1', `N2 整趟都沒有任務、第 2 天 → 今天第一站（實得 ${next(world(three, { total: none }), 2, '08:00')}）`);
yes(next(world(three, { total: { ...none, a1: 1 }, done: { a1: 1 } }), 2, '08:00') === 'b1',
  'N2 有任務的只有第 1 天那一站、已經拍完 → 今天的第一站，不是「全部完成」（null）');

// ---- N3 拍過照片＝到了，指到後面那一站 ----
const day = [spot('p', 1), spot('q', 1), spot('r', 1)];
yes(next(world(day, { done: { p: 1 }, total: { p: 3 } }), 1, '10:00') === 'q', 'N3 第一站拍了一張（三個任務還剩兩個）→ 第二站');
yes(next(world(day, { done: { q: 1 } }), 1, '10:00') === 'r', 'N3 跳過第一站、先在第二站拍了 → 第三站（第一站算走過了）');

// ---- N4 時間過了＝離開了 ----
const timed = [spot('t1', 1, '09:00', 120), spot('t2', 1), spot('t3', 1, '14:00', 60)];
yes(next(world(timed), 1, '08:30') === 't1', 'N4 還沒到第一站的時間 → 第一站');
yes(next(world(timed), 1, '10:59') === 't1' && next(world(timed), 1, '11:00') === 't2', 'N4 第一站 09:00 停 2 小時：10:59 還是第一站、11:00 換第二站');
// 第二站沒填時間：11:00 離開＋車程 20 分＝11:20 到，停留推 60 分 → 12:20 離開
yes(next(world(timed), 1, '12:19') === 't2' && next(world(timed), 1, '12:20') === 't3', 'N4 第二站沒填時間：用車程與推算的停留接著推（12:19 第二站、12:20 第三站）');
yes(next(world(timed, { leg: null }), 1, '13:59') === 't2' && next(world(timed, { leg: null }), 1, '14:00') === 't3',
  'N4 沒有車程就推不出第二站幾點離開 → 等到第三站的時間（14:00）到了才往後');

// ---- N5 自己填的時間還沒到的站，不算走過 ----
const swap = [spot('s1', 1, '15:00', 60), spot('s2', 1, '10:00', 60), spot('s3', 1, '18:00', 60)];
yes(next(world(swap, { done: { s2: 1 } }), 1, '11:30') === 's1', 'N5 第一站填 15:00、第二站 10:00 已經拍了，現在 11:30 → 第一站還沒去（不當成走過了）');

// ---- N6 走得比原定晚：後面的站跟著順延 ----
const late = [spot('l1', 1, '09:00', 120), spot('l2', 1, '11:30', 60), spot('l3', 1, '14:00', 60)];
yes(next(world(late, { done: { l1: 1 }, photo: { l1: '12:30' } }), 1, '12:40') === 'l2',
  'N6 第一站拖到 12:30 才拍、第二站原定 11:30～12:30，現在 12:40 → 第二站（還沒去），不是第三站');
yes(next(world(late, { done: { l1: 1 }, photo: { l1: '09:30' } }), 1, '12:40') === 'l3',
  'N6 對照：第一站 09:30 就拍了（沒有晚）、12:40 → 第二站照時間算走過了，第三站');

// ---- N7 今天走完了：飯店 → 後面的日子 → 全部完成 ----
const allB = { b1: 1, b2: 1 };
yes(next(world(three, { done: allB }), 2, '20:00', { tonight: hotel }) === 'stay:H', 'N7 今天兩站都拍了、今晚有住宿 → 飯店');
yes(next(world(three, { done: allB }), 2, '20:00') === 'c1', 'N7 今天拍完、今晚沒有住宿 → 明天第一站');
yes(next(world(three, { done: { a1: 1, a2: 1, b1: 1, b2: 1, c1: 1, c2: 1 } }), 3, '20:00', { tonight: hotel }) === 'null', 'N7 整趟都拍完 → null（主頁換成「任務全部完成了」）');
yes(next(world(three, { done: { a2: 1, c1: 1, c2: 1 } }), 3, '20:00') === 'null' && next(world(three, { done: { a2: 1, c1: 1, c2: 1 } }), 3, '20:00', { tonight: hotel }) === 'stay:H',
  'N7 最後一天走完、前幾天有沒拍完的：不回頭帶去第 1 天（沒有住宿 → null；有 → 飯店）');
// 今天那天沒有排站
const gap = [spot('g1', 1), spot('g3', 3)];
yes(next(world(gap), 2, '10:00') === 'g3' && next(world(gap), 2, '10:00', { tonight: hotel }) === 'stay:H', 'N7 今天沒有排站 → 下一個有站的日子；今晚有住宿就先是飯店');

// ---- N8 自己挑的最優先 ----
yes(next(world(three), 3, '08:00', { manual: three[1] }) === 'a2', 'N8 自己挑了第 1 天的站 → 照他挑的');
yes(next(world(three), 3, '08:00', { manual: three[1], pickedStay: hotel }) === 'stay:H', 'N8 挑了飯店 → 飯店（比挑的站優先，跟以前一樣）');

// ---- N9 走過的站的清單（換一站、行程分頁要用）----
yes([...passedIds(timed, { nowMin: HM('12:30'), seen: () => false, legMinOf: () => 20, stayOf: () => 60 })].sort().join() === 't1,t2',
  'N9 12:30：第一、二站走過了，第三站還沒');
yes(passedIds([], { nowMin: 0, seen: () => false }).size === 0, 'N9 沒有站 → 空的，不丟錯');

// ---- H1～H4 自己挑的還算不算數 ----
const at = (h, m = 0, d = 10) => new Date(2030, 4, d, h, m);
const hold = (o) => pickHolds({ at: at(10).getTime(), now: at(12), during: true, ...o });
yes(hold({}) === true, 'H1 今天早上挑的、中午看 → 還算');
yes(hold({ now: at(8, 0, 11) }) === false, 'H1 昨天挑的 → 不算（旅程進行中）');
yes(hold({ now: at(8, 0, 11), during: false }) === true, 'H1 不在旅程中（沒設日期、還沒出發、結束後）→ 照舊一直算');
yes(hold({ forNext: true, lastPhoto: at(11).getTime() }) === false && hold({ lastPhoto: at(11).getTime() }) === true,
  'H2 挑了之後在那一站拍了照片：主頁的下一站放手；任務頁照樣停在那一站');
yes(hold({ forNext: true, lastPhoto: at(9).getTime() }) === true, 'H2 照片是挑之前拍的（想再回去）→ 還算');
yes(hold({ forNext: true, leaveMin: HM('11:30') }) === false, 'H3 10:00 挑、那一站 11:30 離開、現在 12:00 → 放手');
yes(hold({ forNext: true, leaveMin: HM('09:30') }) === true, 'H3 挑的時候離開時間就已經過了（他知道自己晚了）→ 尊重他挑的');
yes(hold({ forNext: true, leaveMin: HM('12:30') }) === true && hold({ leaveMin: HM('11:30') }) === true, 'H3 還沒到離開時間 → 還算；任務頁不看離開時間');

// ---- F 旅程中主頁要不要提航班 ----
const FD = { iso: '2030-05-10', tomorrow: '2030-05-11' };
const fly = (no, depDate, depTime = null, arrDate = null, arrTime = null) => ({ flightNo: no, depDate, depTime, arrDate, arrTime });
const soon = (list, now) => { const r = flightSoon(list, { ...FD, nowMin: HM(now) }); return r ? `${r.day} ${r.f.flightNo}` : 'null'; };
const goHome = fly('A1', FD.iso, '14:00', FD.iso, '17:30');
yes(soon([goHome], '08:00') === '今天 A1' && soon([goHome], '17:29') === '今天 A1' && soon([goHome], '17:30') === 'null', 'F1 今天的航班放到抵達時間為止（17:29 還在、17:30 收掉）');
yes(soon([fly('A2', FD.iso, '14:00')], '13:59') === '今天 A2' && soon([fly('A2', FD.iso, '14:00')], '14:00') === 'null' && soon([fly('A3', FD.iso)], '23:00') === '今天 A3',
  'F2 沒填抵達就看起飛時間；兩個都沒填，那一天一直放著');
yes(soon([fly('A4', FD.iso, '23:30', FD.tomorrow, '05:00')], '23:50') === '今天 A4', 'F3 隔天才抵達的，今天不收掉');
yes(soon([goHome, fly('A5', FD.iso, '19:00', FD.iso, '21:00')], '18:00') === '今天 A5', 'F4 一天兩段：第一段飛完了換第二段');
yes(soon([fly('B1', FD.tomorrow, '09:00')], '20:00') === '明天 B1' && soon([goHome, fly('B1', FD.tomorrow, '09:00')], '20:00') === '明天 B1'
  && soon([fly('B2', '2030-05-12', '09:00'), fly('B0', '2030-05-09', '09:00')], '20:00') === 'null', 'F5 明天的也提；後天的、昨天的不提');

// ---- P 改了「哪一天／幾點到」之後排在哪（js/dayorder.js）----
// 第 1 天 甲 09:00、乙（沒填）、丙 13:00；第 2 天 丁 10:00、戊 15:00
const plan = [['甲', 1, 0, '09:00'], ['乙', 1, 1], ['丙', 1, 2, '13:00'], ['丁', 2, 0, '10:00'], ['戊', 2, 1, '15:00']]
  .map(([id, d, order, t]) => ({ id, day: d, order, startMin: t ? HM(t) : null }));
const put = (id, d, t) => { const r = placeStop(plan, id, d, t ? HM(t) : null, (s) => s.startMin); return JSON.stringify([r.patches, r.near ? r.near.id : null, r.side]); };
const is = (got, patches, near, side, msg) => yes(got === JSON.stringify([patches, near, side]), `${msg}（實得 ${got}）`);
is(put('乙', 2, null), [['乙', { day: 2, order: 2 }]], '戊', 'after', 'P1 沒填時間、搬到第 2 天 → 排最後；第 1 天的站不動');
is(put('乙', 2, '11:40'), [['乙', { day: 2, order: 1 }], ['戊', { order: 2 }]], '戊', 'before', 'P2 填了 11:40、搬到第 2 天 → 排在 15:00 那一站前面，只多改那一站');
is(put('乙', 1, '10:00'), [], null, '', 'P3 同一天、時間夾在前後兩站中間 → 順序不動');
is(put('丙', 1, '08:20'), [['丙', { order: 0 }], ['甲', { order: 1 }], ['乙', { order: 2 }]], '甲', 'before', 'P4 改成比前面的站早 → 往前移到那一站前面（沒填時間的不影響）');
is(put('甲', 1, '14:00'), [['乙', { order: 0 }], ['丙', { order: 1 }], ['甲', { order: 2 }]], '丙', 'after', 'P5 改成比後面的站晚 → 往後移到那一站後面');
is(put('甲', 1, null), [], null, '', 'P6 清掉時間 → 順序不動');
is(put('沒有這一站', 1, '08:00'), [], null, '', 'P7 那一站剛被刪掉 → 什麼都不改，不丟錯');

console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
