// 沿路的線從哪裡來、存在哪裡、什麼時候不再問（npm run legshapetest；v1.148.0）。
// 涵蓋的程式：js/legshape.js js/route.js js/gcoords.js js/polyline.js js/legs.js
// 純 node、幾秒、不開瀏覽器、不上網：儲存、路線服務、鐵路、Google、時鐘全部用參數注入；座標、地點代號都是合成的（座標借真的城市位置，才分得出日本內外）。
// 畫面上真的畫出來、真的只問一次：gmaptest GM18～GM21（Google 地圖）、routearttest（免費地圖）。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（SH…）給突變的 expect 當錨點。
import { createShapes, farKindOf, joinLine, kindOf, TTL } from '../js/legshape.js';
import { createGcoords, GCOORD_KEY } from '../js/gcoords.js';
import { LEG_MODES } from '../js/legs.js';
import { decodeLine, encodeLine } from '../js/polyline.js';
import { roadLine } from '../js/route.js';

let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = (v) => JSON.stringify(v);
const DAY = 86400000, MIN = 60000;
const P = (lat, lng) => ({ lat, lng });
const north = (p, m) => P(p.lat + m / 111195, p.lng);                                  // 正北 m 公尺
const leg = (a, b, o = {}) => ({ key: o.key || 'k', a, b, sa: o.sa || {}, sb: o.sb || {}, d: o.d || 1, mode: o.mode || null, gap: !!o.gap, stay: !!o.stay });
const TOKYO = P(35.68, 139.76), TAIPEI = P(25.03, 121.56);

// ---------- 哪一段照哪一種路 ----------
{
  const at = (m, o, far) => kindOf(leg(TOKYO, north(TOKYO, m), o), far);
  const got = LEG_MODES.map((mode) => `${mode}=${at(5000, { mode })}`).join(' ');
  yes(got === 'walk=walk train=rail bus=drive car=drive boat=null plane=null other=null', 'SH01 每一種交通方式照哪一種路：走路、搭車與公車照車道、鐵路照鐵軌；船、飛機、其他直連', got);
  yes(at(1400) === 'walk' && at(1600) === null, 'SH02 沒選怎麼去：1.5 公里內當走路，再遠不猜', J([at(1400), at(1600)]));
  yes(at(1600, { stay: true }, 'rail') === 'rail' && at(1600, { stay: true }, null) === null && at(1400, { stay: true }, 'rail') === 'walk' && at(1600, {}, 'rail') === null,
    'SH03 住宿出發、回住宿那兩段遠的時候照其他段最常選的；兩個景點之間沒選的不套用', J([at(1600, { stay: true }, 'rail'), at(1600, { stay: true }, null), at(1400, { stay: true }, 'rail'), at(1600, {}, 'rail')]));
  yes(at(900, { gap: true }) === null && at(5000, { gap: true, mode: 'car' }) === null && at(900) === 'walk', 'SH04 中間夾著沒有位置的站：不沿路（不知道中間怎麼走）');
  yes(at(19e3, { mode: 'walk' }) === 'walk' && at(21e3, { mode: 'walk' }) === null && at(590e3, { mode: 'car' }) === 'drive' && at(610e3, { mode: 'car' }) === null && at(1500e3, { mode: 'train' }) === 'rail',
    'SH05 遠得不合理的不查：走路 20 公里、開車 600 公里；鐵路不限');
}
{
  const S = (id, day, legFrom, legMode) => ({ id, day, legFrom, legMode });
  // 第 1 天 車、公車、鐵路 → 車道；第 2 天 鐵路；第 3 天 只有走路 → 看整趟；第 4 天 車、鐵路平手 → 看整趟
  const trip = [S('a1', 1), S('a2', 1, 'a1', 'car'), S('a3', 1, 'a2', 'bus'), S('a4', 1, 'a3', 'train'), S('b1', 2), S('b2', 2, 'b1', 'train'), S('c1', 3), S('c2', 3, 'c1', 'walk'), S('d1', 4), S('d2', 4, 'd1', 'car'), S('d3', 4, 'd2', 'train')];
  const f = farKindOf(trip), g = farKindOf([...trip, S('e1', 5), S('e2', 5, 'e1', 'car')]);
  yes(f(1) === 'drive' && f(2) === 'rail' && f(3) === null && f(4) === null, 'SH06 那一天最常選的：車與公車算同一種；整趟也平手就不猜', J([1, 2, 3, 4].map(f)));
  yes(g(3) === 'drive' && g(4) === 'drive' && g(2) === 'rail' && g(9) === 'drive', 'SH06 那一天沒有（或平手）就照整趟最常選的', J([2, 3, 4, 9].map(g)));
  const old = farKindOf([S('a1', 1), S('a2', 1, '以前的前一站', 'train')]);
  yes(old(1) === null && farKindOf([S('a1', 1), S('a2', 1, 'a1', 'train')])(1) === 'rail', 'SH06 重排過、已經不算數的選擇不算進去');
}

