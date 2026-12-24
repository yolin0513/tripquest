// 一段路的形狀：路線圖上沿著路、沿著鐵軌畫的線從哪裡來、存在哪裡（v1.148.0；Yolin 2026-12-23「直接做沿路版」）。
//
// 照使用者替那一段選的交通方式去拿；拿不到的那一段由 js/routeart.js 畫一條微彎的直連線，不報錯、不提示。
//   走路、搭車、公車（公車照開車的路）
//     有開 Google 的行程 → Google 的路線（Worker 代理 /maps/q 的 shapes，這趟每天自己一格）。
//     沒開的 → OSRM（js/route.js 的 roadLine，跟車程同一個每秒 1 次的佇列）。
//     兩邊不互通：Google 的路線只能畫在 Google 地圖上，Google 給的座標也不送去別家的服務（條款）。
//   鐵路 → 日本用 App 自帶的鐵路資料在手機上找路（js/railpath.js），兩種行程都一樣——Google 的大眾運輸在日本查不到（2026-12-23 實測 5 段全空白）；
//     日本以外只有開 Google 的行程查得到。
//   船、飛機、其他 → 沒有路可沿。
// 沒選方式的：直線 1.5 公里內當走路（線照畫實線、不寫字）；再遠的不猜。住宿出發、回住宿那兩段沒選時，遠的照其他段最常選的（farKindOf）。
//
// 只存在這支手機（IndexedDB 的 meta，鍵 shape:…），最多 30 天（Google 條款），過期真的刪掉。不寫進任何記錄、不同步、不進匯出與備份。
import * as db from './db.js';
import { haversine } from './geo.js';
import { googlePlaceIdOf } from './maps.js';
import { legModeOf } from './legs.js';
import { decodeLine, encodeLine, thinLine } from './polyline.js';
import { roadLine } from './route.js';
import { inJapan, railLine } from './railpath.js';

const DAY = 86400000;
export const TTL = 30 * DAY;
const NONE_TTL = 7 * DAY;                                   // 查過、沒有路的：一週後再問一次
export const NEAR_WALK = 1500;                              // 沒選怎麼去、直線這麼近：當走路（公尺）
const REACH = { walk: 20e3, drive: 600e3 };                 // 直線比這還遠的不查：沒有人會那樣走
const BATCH = 10;                                           // 對 worker.mjs 的 MAPS.maxShapes
const REST = 10 * 60000;                                    // 這條路暫時不通（伺服器忙、還沒更新）：十分鐘內不再試
const PFX = 'shape:', REV = '2';                            // REV：線存得多細改過就加一——舊的打開 App 時刪掉、畫到時重拿（1：v1.148.0，最多差 5 公尺；鐵路 12 公尺）
const KIND = { walk: 'walk', car: 'drive', bus: 'drive', train: 'rail' };

// ---------- 純函式 ----------
// 住宿出發、回住宿那兩段沒選、又遠的時候照哪一種：那一天其他段最常選的；那一天沒有就看整趟；平手不猜（直連）。回 第幾天 → 'drive'｜'rail'｜null
export function farKindOf(spots) {
  const days = new Map();
  for (const s of spots) { const d = s.day || 1; if (!days.has(d)) days.set(d, []); days.get(d).push(s); }
  const most = (lists) => {
    const n = { drive: 0, rail: 0 };
    for (const l of lists) l.forEach((s, i) => { const k = KIND[legModeOf(l[i - 1], s)]; if (k in n) n[k]++; });
    return n.drive > n.rail ? 'drive' : n.rail > n.drive ? 'rail' : null;
  };
  const trip = most([...days.values()]), day = new Map([...days].map(([d, l]) => [d, most([l]) || trip]));
  return (d) => day.get(d) ?? trip;
}
// 這一段照哪一種路畫：'walk'｜'drive'｜'rail'｜null（直連）
export function kindOf(g, far = null) {
  if (g.gap) return null;
  const m = haversine(g.a, g.b), k = g.mode ? KIND[g.mode] || null : m <= NEAR_WALK ? 'walk' : g.stay ? far : null;
  return k && m <= (REACH[k] || Infinity) ? k : null;
}
// 接到圖釘真正的位置。路的頭尾離圖釘一段距離（公園裡、湖中央、離車站幾百公尺）→ 補一條點線；離得太遠＝對不起來，當沒有
export function joinLine(g, parts) {
  const segs = parts.map(([walk, p]) => ({ walk: !!walk, g: decodeLine(p) })).filter((s) => s.g.length > 1);
  if (!segs.length) return null;
  const pt = ([lat, lng]) => ({ lat, lng }), far = Math.max(1600, Math.min(6000, 0.3 * haversine(g.a, g.b)));
  const a = [g.a.lat, g.a.lng], b = [g.b.lat, g.b.lng], first = segs[0], last = segs[segs.length - 1], p0 = first.g[0], p1 = last.g[last.g.length - 1];
  const head = haversine(g.a, pt(p0)), tail = haversine(g.b, pt(p1));
  if (head > far || tail > far) return null;
  if (head > 60 && !first.walk) segs.unshift({ walk: true, g: [a, p0] }); else first.g.unshift(a);
  if (tail > 60 && !last.walk) segs.push({ walk: true, g: [p1, b] }); else last.g.push(b);
  return segs;
}

