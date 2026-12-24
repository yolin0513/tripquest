// 改了「哪一天／幾點到」之後，這一站該排在哪裡、要改哪幾筆（純函式，不碰資料與畫面；2026-12-24）。
// 寫入由呼叫端用 store.writeAll 一次寫完。
//
// spots：這一趟的站，照 store.spotsOf 的順序。startMin：這一站新的「幾點到」（沒填是 null）。timeOf(s)：別站的「幾點到」（沒填是 null）。
// 只看使用者自己填的時間，不用推算的：
//   搬到別天 → 有填時間就插在那天第一個「時間比它晚」的站前面；沒填、或那天沒有更晚的 → 放最後。
//   同一天 → 跟前後站的時間沒有打架就不動；比前面的站早 → 往前移到那一站前面；比後面的站晚 → 往後移到那一站後面。
// 只重編那一天的號碼，沒變的不寫（整組重寫會把旅伴剛改的蓋掉）；搬走的那一天留著空號，照號碼排的順序不變。
// 回 { patches: [[id, 要改的欄位]], near, side }：near＝新位置旁邊的那一站，side＝排在它的 'before' 或 'after'（畫面寫「會排在『X』前面」）；
// 位置沒變、或那天沒有別的站 → near 是 null。
export function placeStop(spots, id, day, startMin, timeOf) {
  const none = { patches: [], near: null, side: '' };
  const me = spots.find((s) => s.id === id);
  if (!me) return none;
  const inDay = spots.filter((s) => (s.day || 1) === day);
  const rest = inDay.filter((s) => s.id !== id);
  const gap = (s) => { const v = timeOf(s); return startMin == null || !Number.isFinite(v) ? 0 : v - startMin; };   // 正的＝比這一站晚
  const same = (me.day || 1) === day;
  const now = same ? inDay.indexOf(me) : 0;
  const late = rest.findIndex((s) => gap(s) > 0);
  let at = late, side = 'before';
  if (same && !(late >= 0 && late < now)) {                          // 前面沒有比它晚的：再看後面有沒有比它早的
    const early = rest.reduce((k, s, i) => (gap(s) < 0 ? i : k), -1);
    if (early < now) return none;
    at = early + 1; side = 'after';
  }
  if (at < 0) { at = rest.length; side = 'after'; }
  const patches = [];
  [...rest.slice(0, at), me, ...rest.slice(at)].forEach((s, k) => {
    if (s === me && !same) patches.push([s.id, { day, order: k }]);
    else if (s.order !== k) patches.push([s.id, { order: k }]);
  });
  return { patches, near: (side === 'before' ? rest[at] : rest[at - 1]) || null, side };
}
