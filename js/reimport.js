// 重新匯入行程表（v1.147.0；2026-12-22 Yolin 選的做法）——新的行程表對上這趟現有的景點。
//
//   名字一樣的＝同一站：照片、任務、標籤、怎麼去、Google 地點都掛在那一站的紀錄上，所以只改第幾天、先後、時間，其他一個字都不動；
//   行程表有、現在沒有＝新加（跟用行程表建旅程同一套產生）；現在有、行程表沒有＝移除（確認清單上可以改成留著）。
//
// 移除只立「景點＋它的任務」的墓碑，照片的紀錄一筆都不碰（不叫 deleteSubmission）：照片留在「照片」分頁，復原就接回原本的景點。
// 全部一次寫完（store.writeAll）。確認清單（views/import.js）與寫入用同一份 replan()，看到的就是寫進去的。

import * as store from './store.js';
import { cleanName, normalize } from './itinerary.js';
import { spotTimes } from './spottime.js';
import { toISO, parseISO } from './daterange.js';
import { generateForTrip, placeLookupSync } from './quests/generate.js';

// ---------- 名字對名字 ----------
export const nameKey = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/臺/g, '台').replace(/[^\p{L}\p{N}]+/gu, '');
const wash = (s) => cleanName(normalize(s));
const groupBy = (list, fn) => {
  const m = new Map();
  for (const x of list) { const k = fn(x); if (m.has(k)) m.get(k).push(x); else m.set(k, [x]); }
  return m;
};

// 一對一配，回傳 Map(列 → 景點)。先配名字一樣的；再來是兩邊都洗掉雜訊之後一樣的（Google 店名後面那串廣告詞，匯出再匯入會被切掉）；
// 最後是「照這個名字新加，景點庫會換成的名字」跟現有那一站一樣的（行程表寫「雷門淺草寺」，現有的叫「淺草寺」）。
// 只看現在的名字，不看建立時留下的 nameLocal／matchInput／placeId：改過名的站可能已經是別的地方（鼎泰豐改成欣葉），
// 那時候寧可不配——確認清單上會同時出現在「新加」與「要移除」，人一看就知道。
export function matchSpots(rows, spots, { placeName = () => '', hasPhoto = () => false } = {}) {
  const pair = new Map(), used = new Set();
  const zip = (rs, ss) => {
    let pick = ss;
    if (ss.length > rs.length) {                      // 現有的比較多：先留有照片的；配的時候照樣照先後
      const first = new Set([...ss.filter(hasPhoto), ...ss.filter((s) => !hasPhoto(s))].slice(0, rs.length));
      pick = ss.filter((s) => first.has(s));
    }
    rs.forEach((r, i) => { if (pick[i]) { pair.set(r, pick[i]); used.add(pick[i].id); } });
  };
  const same = [
    [(r) => nameKey(r.name), (s) => nameKey(s.name)],
    [(r) => nameKey(wash(r.name)), (s) => nameKey(wash(s.name))],
    [(r) => nameKey(placeName(r.name)), (s) => nameKey(s.name)],
  ];
  for (const [ofRow, ofSpot] of same) {
    const now = groupBy(spots.filter((s) => !used.has(s.id)), ofSpot);
    for (const [k, rs] of groupBy(rows.filter((r) => !pair.has(r)), ofRow)) {
      const ss = now.get(k);
      if (!k || !ss) continue;
      const byDay = groupBy(ss, (s) => s.day || 1);
      for (const [d, x] of groupBy(rs, (r) => r.day)) if (byDay.has(d)) zip(x, byDay.get(d));       // 同名好幾站：同一天的先配
      zip(rs.filter((r) => !pair.has(r)), ss.filter((s) => !used.has(s.id)));                        // 剩下的照先後配
    }
  }
  return pair;
}

// ---------- 一列最後會是什麼樣子 ----------
// 行程表沒寫的時間、停留，沿用那一站原本的；「晚上」這種猜的時間也不蓋掉原本填好的。
// timeSet／staySet＝使用者在確認清單上親手改過（清空就是真的不要）。
export function rowTimes(r, spot) {
  const old = spotTimes(spot);
  const own = r.timeSet || (r.startMin != null && !(r.timeApprox && old.startMin != null));
  return {
    startMin: (own ? r.startMin : old.startMin) ?? null,
    stayMin: (r.staySet || r.stayMin ? r.stayMin : old.stayMin) || null,
  };
}
// 行程表沒寫第幾天（dayGuess）：留著的站留在原本那一天，新的才放第 1 天
export const rowDay = (r, spot) => (r.dayGuess && spot ? spot.day || 1 : r.day);

// 一天裡的先後：照行程表寫的；有寫時間的照時間，沒寫的跟著它前面那一站（一開頭就沒寫的留在最前面）。
// 半夜的（05:00 以前、前面已經有中午以後的）算在最後，不會跑到早上前面。沿用的舊時間不參與排序。
export function dayOrder(rows) {
  let at = -1, late = false;
  const k = new Map();
  for (const r of rows) {
    if (r.startMin != null) { at = late && r.startMin < 300 ? r.startMin + 1440 : r.startMin; late = late || r.startMin >= 720; }
    k.set(r, at);
  }
  return [...rows].sort((a, b) => k.get(a) - k.get(b));
}