// ---------- 接到圖釘上 ----------
{
  const A = TOKYO, B = north(A, 5560), up = (m, side = 0) => [A.lat + m / 111195, A.lng + side];
  const one = joinLine(leg(A, B), [[0, encodeLine([up(20), up(2500, 0.01), up(5540)])]]);
  yes(one && one.length === 1 && !one[0].walk && J(one[0].g[0]) === J([A.lat, A.lng]) && J(one[0].g[one[0].g.length - 1]) === J([B.lat, B.lng]) && one[0].g.length === 5, 'SH07 路的頭尾就在圖釘旁邊：直接接到圖釘上，一條線', J(one));
  const off = joinLine(leg(A, B), [[0, encodeLine([up(200), up(2500, 0.01), up(5300)])]]);
  yes(off && J(off.map((s) => s.walk)) === J([true, false, true]) && J(off[0].g[0]) === J([A.lat, A.lng]) && J(off[2].g[1]) === J([B.lat, B.lng]) && J(off[0].g[1]) === J(off[1].g[0]) && J(off[1].g[off[1].g.length - 1]) === J(off[2].g[0]),
    'SH08 路離圖釘 200 公尺：頭尾各補一小段點線', J(off && off.map((s) => [s.walk, s.g.length])));
  const feet = joinLine(leg(A, B), [[1, encodeLine([up(200), up(2500, 0.01), up(5300)])]]);
  yes(feet && feet.length === 1 && feet[0].walk, 'SH08 本來就是走路的線：接上去還是同一條');
  yes(joinLine(leg(A, B), [[0, encodeLine([up(1900), up(5540)])]]) === null && joinLine(leg(A, B), [[0, encodeLine([up(20), up(3500)])]]) === null && joinLine(leg(A, B), [[0, encodeLine([up(1500), up(5540)])]]) !== null,
    'SH09 路的一頭離圖釘太遠（跟這兩站對不起來）：當沒有');
  const C = north(A, 40000);
  yes(joinLine(leg(A, C), [[0, encodeLine([up(5500), up(39990)])]]) !== null && joinLine(leg(A, C), [[0, encodeLine([up(6500), up(39990)])]]) === null, 'SH09 兩站越遠容許越多，最多 6 公里');
  // 只有一點的那個樣本，兩站要離得近：遠的話那一點離另一站太遠，是上面那條規則擋的，不是「只有一點」
  yes(joinLine(leg(A, B), []) === null && joinLine(leg(A, north(A, 900)), [[0, encodeLine([up(450)])]]) === null, 'SH09 空的、只有一點的：當沒有');
}