// ---------- 取得與存放 ----------
// store：{ metaAll, metaSet, metaDelete }（js/db.js）；road(a, b, kind) → 編碼線｜''（沒有路）｜null（這次不行）；
// rail(a, b) → [[walk, 編碼線]…]｜[]（沒有）｜null（資料載不到）；maps() → js/mapsproxy.js 的 live()
export function createShapes({ store, road, rail, maps, now = () => Date.now(), pause = () => new Promise((r) => setTimeout(r)) }) {
  const mem = new Map();                                    // 鍵 → { t, s: [[walk, 編碼線]…] }，s 空的＝查過、沒有路
  const jobs = new Map();                                   // 正在拿的：鍵 → { x, subs: [{ ready, alive }] }
  const rest = new Map();                                   // 'osrm'、行程 id、鍵 → 到什麼時候之前不再試
  let queue = [], running = false, booted = null;
  const fresh = (v) => !!v && Array.isArray(v.s) && Number.isFinite(v.t) && v.t <= now() && now() - v.t < (v.s.length ? TTL : NONE_TTL);
  const resting = (k) => (rest.get(k) || 0) > now();

  // 手機裡存的一次讀進來，過期的（與壞掉的、存得比較粗的舊版）刪掉。開 App 閒下來時也跑一次（js/app.js），所以沒再打開地圖的行程照樣到期就刪
  const boot = () => booted || (booted = (async () => {
    try {
      for (const { key, value } of await store.metaAll(PFX)) if (fresh(value) && key[PFX.length + 1] === REV) mem.set(key, value); else await store.metaDelete(key);
    } catch { /* 讀不到就當沒有，要用時再拿 */ }
  })());
  const peek = (key) => {
    const v = mem.get(key);
    if (!v || fresh(v)) return v;
    mem.delete(key); store.metaDelete(key).catch(() => {});  // App 一直開著、放到過期
    return undefined;
  };
  const save = (key, s) => { const v = { t: now(), s }; mem.set(key, v); store.metaSet(key, v).catch(() => {}); };
  const take = (key) => { const j = jobs.get(key); jobs.delete(key); return j ? j.subs : []; };
  const tell = (keys) => { for (const f of new Set(keys.flatMap(take).map((s) => s.ready))) f(); };
  const drop = (keys) => keys.forEach(take);

  // 免費路線服務一次一段：車程（js/route.js 的 travelMatrix）也排在同一個佇列，一次塞一整串的話它要等到最後。最新要的先拿；地圖已經不在畫面上的不拿
  async function run() {
    if (running) return;
    running = true;
    try {
      while (queue.length) {
        const x = queue.shift(), j = jobs.get(x.key);
        if (!j || !j.subs.some((s) => s.alive())) { drop([x.key]); continue; }
        const line = await road(x.g.a, x.g.b, x.kind);
        if (line === null) { rest.set('osrm', now() + 60000); drop([x.key, ...queue.map((q) => q.key)]); queue = []; break; }
        save(x.key, line ? [[x.kind === 'walk' ? 1 : 0, encodeLine(thinLine(decodeLine(line)))]] : []);
        tell([x.key]);
      }
    } finally { running = false; }
  }
  async function askRail(list) {
    const got = [];
    for (const x of list) {
      await pause();                                        // 找路是純計算：一段一段讓出來，畫面不會卡
      const s = await rail(x.g.a, x.g.b);
      if (s) { save(x.key, s); got.push(x.key); } else rest.set(x.key, now() + REST);
    }
    tell(got);
    drop(list.map((x) => x.key));
  }
  async function askGoogle(tripId, list) {
    const keys = list.map((x) => x.key);
    let r = null;
    try { r = await (await maps()).shapes(tripId, list.map((x) => ({ from: x.ids[0], to: x.ids[1], mode: x.kind }))); } catch { r = null; }
    if (!r || !r.ok) {
      // 額度滿了：到台灣早上 8 點（UTC 換日）；太頻繁：一分鐘；沒網路：下次再試；其他（沒開、同步伺服器還沒更新）：十分鐘
      const why = (r && r.reason) || 'error', t = now();
      if (why !== 'offline') rest.set(tripId, why === 'shapes' ? (Math.floor(t / DAY) + 1) * DAY : t + (why === 'minute' ? 60000 : REST));
      drop(keys);
      return;
    }
    const by = new Map((r.results || []).map((x) => [`${x.from}>${x.to}:${x.mode}`, x.segs]));
    for (const x of list) {
      const s = by.get(`${x.ids[0]}>${x.ids[1]}:${x.kind}`);
      if (Array.isArray(s)) save(x.key, s.map(([walk, p]) => [walk ? 1 : 0, encodeLine(thinLine(decodeLine(p)))]));
      else rest.set(x.key, now() + REST);                   // 這一段這次沒拿到（不是「沒有路」）：先不再問
    }
    tell(keys);
  }

  // 一趟行程用的那一份（js/routeart.js 的 withRoads 要 boot、get、load）。google：這趟畫在 Google 地圖上；spots：整趟的景點
  function forTrip(tripId, google, spots = []) {
    const far = farKindOf(spots), spotKey = (p) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
    // 這一段去哪裡拿（src：r 鐵路資料、g Google、o 免費路線服務）、存在哪個鍵。Google 的行程用地點代號當鍵，不用 Google 給的座標
    function plan(g) {
      const kind = kindOf(g, far(g.d));
      if (!kind) return null;
      const src = kind === 'rail' && inJapan(g.a) && inJapan(g.b) ? 'r' : google ? 'g' : 'o';
      if (kind === 'rail' && src === 'o') return null;
      const ids = google ? [googlePlaceIdOf(g.sa), googlePlaceIdOf(g.sb)] : [spotKey(g.a), spotKey(g.b)];
      return ids[0] && ids[1] && ids[0] !== ids[1] ? { g, kind, src, ids, key: `${PFX}${src}${REV}:${kind}:${ids[0]}>${ids[1]}` } : null;
    }
    return {
      boot,
      srcOf: (g) => (plan(g) || {}).src || '',
      // 這一段的線：[{ walk, g:[[lat,lng]…] }]；null＝沒有路可沿（直連）；undefined＝還沒拿過
      get(g) {
        const x = plan(g), v = x && peek(x.key);
        if (!x) return null;
        if (!v) return undefined;
        const segs = v.s.length ? joinLine(g, v.s) : null;
        if (segs && x.kind === 'walk' && !g.mode) segs[0].walk = false;                        // 沒選方式的近距離：不說是走路，畫實線
        return segs;
      },
      // 去拿 list 裡還沒有的；拿到（或原本就有）時叫 ready()，可能叫好幾次
      async load(list, ready, alive = () => true) {
        await boot();
        const sub = { ready, alive }, want = [];
        let had = false;
        for (const g of list) {
          const x = plan(g);
          if (!x) continue;
          if (peek(x.key)) { had = true; continue; }
          if (resting(x.key) || (x.src === 'o' && resting('osrm')) || (x.src === 'g' && resting(tripId))) continue;
          const j = jobs.get(x.key);
          if (j) { j.subs.push(sub); if (queue.includes(j.x)) want.push(j.x); continue; }
          jobs.set(x.key, { x, subs: [sub] });
          want.push(x);
        }
        if (had) ready();
        const osrm = want.filter((x) => x.src === 'o'), goog = want.filter((x) => x.src === 'g'), jp = want.filter((x) => x.src === 'r');
        if (osrm.length) { queue = [...osrm, ...queue.filter((x) => !osrm.includes(x))]; run(); }
        for (let i = 0; i < goog.length; i += BATCH) askGoogle(tripId, goog.slice(i, i + BATCH));
        if (jp.length) askRail(jp);
      },
    };
  }
  return { boot, forTrip, _mem: mem, _rest: rest, _jobs: jobs };
}

let one = null;
const live = () => one || (one = createShapes({ store: db, road: roadLine, rail: railLine, maps: async () => (await import('./mapsproxy.js')).live() }));
export const legShapes = (tripId, google, spots) => live().forTrip(tripId, google, spots);
export const purgeShapes = () => live().boot();