export const photosOf = (spotId) => store.questsOf(spotId).reduce((n, q) => n + store.submissionsOf(q.id).length, 0);

const PLACE = new Map();                               // 名字 → 景點庫會換成的名字（要跟整個景點庫比一輪，確認清單每動一下就會問一次）
function placeNameOf(name, region) {
  const look = placeLookupSync();
  if (!look) return '';
  const k = region + '|' + name;
  if (!PLACE.has(k)) { const p = look.matchPlace(name, region); PLACE.set(k, p ? p.name : ''); }
  return PLACE.get(k);
}

// 這趟景點現在的樣子（只看會影響比對與排列的）：按「就這樣換」時跟畫面上那一份不同＝旅伴剛改過，要重新比對
export const spotsSig = (tripId) => store.spotsOf(tripId).map((s) => [s.id, s.name, ...slotOf(s)].join(',')).join('|');

// 留在原本那一天的舊站（確認清單上改成留著的）放回當天：有時間的照時間，沒有的跟著原本的前一站（前一站不在了就看後一站）
function tuck(list, s, oldDay) {
  const at = spotTimes(s).startMin;
  const pos = (x) => (x ? list.findIndex((e) => e.spot === x) : -1);
  const k = oldDay.indexOf(s);
  const later = at == null ? -1 : list.findIndex((e) => e.at != null && e.at > at);
  const prev = pos(oldDay.slice(0, k).reverse().find((x) => pos(x) >= 0)), next = pos(oldDay.slice(k + 1).find((x) => pos(x) >= 0));
  const i = at != null ? later : prev >= 0 ? prev + 1 : next;
  list.splice(i < 0 ? list.length : i, 0, { row: null, spot: s, at });
}

// 照現在的資料算一次「換完會是什麼樣子」。rows＝確認清單上的每一列（含沒勾的），stays(景點)＝新行程沒有、但要留著的。
//   pair 列→現有景點；off 沒勾的列→它本來是哪一站（那一站算在 extra）；add 新加的列；extra 新行程沒有的（left 留著、drop 移除）；
//   days 第幾天→畫面上的順序；seq 第幾天→寫進去的順序；patches 要改的欄位；end 回程日要延長到哪天（不用就空字串）；changed 有沒有東西要改
export function replan(tripId, rows, stays = () => false) {
  const trip = store.get(tripId), spots = store.spotsOf(tripId);
  const on = rows.filter((r) => r.include && r.name.trim());
  const opts = { placeName: (n) => placeNameOf(n, trip.region || ''), hasPhoto: (s) => photosOf(s.id) > 0 };
  const pair = matchSpots([...on].sort((a, b) => a.day - b.day), spots, opts);
  const got = new Set(pair.values());
  const extra = spots.filter((s) => !got.has(s));
  const left = extra.filter((s) => stays(s)), drop = extra.filter((s) => !stays(s));
  const add = on.filter((r) => !pair.has(r)), fresh = new Set(add);
  const off = matchSpots(rows.filter((r) => !r.include), extra, opts);

  const days = groupBy(rows, (r) => rowDay(r, pair.get(r) || off.get(r)));
  const seq = new Map();
  for (const [d, list] of days) {
    days.set(d, dayOrder(list));                       // 沒勾的也一起排，看到的先後才跟寫進去的一樣
    seq.set(d, days.get(d).filter((r) => pair.has(r) || fresh.has(r))
      .map((r) => ({ row: r, spot: pair.get(r) || null, at: rowTimes(r, pair.get(r)).startMin })));
  }
  for (const s of left) {
    const list = seq.get(s.day || 1);
    if (list && list.length) tuck(list, s, spots.filter((x) => (x.day || 1) === (s.day || 1)));     // 行程表沒寫到的那幾天整天不動
  }

  const patches = [];
  for (const [d, list] of seq) {
    const now = spots.filter((s) => (s.day || 1) === d && list.some((e) => e.spot === s));
    const moved = list.length !== now.length || list.some((e, i) => e.spot !== now[i]);             // 當天的成員、先後都一樣就不重新編號
    list.forEach((e, i) => {
      if (!e.spot) return;
      const ch = {};
      if ((e.spot.day || 1) !== d) ch.day = d;
      if (moved && e.spot.order !== i) ch.order = i;
      const t = e.row && rowTimes(e.row, e.spot), o = spotTimes(e.spot);
      if (t && (t.startMin !== o.startMin || t.stayMin !== o.stayMin)) Object.assign(ch, t, { startTime: '', endTime: '' });   // 舊的字串欄位一起清，不然會讀到過期的
      if (Object.keys(ch).length) patches.push([e.spot.id, ch]);
    });
  }

  let end = '';
  const last = Math.max(0, ...[...seq].filter(([, list]) => list.length).map(([d]) => d));
  if (trip.startDate && last) {
    const at = parseISO(trip.startDate);
    at.setDate(at.getDate() + last - 1);               // 不用毫秒加：換夏令時間那週會少一天
    if (toISO(at) > (trip.endDate || trip.startDate)) end = toISO(at);
  }
  return { pair, off, add, extra, left, drop, days, seq, patches, end, changed: !!(patches.length || add.length || drop.length || end) };
}