// ---------- 取得與存放 ----------
const T0 = Date.UTC(2024, 0, 10, 3);                                                    // 03:00（UTC），離換日 21 小時
const at5 = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
const straight = (a, b) => encodeLine([[a.lat, a.lng], [(a.lat + b.lat) / 2, (a.lng + b.lng) / 2 + 0.002], [b.lat, b.lng]]);
// 假的手機儲存、路線服務、鐵路、Google；每一個被叫了什麼都記著。ans 給各自要回什麼（不給就回一條接得上的線）
const PIN = new Map();                                                                   // 合成的 place ID → 位置
function rig({ init = {}, ...ans } = {}) {
  const m = new Map(Object.entries(init)), c = { t: T0, road: [], rail: [], maps: [], m, ans };
  c.sh = createShapes({
    now: () => c.t, pause: () => Promise.resolve(),
    store: { metaAll: async (pfx) => [...m].filter(([k]) => k.startsWith(pfx)).map(([key, value]) => ({ key, value })), metaSet: async (k, v) => { m.set(k, v); }, metaDelete: async (k) => { m.delete(k); } },
    road: async (a, b, k) => { c.road.push(`${k} ${at5(a)}>${at5(b)}`); return c.ans.road ? c.ans.road(a, b, k) : straight(a, b); },
    rail: async (a, b) => { c.rail.push(`${at5(a)}>${at5(b)}`); return c.ans.rail ? c.ans.rail(a, b) : [[0, straight(a, b)]]; },
    // 走路的線標 1，跟 Worker 回的一樣（mapsworkertest M35）
    maps: async () => ({ shapes: async (tid, list) => { c.maps.push({ tid, list }); return c.ans.maps ? c.ans.maps(list) : { ok: true, results: list.map((x) => ({ ...x, segs: [[x.mode === 'walk' ? 1 : 0, straight(PIN.get(x.from), PIN.get(x.to))]] })) }; } }),
  });
  c.idle = async () => { for (let i = 0; i < 500 && (i < 5 || c.sh._jobs.size); i++) await new Promise((r) => setTimeout(r, 1)); };
  return c;
}
// Google 行程的一站：有 place ID、座標由呼叫端給
const pin = (n, p) => { const id = 'ChIJsynthetic' + String(n).padStart(4, '0'); PIN.set(id, p); return { googlePlaceId: id }; };
const gleg = (n, a, b, mode) => leg(a, b, { key: 'g' + n, mode, sa: pin(n * 2, a), sb: pin(n * 2 + 1, b) });
const N = (k) => north(TOKYO, 3000 * k);

{
  const c = rig(), t = c.sh.forTrip('T1', false), g = leg(N(0), N(1), { mode: 'car' }), key = `shape:o2:drive:${at5(N(0))}>${at5(N(1))}`;
  let ready = 0;
  const before = t.get(g);
  await t.load([g], () => { ready++; }); await c.idle();
  const segs = t.get(g), saved = c.m.get(key);
  yes(before === undefined && J(c.road) === J([`drive ${at5(N(0))}>${at5(N(1))}`]) && segs && segs.length === 1 && segs[0].g.length === 5 && ready === 1 && t.srcOf(g) === 'o',
    'SH10 免費地圖的行程：向路線服務要一次、拿到就通知重畫', J({ before, road: c.road, n: segs && segs[0].g.length, ready }));
  yes(saved && saved.t === T0 && saved.s.length === 1 && saved.s[0][0] === 0 && c.m.size === 1, 'SH10 存進手機（鍵是兩頭的座標與走法）', J([...c.m.keys()]));
  await t.load([g], () => { ready++; }); await c.idle();
  yes(c.road.length === 1 && ready === 2, 'SH10 手上有了就不再問');
  // 另一份（重開 App）：從手機裡讀回來
  const d = rig({ init: Object.fromEntries(c.m) }), u = d.sh.forTrip('T1', false);
  await d.sh.boot(); const back = u.get(g);
  await u.load([g], () => {}); await d.idle();
  yes(J(back) === J(segs) && d.road.length === 0, 'SH10 重開 App：讀手機裡存的，不再問');
}
{
  const c = rig(), t = c.sh.forTrip('T2', true), g = gleg(1, N(0), N(1), 'bus'), w = gleg(2, N(2), north(N(2), 900), null);
  await t.load([g, w], () => {}); await c.idle();
  const [f1, t1, f2, t2] = [g.sa, g.sb, w.sa, w.sb].map((s) => s.googlePlaceId);
  yes(c.road.length === 0 && c.rail.length === 0 && c.maps.length === 1 && c.maps[0].tid === 'T2' && J(c.maps[0].list) === J([{ from: f1, to: t1, mode: 'drive' }, { from: f2, to: t2, mode: 'walk' }]),
    'SH11 有開 Google 的行程：向 Google 要（只送地點代號與走法），一段都沒有送去免費的路線服務', J({ road: c.road, maps: c.maps }));
  yes(J([...c.m.keys()].sort()) === J([`shape:g2:drive:${f1}>${t1}`, `shape:g2:walk:${f2}>${t2}`].sort()) && ![...c.m.keys()].some((k) => k.includes(at5(N(0)))), 'SH11 存的鍵是地點代號，不含 Google 給的座標', J([...c.m.keys()]));
  yes(t.get(g)[0].walk === false && t.get(w)[0].walk === false && t.srcOf(g) === 'g', 'SH12 沒選怎麼去的近距離：沿走路的路，但畫實線、不說是走路');
  const feet = gleg(3, N(3), north(N(3), 900), 'walk');
  await t.load([feet], () => {}); await c.idle();
  yes(t.get(feet)[0].walk === true, 'SH12 對照：選了走路的照樣是點線');
}
{
  const c = rig(), t = c.sh.forTrip('T3', true), list = Array.from({ length: 23 }, (_, i) => gleg(100 + i, N(i), N(i + 1), 'car'));
  await t.load(list, () => {}); await c.idle();
  yes(J(c.maps.map((x) => x.list.length)) === J([10, 10, 3]) && list.every((g) => t.get(g)), 'SH13 一次最多要 10 段，多的分批', J(c.maps.map((x) => x.list.length)));
}
{
  const jp = gleg(200, N(0), N(5), 'train'), tw = gleg(201, TAIPEI, north(TAIPEI, 15000), 'train');
  const c = rig(), t = c.sh.forTrip('T4', true), f = c.sh.forTrip('T5', false);
  await t.load([jp, tw], () => {}); await c.idle();
  yes(J(c.rail) === J([`${at5(N(0))}>${at5(N(5))}`]) && c.maps.length === 1 && J(c.maps[0].list.map((x) => x.mode)) === J(['rail']) && c.maps[0].list[0].from === tw.sa.googlePlaceId && t.srcOf(jp) === 'r' && t.srcOf(tw) === 'g',
    'SH14 鐵路：日本用 App 自己的鐵路資料，日本以外才問 Google', J({ rail: c.rail, maps: c.maps }));
  await f.load([jp, tw], () => {}); await c.idle();
  yes(c.rail.length === 2 && f.srcOf(jp) === 'r' && f.get(jp) && f.get(tw) === null && c.road.length === 0, 'SH14 沒開 Google 的行程：日本的鐵路照樣有，日本以外沒有來源就直連');
}
{
  // 存著的：30 天到期；查過沒有路的 7 天；壞掉的丟掉
  const a = `shape:o2:drive:${at5(N(0))}>${at5(N(1))}`, b = `shape:o2:drive:${at5(N(1))}>${at5(N(2))}`, x = `shape:o2:drive:${at5(N(2))}>${at5(N(3))}`, e = `shape:o2:drive:${at5(N(3))}>${at5(N(4))}`, line = [[0, straight(N(0), N(1))]];
  const init = { [a]: { t: T0 - TTL + MIN, s: line }, [b]: { t: T0 - TTL - 1, s: line }, [x]: { t: T0 - 6 * DAY, s: [] }, [e]: { t: T0 - 8 * DAY, s: [] }, 'shape:o2:drive:壞掉的': { s: '不是陣列' }, 'shape:o2:drive:未來': { t: T0 + DAY, s: line }, 'theme': 'dark' };
  const c = rig({ init }), t = c.sh.forTrip('T6', false);
  await c.sh.boot();
  yes(TTL === 30 * DAY && J([...c.m.keys()].sort()) === J([a, x, 'theme'].sort()), 'SH15 開 App 時把過期的真的刪掉：線 30 天、查過沒有路的 7 天、壞掉的；別的設定不動', J([...c.m.keys()]));
  const L = (i) => leg(N(i), N(i + 1), { mode: 'car' });
  yes(t.get(L(0)) && t.get(L(1)) === undefined && t.get(L(2)) === null && t.get(L(3)) === undefined, 'SH15 沒過期的照用；過期的當沒拿過；查過沒有路的是直連');
  c.t += 2 * MIN;
  const late = t.get(L(0)); await c.idle();
  yes(late === undefined && !c.m.has(a), 'SH15 App 一直開著、放到過期：那一刻起不再用，手機裡那份也刪掉');
}
{
  // v1.148.0 存的線比較粗（鍵裡寫 1）：開 App 時刪掉，畫到時重拿一條細的。沒過期也一樣，不然放大之後線會離開路，要等滿 30 天才會好
  const at = `drive:${at5(N(0))}>${at5(N(1))}`, line = [[0, straight(N(0), N(1))]], g = leg(N(0), N(1), { mode: 'car' });
  const c = rig({ init: { [`shape:o1:${at}`]: { t: T0 - DAY, s: line }, [`shape:r1:${at}`]: { t: T0 - DAY, s: line } } }), t = c.sh.forTrip('T6b', false), had = c.m.size;
  await c.sh.boot();
  const left = c.m.size, now = t.get(g);
  await t.load([g], () => {}); await c.idle();
  yes(had === 2 && left === 0 && now === undefined && c.road.length === 1 && J([...c.m.keys()]) === J([`shape:o2:${at}`]) && t.get(g), 'SH25 上一版存的線（比較粗）：打開 App 就刪掉，畫到那一段時重拿一次', J({ had, left, road: c.road, keys: [...c.m.keys()] }));
}
{
  // 彎彎的路，每 10 公尺一點：存起來時拿掉的點離留下來的線不到 3 公尺（容許 2 公尺，加上存到小數第 5 位的零頭）
  const a = N(0), b = N(1), raw = Array.from({ length: 301 }, (_, i) => [a.lat + ((b.lat - a.lat) * i) / 300, a.lng + Math.sin(i / 7) * 3e-4]);
  const c = rig({ road: () => encodeLine(raw) }), t = c.sh.forTrip('T6c', false);
  await t.load([leg(a, b, { mode: 'car' })], () => {}); await c.idle();
  const kept = decodeLine([...c.m.values()][0].s[0][1]), k = Math.cos((a.lat * Math.PI) / 180), xy = ([la, ln]) => [ln * 111320 * k, la * 110540];
  const off = (p) => Math.min(...kept.slice(1).map((q, i) => {
    const [x, y] = xy(p), [x1, y1] = xy(kept[i]), [x2, y2] = xy(q), dx = x2 - x1, dy = y2 - y1, u = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - x1 - u * dx, y - y1 - u * dy);
  }));
  const far = Math.max(...raw.map(off));
  yes(far <= 3 && kept.length > 20 && kept.length < raw.length / 2, 'SH26 線存起來時拿掉多餘的點，拿掉之後離原本的路不到 3 公尺', J({ far: +far.toFixed(1), kept: kept.length, raw: raw.length }));
}
{
  // 總覽與單日同時要同一段：只問一次、兩張都通知
  const c = rig(), t = c.sh.forTrip('T7', true), v = c.sh.forTrip('T7', true), g = gleg(300, N(0), N(1), 'car'), hits = [];
  await Promise.all([t.load([g], () => hits.push('總覽')), v.load([g], () => hits.push('單日'))]); await c.idle();
  yes(c.maps.length === 1 && c.maps[0].list.length === 1 && J(hits.sort()) === J(['單日', '總覽'].sort()), 'SH16 兩張地圖同時要同一段：只問一次，兩張都收到', J({ maps: c.maps.length, hits }));
}
{
  // 免費路線服務壞了：剩下的先不問、一分鐘後再試；不記成「沒有路」
  const c = rig({ road: () => null }), t = c.sh.forTrip('T8', false), L = [0, 1, 2].map((i) => leg(N(i), N(i + 1), { mode: 'car' }));
  await t.load(L, () => {}); await c.idle();
  const n1 = c.road.length;
  await t.load(L, () => {}); await c.idle();
  const n2 = c.road.length;
  c.t += 61000; c.ans.road = null;
  await t.load(L, () => {}); await c.idle();
  yes(n1 === 1 && n2 === 1 && c.road.length === 4 && L.every((g) => t.get(g)), 'SH17 免費的路線服務連不上：後面的不接著打，一分鐘後才再試，之後照樣拿得到', J([n1, n2, c.road.length]));
  const z = rig({ road: () => '' }), s = z.sh.forTrip('T9', false);
  await s.load([L[0]], () => {}); await z.idle(); await s.load([L[0]], () => {}); await z.idle();
  yes(z.road.length === 1 && s.get(L[0]) === null && [...z.m.values()].every((v) => v.s.length === 0) && z.m.size === 1, 'SH17 路線服務說沒有路：記下來、直連，不一直問');
}
{
  // Google 那邊不行：每一種各休息多久
  const cases = [['shapes', 21 * 60 * MIN], ['minute', MIN], ['error', 10 * MIN], ['off', 10 * MIN], ['offline', 0]], got = [];
  for (const [reason, wait] of cases) {
    const c = rig({ maps: () => ({ ok: false, reason }) }), t = c.sh.forTrip('T10', true), g = gleg(400, N(0), N(1), 'car');
    await t.load([g], () => {}); await c.idle();
    let early = 0;
    if (wait) { c.t = T0 + wait - 1000; await t.load([g], () => {}); await c.idle(); early = c.maps.length - 1; }
    c.t = T0 + wait; c.ans.maps = null;
    await t.load([g], () => {}); await c.idle();
    got.push([reason, early, c.maps.length, !!t.get(g), c.m.size]);
  }
  yes(J(got) === J(cases.map(([r]) => [r, 0, 2, true, 1])), 'SH18 Google 不給的時候：今天的份用完等到台灣早上 8 點、太頻繁一分鐘、其他十分鐘、沒網路下次就再試', J(got));
  const c = rig(), t = c.sh.forTrip('T11', true), a = gleg(410, N(0), N(1), 'car'), b = gleg(411, N(1), N(2), 'car');
  c.ans.maps = (list) => ({ ok: true, results: list.map((x) => ({ ...x, segs: x.from === a.sa.googlePlaceId ? null : [[0, straight(PIN.get(x.from), PIN.get(x.to))]] })) });
  await t.load([a, b], () => {}); await c.idle();
  yes(t.get(a) === undefined && t.get(b) && c.m.size === 1, 'SH19 一批裡有一段這次沒拿到：其他的照收，那一段不記成「沒有路」');
  c.ans.maps = null; await t.load([a, b], () => {}); await c.idle(); const n = c.maps.length;
  c.t += 10 * MIN; await t.load([a, b], () => {}); await c.idle();
  yes(n === 1 && c.maps.length === 2 && J(c.maps[1].list.map((x) => x.from)) === J([a.sa.googlePlaceId]) && t.get(a), 'SH19 那一段十分鐘後才再問，而且只問那一段', J([n, c.maps.length]));
}
{
  // 地圖已經不在畫面上：排隊中的不拿
  const c = rig(), t = c.sh.forTrip('T12', false), L = [0, 1, 2].map((i) => leg(N(i), N(i + 1), { mode: 'car' }));
  let on = true, ready = 0;
  c.ans.road = (a, b) => { on = false; return straight(a, b); };                          // 第一段回來時使用者已經換頁
  await t.load(L, () => { ready++; }, () => on); await c.idle();
  yes(c.road.length === 1 && c.sh._jobs.size === 0, 'SH20 換到別頁：還在排隊的那幾段不再拿', J(c.road));
  on = true; c.ans.road = null;
  await t.load(L, () => { ready++; }, () => on); await c.idle();
  yes(c.road.length === 3 && L.every((g) => t.get(g)), 'SH20 回來之後，剩下的照樣拿得到');
}
{
  // 路線服務一次一段：後來打開的那張地圖先拿
  const c = rig(), t = c.sh.forTrip('T13', false), L = [0, 1, 2, 5].map((i) => leg(N(i), N(i + 1), { mode: 'car' }));
  let go; const gate = new Promise((r) => { go = r; });
  c.ans.road = async (a, b) => { await gate; return straight(a, b); };
  await t.load(L.slice(0, 3), () => {}); await t.load([L[3]], () => {}); go(); await c.idle();
  yes(J(c.road.map((x) => x.split(' ')[1].split('>')[0])) === J([N(0), N(5), N(1), N(2)].map(at5)), 'SH21 免費路線服務一次問一段，最後打開的那張地圖先拿', J(c.road));
}
{
  // 兩站是同一個地點、沒有地點代號、鐵路資料載不到
  const c = rig({ rail: () => null }), t = c.sh.forTrip('T14', true), same = leg(N(0), N(1), { mode: 'car', sa: pin(500, N(0)), sb: pin(500, N(0)) }), none = leg(N(0), N(1), { mode: 'car', sa: {}, sb: pin(501, N(1)) }), rail = gleg(510, N(0), N(5), 'train');
  await t.load([same, none, rail], () => {}); await c.idle(); await t.load([rail], () => {}); await c.idle();
  yes(c.maps.length === 0 && t.get(same) === null && t.get(none) === null, 'SH22 兩站是同一個地點、或有一站沒有地點代號：不問，直連');
  yes(c.rail.length === 1 && t.get(rail) === undefined && c.m.size === 0, 'SH22 鐵路資料載不到：先直連、不記成「沒有路」，十分鐘內不重試');
}