// ---------- 換 ----------
// 沒有東西要改回傳 null，不然回傳 { keep, add, drop, photos }（photos＝移除的站上原本有幾張照片）
export async function applyReimport(tripId, rows, stays) {
  const trip = store.get(tripId), sig = spotsSig(tripId), p = replan(tripId, rows, stays);
  if (!p.changed) return null;
  const made = p.add.length ? await generateForTrip({
    tripId, region: trip.region || '',
    items: p.add.map((r) => ({ name: r.name.trim(), day: r.day, ...rowTimes(r, null), row: r })),
  }) : { spots: [], quests: [], items: [] };
  if (spotsSig(tripId) !== sig) return applyReimport(tripId, rows, stays);      // 產生新站的那一下，旅伴的更新剛好進來：照最新的重算
  const born = new Map(made.items.map((it, i) => [it.row, made.spots[i]]));
  for (const [d, list] of p.seq) list.forEach((e, i) => { if (!e.spot) Object.assign(born.get(e.row), { day: d, order: i }); });

  const out = p.drop.map((s) => s.id);
  const gone = [...out, ...out.flatMap((id) => store.questsOf(id).map((q) => q.id))];
  const kept = store.spotsOf(tripId).map((s) => s.id).filter((id) => !out.includes(id));
  const n = { keep: kept.length, add: p.add.length, drop: out.length, photos: out.reduce((x, id) => x + photosOf(id), 0) };
  const slots = (ids) => ids.map((id) => [id, slotOf(store.getRaw(id))]);
  const was = slots(kept);
  await store.writeAll([...made.spots, ...made.quests], [
    ...p.patches,
    ...gone.map((id) => [id, { deleted: true }]),
    ...(p.end ? [[tripId, { endDate: p.end }]] : []),
  ]);
  const added = made.spots.map((s) => s.id);
  remember(tripId, { at: Date.now(), n, was, now: slots([...kept, ...added]), added, gone, end: p.end ? [trip.endDate || '', p.end] : null });
  return n;
}

// ---------- 復原 ----------
// 記的是「換之前每一站在第幾天、第幾個、幾點」與移除、新加了哪些（只有編號與數字，沒有名字）。留一天、只在這支手機；
// 也寫進 localStorage：手機把 App 收掉再打開，還是能復原。
const SLOT = ['day', 'order', 'startMin', 'stayMin', 'startTime', 'endTime'];
function slotOf(s) { return SLOT.map((k) => s[k] ?? null); }
const UNDO = new Map(), UNDO_MS = 86400000;
const undoKey = (tripId) => 'tripquest.reimport.' + tripId;
function remember(tripId, u) {
  UNDO.set(tripId, u);
  try { localStorage.setItem(undoKey(tripId), JSON.stringify(u)); } catch { /* 存不進去：這次打開期間照樣能復原 */ }
}
export function undoOf(tripId) {
  let u = UNDO.get(tripId);
  if (!u) { try { u = JSON.parse(localStorage.getItem(undoKey(tripId)) || 'null'); } catch { u = null; } }
  if (u && Date.now() - u.at < UNDO_MS) return u;
  if (u) forgetUndo(tripId);
  return null;
}
export function forgetUndo(tripId) {
  UNDO.delete(tripId);
  try { localStorage.removeItem(undoKey(tripId)); } catch { /* noop */ }
}

// 換完之後又動過什麼：復原會蓋掉，要先講。moved＝幾站改過第幾天、順序、時間或被刪了；photos＝新加的站拍了幾張
export function undoDrift(u) {
  const moved = u.now.filter(([id, now]) => { const s = store.get(id); return !s || slotOf(s).some((v, i) => v !== now[i]); }).length;
  return { moved, photos: u.added.reduce((n, id) => n + photosOf(id), 0) };
}

// 回到換之前：留著的站放回原本的位置與時間，移除的站與任務接回來，新加的站連同任務（含之後 AI 出的、自己加的）收掉。照片一樣不碰
export async function undoReimport(tripId) {
  const u = undoOf(tripId), trip = store.get(tripId);
  if (!u || !trip) return false;
  const patches = [];
  for (const [id, was] of u.was) {
    const s = store.getRaw(id);
    if (!s) continue;
    const now = slotOf(s), ch = {};
    SLOT.forEach((k, i) => { if (now[i] !== was[i]) ch[k] = was[i]; });
    if (Object.keys(ch).length) patches.push([id, ch]);
  }
  for (const id of u.gone) if (store.getRaw(id)) patches.push([id, { deleted: false }]);
  for (const id of u.added) for (const r of [store.get(id), ...store.questsOf(id)]) if (r) patches.push([r.id, { deleted: true }]);
  if (u.end && trip.endDate === u.end[1]) patches.push([tripId, { endDate: u.end[0] }]);      // 換完又改過日期的，不動
  await store.writeAll([], patches);
  forgetUndo(tripId);
  return true;
}