// ---------- 免費路線服務的網址與回覆（js/route.js 的 roadLine） ----------
{
  const real = globalThis.fetch, urls = [];
  let say = () => ({ code: 'Ok', routes: [{ geometry: '_p~iF~ps|U_ulLnnqC' }] });
  globalThis.fetch = async (u) => { urls.push(String(u)); return { json: async () => say() }; };
  const r1 = await roadLine(P(43.0686, 141.3508), P(43.1978, 140.9938));
  say = () => ({ code: 'NoRoute' });
  const r2 = await roadLine(P(43.0686, 141.3508), P(43.1978, 140.9938), 'walk');
  say = () => { throw new Error('offline'); };
  const r3 = await roadLine(P(43, 141), P(43.1, 141));
  globalThis.fetch = real;
  yes(r1 === '_p~iF~ps|U_ulLnnqC' && decodeLine(r1).length === 2 && /\/routed-car\/route\/v1\/driving\/141\.3508,43\.0686;140\.9938,43\.1978\?/.test(urls[0]) && /\/routed-foot\/route\/v1\/foot\//.test(urls[1]) && urls.every((u) => /[?&]overview=full/.test(u) && /[?&]geometries=polyline(&|$)/.test(u)),
    'SH23 向免費路線服務要線：開車、走路各自的網址，經度在前', J(urls));
  yes(r2 === '' && r3 === null, 'SH23 「沒有路」跟「這次連不上」分得開', J([r2, r3]));
}

// ---------- 地點座標：總覽與單日同時要，同一個地點只問一次（js/gcoords.js 的 ensure） ----------
{
  const box = new Map(), storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => { box.set(k, v); } };
  const g = createGcoords({ storage, now: () => T0 }), ids = Array.from({ length: 5 }, (_, i) => 'ChIJcoordtest' + String(i).padStart(3, '0')), asked = [];
  let ok = true;
  const ask = async (part) => { asked.push(...part); await new Promise((r) => setTimeout(r, 5)); return ok ? { ok: true, results: part.map((placeId) => ({ placeId, lat: 35 + ids.indexOf(placeId) / 100, lng: 139 })) } : { ok: false, reason: 'minute' }; };
  ok = false;
  const [x0, y0] = await Promise.all([g.ensure(ids.slice(0, 2), ask), g.ensure(ids.slice(0, 2), ask)]);
  yes(asked.length === 2 && x0.reason === 'minute' && y0.reason === 'minute' && x0.coords.size === 0, 'SH24 取座標失敗：等同一批的兩邊都知道原因', J([asked.length, x0.reason, y0.reason]));
  ok = true; asked.length = 0;
  const [x, y] = await Promise.all([g.ensure(ids.slice(0, 4), ask), g.ensure(ids.slice(2), ask)]);
  yes(J([...asked].sort()) === J(ids) && x.coords.size === 4 && y.coords.size === 3 && x.reason === null && y.reason === null && y.coords.get(ids[2]).lat === 35.02,
    'SH24 兩張地圖同時要座標：同一個地點只問一次，兩邊都拿齊（失敗過的照樣會再問）', J({ asked, x: x.coords.size, y: y.coords.size }));
  asked.length = 0;
  const z = await g.ensure(ids, ask);
  yes(asked.length === 0 && z.coords.size === 5 && Object.keys(JSON.parse(box.get(GCOORD_KEY))).length === 5, 'SH24 之後從手機裡讀，不再問');
}

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
