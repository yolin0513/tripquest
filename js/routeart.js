// 路線圖的畫法（v1.148.0；Yolin 2026-12-23 要「2028 北海道行程」那張規劃地圖的樣子，看過樣張後回「直接做沿路版」）。
//
// 粗實線＋白邊＋方向箭頭、去程回程並排、站太擠就合併成「1–4」、站名自己讓位、點一段只亮那一段。
// 只畫「線、箭頭、編號、站名」，底圖是誰都可以：map 給 { el, over, project, view, onRender, fit } 就能用——
// 免費地圖（js/tilemap.js）與 Google 地圖（js/gmapengine.js）同一套；單日（js/realmap.js）與整趟（js/overmap.js）也同一套。
//
// 資料只用 App 本來就有的：站名、第幾天、使用者選的交通方式與時間、住宿。線的形狀由呼叫端給（js/legshape.js）；
// 沒有形狀的那一段畫一條微彎的直連線，不是真的走法。
import { h } from './ui.js';
import { hasPos } from './daymap.js';
import { legModeOf } from './legs.js';
import { slim } from './polyline.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; };
const f1 = (v) => v.toFixed(1);
export const FONT = 'system-ui, -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif';

// 一天一色，白字壓在上面都 ≥ 4.5。跟 css/style.css 的 .om-c1…om-c8 是同一組（routearttest 對兩邊），改一邊要一起改。
// 第 7、8 天原本是棕與灰藍，v1.148.0 換成赭金與靛紫：灰藍跟「住」的底色分不出來。超過 8 天循環。
export const DAY_HEX = ['#c2185b', '#1565c0', '#2e7d32', '#bf360c', '#6a1b9a', '#00838f', '#9a5b00', '#4b45b5'];
export const dayHex = (d) => DAY_HEX[(d - 1) % DAY_HEX.length];

// 住宿在地圖上的一點（沒有位置回 null）。代號帶座標：只看名字的話，兩間同名、不同地方的會被當成同一間
export function stayPt(s) {
  if (!s || !hasPos(s)) return null;
  const lat = Number(s.lat), lng = Number(s.lng);
  return { key: `stay:${lat.toFixed(4)},${lng.toFixed(4)}`, stay: true, n: 0, name: s.name || '住宿', lat, lng, src: s };
}
// 同一個地方（約 60 公尺內）：第一站就是住的那一間時，不多畫一段
export const near = (a, b) => Math.abs(a.lat - b.lat) < 0.0006 && Math.abs(a.lng - b.lng) < 0.0006;

// 一天要畫的每一段：前一晚的住宿 → 第一個放得上地圖的站 → …… → 今晚的住宿（單日與總覽共用）。
// placed：放得上地圖的站，照順序（{ id, n, name, lat, lng }，n＝當天第幾站）；total：那天總共幾站；spotOf(id)：原本的景點；
// origin／tonight：stayPt 的結果或 null。
// gap：兩頭中間夾著沒有位置的站（編號不連續；或住宿與第一個／最後一個放得上的站之間還有放不上去的）——中間怎麼走不知道
// mode：使用者替這一段選的交通方式（js/legs.js；住宿那兩段也選得到，v1.150.0，js/staylegs.js）；夾著沒位置的站時一律 null
export function dayLegs(d, placed, total, spotOf, origin = null, tonight = null) {
  if (!placed.length) return [];
  const first = placed[0], last = placed[placed.length - 1];
  const seq = [...(origin && !near(origin, first) ? [origin] : []), ...placed.map((p) => ({ ...p, key: p.id })), ...(tonight && !near(tonight, last) ? [tonight] : [])];
  return seq.slice(1).map((b, i) => {
    const a = seq[i], stay = !!(a.stay || b.stay);
    const gap = a.stay ? b.n > 1 : b.stay ? a.n < total : b.n - a.n > 1;
    const sa = a.stay ? a.src : spotOf(a.id), sb = b.stay ? b.src : spotOf(b.id);       // 原本的景點／住宿（js/legshape.js 要它們的 Google 地點代號）
    const mode = gap ? null : legModeOf(sa, sb);
    return { key: `${d}:${a.key}>${b.key}`, from: a.key, to: b.key, a, b, sa, sb, d, color: dayHex(d), mode, walk: mode === 'walk', gap, stay };
  });
}
// 回放走到 a → b 時是哪一段（a 是住宿時：那一天的第一段）
export const legBetween = (legs, a, b) => legs.find((g) => g.d === (b.d || g.d) && g.to === b.id && (a.stay ? g.a.stay : g.from === a.id)) || null;

// ---------- 純函式（畫面座標，px） ----------
// 麥卡托，0–1；乘上 256·2^z 就是那一級的像素
export const merc = (lat, lng) => { const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180; return [(lng + 180) / 360, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2]; };
export const unmerc = ([x, y]) => [(Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI, x * 360 - 180];
const mOf = (s) => s.m || (s.m = s.g.map(([lat, lng]) => merc(lat, lng)));             // 一段沿路的線，經緯度只換算一次
// 直連：兩站之間一條微彎的線。永遠往行進方向的左邊彎 → 去程和回程自然分開，不會疊成一條
export function arc(a, b, bend = 0.13, max = 26) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
  if (L < 1) return [a, b];
  const q = 2 * Math.min(max, L * bend), cx = (a[0] + b[0]) / 2 + (dy / L) * q, cy = (a[1] + b[1]) / 2 - (dx / L) * q;
  const n = Math.max(6, Math.min(28, Math.round(L / 9))), out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * a[0] + 2 * u * t * cx + t * t * b[0], u * u * a[1] + 2 * u * t * cy + t * t * b[1]]);
  }
  return out;
}
// 一點到一條折線最近多遠
export function gapTo([x, y], P) {
  let m = Infinity;
  for (let i = 1; i < P.length; i++) {
    const [ax, ay] = P[i - 1], dx = P[i][0] - ax, dy = P[i][1] - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    m = Math.min(m, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return m;
}
// 整條線往行進方向的左邊平移 d：去程、回程走同一條路時並排
export function shift(P, d) {
  const n = P.length;
  if (n < 2 || !d) return P;
  const N = [];
  for (let i = 1; i < n; i++) { const dx = P[i][0] - P[i - 1][0], dy = P[i][1] - P[i - 1][1], l = Math.hypot(dx, dy) || 1; N.push([dy / l, -dx / l]); }
  return P.map((p, i) => {
    const a = N[Math.max(0, i - 1)], b = N[Math.min(n - 2, i)], x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y);
    if (l < 0.5) return [p[0] + a[0] * d, p[1] + a[1] * d];
    const s = (Math.min(1.5, 2 / l) / l) * d;
    return [p[0] + x * s, p[1] + y * s];
  });
}
// 沿線取點：f(s) 給離起點 s 那麼遠的位置；一路往前問時不用每次從頭找
export function along(P) {
  const acc = [0];
  for (let i = 1; i < P.length; i++) acc.push(acc[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
  let i = 1;
  const f = (s) => {
    if (P.length < 2) return P[0];
    while (i < P.length - 1 && acc[i] < s) i++;
    while (i > 1 && acc[i - 1] > s) i--;
    const d = acc[i] - acc[i - 1] || 1, t = Math.max(0, Math.min(1, (s - acc[i - 1]) / d));
    return [P[i - 1][0] + (P[i][0] - P[i - 1][0]) * t, P[i - 1][1] + (P[i][1] - P[i - 1][1]) * t];
  };
  f.len = acc[acc.length - 1];
  return f;
}
// 哪幾段跟別段走同一條路（去程與回程、兩天走同一條公路）：只有這些往旁邊讓一點、並排畫；其他的畫在路的正上方，放大來看才不會歪在路旁邊。
// 同一條路＝沿線取 32 點，三成以上離別段不到 40 公尺（上下行分開的大馬路也算同一條）。只看真正的位置，放大縮小時不會變來變去
const LANE = 40, PROBES = 32, SAME = 0.3;
export function twins(legs) {
  const around = (P) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const [x, y] of P) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } return b; };
  const inside = ([x, y], b, r) => x > b[0] - r && x < b[2] + r && y > b[1] - r && y < b[3] + r;
  const roads = legs.filter((g) => g.segs).map((g) => {
    const P = g.segs.flatMap(mOf), at = along(P), bits = [];
    for (let i = 0; i < P.length - 1; i += 16) { const q = P.slice(i, i + 17); bits.push([q, around(q)]); }                // 一小截一小截先看外框，離得遠的整截跳過
    return { key: g.key, bits, box: around(P), r: LANE / (40075017 * Math.cos((g.segs[0].g[0][0] * Math.PI) / 180)), probes: Array.from({ length: PROBES }, (_, i) => at(((i + 0.5) / PROBES) * at.len)) };
  });
  const out = new Set();
  for (const a of roads) if (roads.some((b) => b !== a && a.probes.filter((p) => inside(p, b.box, a.r) && b.bits.some(([q, k]) => inside(p, k, a.r) && gapTo(p, q) < a.r)).length >= PROBES * SAME)) out.add(a.key);
  return out;
}
// 線上離起點 s 那麼遠的一個箭頭：[x, y, 方向（取前後各 7px）, 走到整條線的幾成]
const headAt = (at, s) => { const p = at(s), a = at(Math.max(0, s - 7)), b = at(Math.min(at.len, s + 7)); return [p[0], p[1], Math.atan2(b[1] - a[1], b[0] - a[0]), at.len ? s / at.len : 0]; };
// 箭頭的位置與方向：沿線等距。ok(p)：這個位置能不能畫——被編號或站名佔住時，前後挪一點找空的；都沒有就不畫
const SLIDE = [0, 10, -10, 20, -20, 30, -30];
export function marks(P, every, phase, min, ok = () => true) {
  const at = along(P), len = at.len;
  if (len < min) return [];
  const n = Math.max(1, Math.round(len / every)), room = len / n / 2, out = [];
  for (let i = 0; i < n; i++) {
    const s0 = n === 1 ? len / 2 : ((i + phase) / n) * len, d = SLIDE.find((q) => Math.abs(q) < room && s0 + q >= 0 && s0 + q <= len && ok(at(s0 + q)));
    if (d !== undefined) out.push(headAt(at, s0 + d));
  }
  return out;
}
const dOf = (P) => P.map((p, i) => (i ? 'L' : 'M') + f1(p[0]) + ' ' + f1(p[1])).join('');
const arrow = ([x, y, r], w) => {
  const c = Math.cos(r), s = Math.sin(r), q = (u, v) => f1(x + u * c - v * s) + ' ' + f1(y + u * s + v * c);
  return `M${q(w, 0)}L${q(-0.75 * w, -0.95 * w)}L${q(-0.35 * w, 0)}L${q(-0.75 * w, 0.95 * w)}Z`;
};
// 1,2,3,4 → 「1–4」；1,2,5 → 「1·2·5」
export const nums = (ns) => (ns.length > 2 && ns[ns.length - 1] - ns[0] === ns.length - 1 ? `${ns[0]}–${ns[ns.length - 1]}` : ns.join('·'));
// 天數太多時把連續的收起來：[6,7,8,9,11] → [[6,9],[11]]
export function dayRuns(days) {
  const runs = [];
  for (const d of days) { const r = runs[runs.length - 1]; if (r && r[1] === d - 1) r[1] = d; else runs.push([d, d]); }
  return days.length > 4 ? runs.flatMap(([a, b]) => (b - a >= 2 ? [[a, b]] : a === b ? [[a, a]] : [[a, a], [b, b]])) : days.map((d) => [d, d]);
}
const hit = (a, b, m = 0) => a[0] < b[2] + m && a[2] > b[0] - m && a[1] < b[3] + m && a[3] > b[1] - m;

// 沿路的線（shapes 見 js/legshape.js；沒給就一直是直連）：手上有的馬上用；沒有的，等地圖真的出現在螢幕上、停下來之後，
// 才去要「現在看得出形狀」的那幾段。行程頁會把每一天的地圖一次建好，沒打開的那幾天、縮得很小的那幾段都不白查。
// 要在 art.set 之前叫：手上有的那幾段，第一次畫就是沿路的
export function withRoads(map, art, legs, shapes) {
  if (!shapes) return;
  const used = new Set();                                                  // 用到哪幾種來源（免費路線服務要在地圖角落標出處）
  const fill = () => {
    let n = 0;
    for (const g of legs) if (!g.gap && !g.segs) { const s = shapes.get(g); if (s) { g.segs = s; used.add(shapes.srcOf(g)); n++; } }
    if (used.has('o') && map.credit) map.credit();
    return n;
  };
  const redraw = () => { if (fill()) art.legs(legs); };
  const alive = () => map.el.isConnected;
  let seen = false, wait = 0;
  const ask = () => {
    clearTimeout(wait);
    wait = setTimeout(() => {
      if (!seen || !alive()) return;
      const list = art.bare();
      if (list.length) shapes.load(list, () => { if (alive()) redraw(); }, alive);
    }, 300);
  };
  fill();
  // 這次開 App 第一張地圖：手機裡存著的還沒讀進來，讀到就補上。還停在剛框好的「整天／整趟」就連線一起重框一次（才打開的那一瞬間）；
  // 看到一半才從網路拿到的不重框，畫面不會自己動
  shapes.boot().then(() => { if (!fill()) return; art.legs(legs); if (map.el.classList.contains('is-home')) map.home(); });
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { seen = true; io.disconnect(); ask(); } });
  io.observe(map.el);
  map.onRender(ask);
}

const REST = 110, HOLD = 900;             // 地圖停下來多久之後重排（毫秒）；兩指還按在地圖上時久一點，不在手底下重排
const HIDE = 34;                          // 站名擠到這個程度就先不寫，放大就有
const NOW = 6;                            // 回放停在這一站時編號變大，四周多佔這麼多
const TAP = 16;                           // 手指離線多遠以內算點到（px）

// 站名可以放的位置（左上角，相對圖釘中心）與偏好：右、左、下、上，每一邊再前後滑幾格；離正中間越遠越不偏好
export function places(p) {
  const { w, h: hh, card } = p.label, gap = (p.label.gap ?? 4) + (p.now ? NOW : 0), rx = p.w / 2 + gap, ry = p.h / 2 + gap - 1, out = [];
  const slide = (len, end, n) => Array.from({ length: n }, (_, i) => { const t = (i / (n - 1)) * 2 - 1; return [-len / 2 + t * (len / 2 - end), Math.abs(t) * 1.4]; });
  for (const [y, c] of card ? slide(hh, 8, 7) : slide(hh, 1, 5)) out.push([rx, y, c], [-rx - w, y, c + 0.6]);
  for (const [x, c] of card ? slide(w, 6, 13) : slide(w, 8, 7)) out.push([x, ry, c + 1], [x, -ry - hh, c + 1.2]);
  // 名牌大，貼著圖釘常會蓋到往外散開的線：多給幾個離遠一點的位置
  if (card) for (const far of [8, 16, 24]) {
    for (const [y, c] of slide(hh, 8, 7)) out.push([rx + far, y, c + far / 5], [-rx - w - far, y, c + 0.6 + far / 5]);
    for (const [x, c] of slide(w, 6, 13)) out.push([x, ry + far, c + 1 + far / 5], [x, -ry - hh - far, c + 1.2 + far / 5]);
  }
  return out;
}

// ---------- 元件 ----------
// kind：'day'（一天：編號＋站名）或 'trip'（整趟：第幾天的色塊＋住宿名牌）
// set({ stops, stays, legs })：
//   stops：{ key, id, lat, lng, n（那天第幾站）, d（第幾天）, name, color, photo? }；stays：{ key, lat, lng, name, days }
//   legs ：{ key, from, to（兩頭的 key）, a, b（{lat,lng}）, d, color, walk, gap, stay, tag:{ img, text（字或給字的函式） }, segs?（沿路：[{ walk, g:[[lat,lng]…] }]） }
//          gap：中間夾了沒有位置的站——畫細的淡線、沒有箭頭、不能點（我們不知道中間怎麼走）
export function routeArt(map, { kind = 'day', height = 340, onStop = () => {}, onDay = () => {}, onLeg = null } = {}) {
  const lines = svg('svg', { class: 'ra-lines', width: 1, height: 1, 'aria-hidden': 'true' });
  const G = {};
  for (const k of ['dim', 'case', 'line', 'head', 'lead']) { G[k] = svg('g', { class: 'ra-' + k }); lines.append(G[k]); }
  const pinBox = h('div', { class: 'ra-pins' });
  const tag = h('div', { class: 'ra-tag', hidden: true });
  const cursor = h('div', { class: 'rm-cursor', 'aria-hidden': 'true', hidden: true });
  const root = h('div', { class: 'ra ra-' + kind }, lines, pinBox, tag, cursor);
  map.over.append(root);

  let S = { stops: [], stays: [], legs: [] }, ref = null;
  let solo = null, sel = null, dayOn = 0, cur = null;                      // 只亮哪一段、選中哪一站、只亮哪一天、游標
  let told = false;                                                        // 亮著的那一段要不要掛牌子（使用者點的要；回放走到的不要，游標自己就是那個圖示）
  let L = null;                                                            // 上一次排好的版面（座標以 ref 那一點為原點）
  let twin = new Set();                                                    // 跟別段走同一條路的那幾段（並排畫）
  let settle = 0, zooming = false, fingers = 0;                            // 等著停下來重排；正在縮放的途中；地圖上按著幾指
  let tagAt = null;                                                        // 牌子掛在線上的哪裡
  const els = new Map();                                                   // 圖釘、站名、線的元素（重排時沿用，不重建）
  const kept = new Map();                                                  // 站名上次放在哪一個位置
  const wide = new Map();
  const pen = document.createElement('canvas').getContext('2d');
  const textW = (s, font) => { const k = font + s; if (!wide.has(k)) { pen.font = font; wide.set(k, pen.measureText(s).width); } return wide.get(k); };
  const cut = (s, font, max) => { if (textW(s, font) <= max) return s; const a = [...s]; while (a.length > 1 && textW(a.join('') + '…', font) > max) a.pop(); return a.join('').trimEnd() + '…'; };
  const size = () => [map.el.clientWidth || 354, height];
  const M = (p) => p.m || (p.m = merc(p.lat, p.lng));                       // 經緯度只換算一次
  const local = (z) => { const k = 256 * 2 ** z, [ox, oy] = M(ref); return (m) => [(m[0] - ox) * k, (m[1] - oy) * k]; };
  // 底圖現在的樣子：第幾級（z）、原點（ref 那一站）在畫面上的哪裡（o）。一律照投影量，不用引擎說的層級：
  // Google 的底圖是一塊一塊圖磚，每塊的寬度取整數 px，停在小數層級時 getZoom() 說的跟畫面上真正的比例最多差 0.2%；從第一站往外推，
  // 離一萬 px 的地方就偏 20px（v1.148.0 差 0.3% 以內用 getZoom()：兩指縮放時線一直晃、放手後停在路的旁邊；Yolin 2026-12-23 實機、在真的底圖上量到）。
  // 按了放大的動畫途中，getZoom() 也可能已經是終點、底圖還在半路。
  // 量法：畫面中央的一點，跟它旁邊 1024px 的一點（往世界中間那一側取，不會跨過換日線），投影各放在哪；原點也從中央往外推，畫面裡的才準
  const ask = (m) => { const [lat, lng] = unmerc(m), q = map.project(lat, lng); return [q.x, q.y]; };
  const in01 = (v) => Math.max(0.001, Math.min(0.999, v)), MID = [177, height / 2];           // MID：手機上地圖的中央。只拿來挑要量哪一點，差一點沒關係
  function frame() {
    const v = ref && map.view();
    if (!v) return null;
    const k0 = 256 * 2 ** v.z, m = M(ref), r = ask(m), c = [0, 1].map((i) => in01(m[i] + (MID[i] - r[i]) / k0));
    const d = Math.min(0.25, 1024 / k0) * (c[0] > 0.5 ? -1 : 1), a = ask(c), k = (ask([c[0] + d, c[1]])[0] - a[0]) / d;
    if (!(k > 0)) return { z: v.z, o: r };                                 // 投影還沒準備好（兩點疊在一起）：先照引擎說的
    const z = Math.log2(k / 256);
    return { z: Math.abs(z - v.z) < 1e-6 ? v.z : z, o: [a[0] + (m[0] - c[0]) * k, a[1] + (m[1] - c[1]) * k] };
  }
  const put0 = (o) => { root.style.transform = `translate(${f1(o[0])}px,${f1(o[1])}px)`; };

  function draw(force) {
    const f = frame();
    if (!f) return;
    const { z, o } = f;
    put0(o);
    // 只有平移：整層搬過去就好。「比例沒變」看的是畫面裡差不差得到 0.25px——原點離畫面越遠，一點點比例就差越多
    if (!force && L && Math.abs(2 ** (z - L.z) - 1) * (Math.hypot(o[0] - MID[0], o[1] - MID[1]) + 300) < 0.25) { if (zooming || Math.hypot(o[0] - L.o[0], o[1] - L.o[1]) > 12) later(); return; }
    const moving = !!L && (zooming || !force);
    layout(z, o, moving);
    if (moving) { zooming = true; later(); }
  }
  // 停下來之後重排一次：哪幾站併在一起、推開多少、站名放哪一邊，都照停下來的這一眼
  function later() {
    clearTimeout(settle);
    settle = setTimeout(() => {
      settle = 0; zooming = false;
      const f = root.isConnected ? frame() : null;
      if (f) { put0(f.o); layout(f.z, f.o, false, true); }
    }, fingers > 1 ? HOLD : REST);
  }
  for (const n of ['touchstart', 'touchend', 'touchcancel']) map.el.addEventListener(n, (e) => { fingers = e.touches.length; if (settle) later(); }, { capture: true, passive: true });

  // ---- 這一級的版面：圖釘在哪、線怎麼走（跟畫面平移無關） ----
  // held：縮放途中，拿上一次排好的那一份——哪幾站併成一塊、推開多少都不變，只跟著底圖走。每一格重新排的話，編號會自己跳來跳去
  function ride(held, z) {
    const k = 2 ** (z - held.z);
    for (const p of held.pins) { const dx = p.x - p.ox, dy = p.y - p.oy; p.ox *= k; p.oy *= k; p.x = p.ox + dx; p.y = p.oy + dy; p.now = false; }
    return held.pins;
  }
  function plan(z, held = null) {
    const at = local(z), px = (p) => at(M(p)), pins = held ? ride(held, z) : kind === 'day' ? dayPins(z, px) : tripPins(z, px);
    const zp = held ? held.zp : z, side = zp < 9.5 ? 2.6 : 3.6, out = [];
    const pinOf = new Map(pins.flatMap((p) => p.keys.map((k) => [k, p])));
    for (const g of S.legs) {
      const a = px(g.a), b = px(g.b), pa = pinOf.get(g.from), pb = pinOf.get(g.to), on = solo === g.key;
      if (pa && pa === pb && !on && (kind === 'trip' || Math.hypot(a[0] - b[0], a[1] - b[1]) < 26)) continue;     // 兩頭併在同一個牌子裡：這一段看不出來，不畫
      const off = (solo != null && !on) || !!(dayOn && g.d !== dayOn);
      const segs = g.segs ? g.segs.map((s) => ({ walk: s.walk, P: shift(shape(s, z).map(at), on || !twin.has(g.key) ? 0 : side) }))
        : [{ walk: g.walk, P: arc(pa ? [pa.x, pa.y] : a, pb ? [pb.x, pb.y] : b) }];                                // 直連：接到畫面上看得到的那個編號
      out.push({ g, on, off, segs });
    }
    const here = cur && cur.stop != null && !cur.dim ? pins.find((p) => p.keys.includes(cur.stop)) : null;
    if (here) here.now = true;
    return { z, zp, pins, out, boxes: pins.map((p) => { const w = p.w / 2 + (p.now ? NOW : 0), hh = p.h / 2 + (p.now ? NOW : 0); return [p.x - w, p.y - hh, p.x + w, p.y + hh]; }) };
  }
  // 沿路的線：每一級只留看得出差別的點，算一次就記著
  function shape(s, z) {
    const q = Math.min(20, Math.ceil(z - 0.01)), box = s.at || (s.at = new Map());
    if (!box.has(q)) box.set(q, slim(mOf(s), 0.9 / (256 * 2 ** q)));
    return box.get(q);
  }

  // ---- 站名與名牌：每個位置先算「壓到什麼」（跟畫面平移無關），再依畫面邊界挑 ----
  const soloHas = (p) => { const g = S.legs.find((q) => q.key === solo); return !!g && (p.keys.includes(g.from) || p.keys.includes(g.to)); };
  const shown = (p) => p.label && !(solo != null && !soloHas(p)) && !(dayOn && !p.days.includes(dayOn));
  // 沿線每 9px 一點：站名不要壓到線、框整天時不要把線切掉
  function dots(pl) {
    const road = [];
    for (const x of pl.out) if (!x.off) for (const s of x.segs) { const at = along(s.P); for (let d = 9; d < at.len - 4 && road.length < 1600; d += 9) road.push(at(d)); }
    return road;
  }
  function options(pl, road = dots(pl)) {
    return pl.pins.filter(shown).sort((a, b) => b.prio - a.prio).map((p) => {
      const { w, h: hh, card } = p.label;
      return { p, at: places(p).map(([dx, dy, c], i) => {
        const b = [p.x + dx, p.y + dy, p.x + dx + w, p.y + dy + hh];
        let s = c, on = 0;
        pl.boxes.forEach((q, j) => { if (pl.pins[j] !== p && hit(b, q, card ? 2 : 0)) s += card ? 60 : 40; });
        for (const q of road) if (q[0] > b[0] - 2 && q[0] < b[2] + 2 && q[1] > b[1] - 2 && q[1] < b[3] + 2) on++;
        return { i, b, s: s + (card ? Math.min(48, on * 2.6) : Math.min(9, on * 0.8)) };
      }) };
    });
  }
  // view：畫面在這一層座標裡的範圍；busy：畫面上的按鈕與地圖出處，字不要壓到；stick：多偏好留在原位
  function solve(opts, view, busy, stick) {
    const pick = new Map();
    const best = (o) => {
      let win = null;
      for (const c of o.at) {
        const b = c.b, over = Math.max(view[0] + 4 - b[0], view[1] + 4 - b[1], b[2] - view[2] + 4, b[3] - view[3] + 4);
        let s = c.s + (over > 0 ? 60 + Math.min(60, over * 2) : 0) - (kept.get(o.p.key) === c.i ? stick : 0);
        if (win && s >= win.s) continue;
        for (const q of busy) if (hit(b, q, 2)) s += 40;
        for (const [k, q] of pick) if (k !== o.p.key && q && hit(b, q.b, 2)) s += 60;
        if (!win || s < win.s) win = { s, i: c.i, b };
      }
      return win.s > HIDE && !o.p.label.must ? null : win;
    };
    for (let k = 0; k < 3; k++) for (const o of opts) pick.set(o.p.key, best(o));
    let cost = 0;
    for (const o of opts) { const c = pick.get(o.p.key); cost += c ? c.s : o.p.label.soft ? 14 : 44; }
    return { pick, cost };
  }
  // 畫面上不能被字蓋住的地方：按鈕、免費地圖的出處、Google 自己畫的標誌與條款連結（引擎的 keepOut）
  function busyAt(o) {
    const r = map.el.getBoundingClientRect(), out = [];
    for (const el of map.el.querySelectorAll('.tm-attr, .tm-btn')) { const q = el.getBoundingClientRect(); if (q.width) out.push([q.left - r.left - o[0], q.top - r.top - o[1], q.right - r.left - o[0], q.bottom - r.top - o[1]]); }
    if (map.keepOut) for (const q of map.keepOut()) out.push([q.x - o[0], q.y - o[1], q.x + q.w - o[0], q.y + q.h - o[1]]);
    return out;
  }
  // 框好整天（或整趟）之後，在看得到全部圖釘的前提下把畫面挪一點，讓最多站名放得下、沿路的線少一點跑到畫面外
  // （高速公路、鐵路常繞海邊走，比兩頭的站都低）。v：{ x, y, z }（0–1 的麥卡托中心）
  function nudge(v) {
    if (!ref) return v;
    const [W, H] = size(), k = 256 * 2 ** v.z, m = M(ref), ox = (m[0] - v.x) * k + W / 2, oy = (m[1] - v.y) * k + H / 2;
    const pl = plan(v.z), road = dots(pl), opts = options(pl, road), all = pl.pins.filter((p) => !(solo != null && !soloHas(p)));
    if (!all.length || !opts.length) return v;
    const x0 = Math.min(...all.map((p) => p.x - p.w / 2)) + ox, x1 = Math.max(...all.map((p) => p.x + p.w / 2)) + ox, y0 = Math.min(...all.map((p) => p.y - p.h / 2)) + oy, y1 = Math.max(...all.map((p) => p.y + p.h / 2)) + oy;
    const range = (lo, hi, step) => { if (lo >= hi) return [0]; const a = [0]; for (let q = step; q <= hi; q += step) if (q >= lo) a.push(q); for (let q = -step; q >= lo; q -= step) if (q <= hi) a.push(q); return a; };
    const at = busyAt([0, 0]);
    let win = null;
    for (const dx of range(8 - x0, W - 8 - x1, 6)) for (const dy of range(8 - y0, H - 24 - y1, 8)) {
      const o = [ox + dx, oy + dy], view = [-o[0], -o[1], W - o[0], H - o[1]];
      const lost = road.filter(([x, y]) => x < view[0] + 3 || x > view[2] - 3 || y < view[1] + 3 || y > view[3] - 3).length;
      const c = solve(opts, view, at.map((b) => [b[0] - o[0], b[1] - o[1], b[2] - o[0], b[3] - o[1]]), 0).cost + lost * 3 + Math.hypot(dx, dy) * 0.05;
      if (!win || c < win.c - 0.01) win = { c, dx, dy };
    }
    return { ...v, x: v.x - win.dx / k, y: v.y - win.dy / k };
  }

  // ---- 畫出來。moving：正在縮放的途中；calm：剛停下來 ----
  // 途中只有「在地圖上的位置」每一格重算；併成哪幾塊、推開多少、站名在哪一邊、箭頭在線上的哪裡、線多粗，都沿用手指放上去之前的那一份（held）。
  // 一口氣放大縮小超過一級時中間重排一次，不然縮小時全部疊成一團
  function layout(z, o, moving = false, calm = false) {
    const held = moving && Math.abs(z - L.zp) < 1 ? L : null;
    const [W, H] = size(), view = [-o[0], -o[1], W - o[0], H - o[1]], pl = plan(z, held), { zp, pins, out, boxes } = pl;
    const lw0 = zp < 9.5 ? 4 : 5.4;
    root.classList.toggle('is-still', calm);
    // 線：淡的在最底、再全部白邊、再顏色，交叉的地方才不會被切斷
    const has = new Set();
    const put = (layer, key, d, attrs, once) => {
      const id = layer + key; has.add(id);
      let el = els.get(id);
      if (!el) { el = svg('path', { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...once }); els.set(id, el); }
      el.setAttribute('d', d);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
      if (el.parentNode !== G[layer]) G[layer].append(el);
      return el;
    };
    for (const { g, on, off, segs } of out) {
      const lw = on ? 6.6 : lw0;
      const id = { 'data-leg': g.key, 'data-day': g.d, 'data-from': g.from, 'data-to': g.to, 'data-kind': g.gap ? 'gap' : g.stay ? 'stay' : 'leg', 'data-road': g.segs ? '1' : '' };
      segs.forEach((s, i) => {
        const k = `${g.key}:${i}`, d = dOf(s.P);
        if (off) { put('dim', k, d, { stroke: '#8fa1ab', 'stroke-width': 2.6, 'stroke-dasharray': s.walk ? '0.1 6' : 'none' }, id); return; }
        if (g.gap) { put('line', k, d, { stroke: g.color, 'stroke-width': on ? 4 : 2.8, 'stroke-opacity': on ? 0.7 : 0.45 }, id); return; }
        const dash = s.walk ? `0.1 ${f1(lw + 2.6)}` : 'none', w = s.walk ? lw - 0.4 : lw;
        put('case', k, d, { stroke: '#fff', 'stroke-width': f1(w + (s.walk ? 2.6 : 3.6)), 'stroke-dasharray': dash });
        const el = put('line', k, d, { stroke: g.color, 'stroke-width': f1(w), 'stroke-dasharray': dash }, id);
        if (el.dataset.road !== id['data-road']) el.dataset.road = id['data-road'];                               // 沿路的線後來才到
      });
    }
    // 圖釘
    const seen = new Set();
    for (const p of pins) {
      const el = pinEl(p); seen.add('pin' + p.key);
      el.style.transform = `translate(${f1(p.x)}px,${f1(p.y)}px)`;
      const faded = (solo != null && !soloHas(p)) || (dayOn && !p.days.includes(dayOn)) || (sel != null && !p.keys.includes(sel));
      el.classList.toggle('is-dim', !!faded);
      el.classList.toggle('is-sel', sel != null && p.keys.includes(sel));
      // 沿路的線接在真正的位置上：被推開的圖釘用一條短線指回去
      if (out.some((x) => x.g.segs) && Math.hypot(p.x - p.ox, p.y - p.oy) > Math.min(p.w, p.h) * 0.36) {
        const d = `M${f1(p.x)} ${f1(p.y)}L${f1(p.ox)} ${f1(p.oy)}`, c = faded ? '#87959b' : p.color || '#37474f';
        put('lead', p.key + 'c', d, { stroke: '#fff', 'stroke-width': 4.5 });
        put('lead', p.key + 'l', d, { stroke: c, 'stroke-width': 2 });
        put('lead', p.key + 'd', `M${f1(p.ox)} ${f1(p.oy)}h.1`, { stroke: c, 'stroke-width': 8 });
      }
    }
    // 站名與名牌。p.spot：離圖釘多遠（沒有位置寫的是 null）；途中沿用，途中才散開的圖釘照上次放的那一邊
    const taken = [];
    if (moving) { if (!held) for (const p of pins) if (p.label) p.spot = (L.pick.get(p.key) && places(p)[kept.get(p.key)]) || null; }
    else {
      pl.pick = solve(options(pl), view, busyAt(o), 1.5).pick;
      for (const p of pins) { const c = pl.pick.get(p.key); p.spot = c ? [c.b[0] - p.x, c.b[1] - p.y] : null; if (c) kept.set(p.key, c.i); }
    }
    for (const p of pins) {
      if (!shown(p)) continue;
      const el = labelEl(p); seen.add('txt' + p.key);
      el.classList.toggle('is-off', !p.spot);
      if (!p.spot) continue;
      const x = p.x + p.spot[0], y = p.y + p.spot[1];
      taken.push([x, y, x + p.label.w, y + p.label.h]);
      el.style.transform = `translate(${f1(x)}px,${f1(y)}px)`;
    }
    for (const [k, el] of els) if (el.namespaceURI !== NS && !seen.has(k)) { el.remove(); els.delete(k); }
    // 箭頭：畫面外、壓到圖釘或字的不畫；中間夾著沒位置的站那一段不畫（不知道怎麼走）。途中留在線上同一個地方，不沿著線滑
    const heads = new Map();
    out.forEach(({ g, on, off, segs }, j) => {
      if (off || g.gap) return;
      segs.forEach((s, i) => {
        const id = `${g.key}:${i}`, w = Math.max(on ? 8 : zp < 9.5 ? 6.2 : 6.8, (on ? 6.6 : lw0) * 1.2), at = along(s.P);
        if (!held && s.walk && !on && at.len < 60) return;
        const list = held ? (held.heads.get(id) || []).map((t) => headAt(at, t * at.len))
          : marks(s.P, on ? 120 : 96, j % 2 ? 0.34 : 0.66, s.walk ? 34 : zp < 9.5 ? 46 : 30, ([x, y]) => x > view[0] - 60 && x < view[2] + 60 && y > view[1] - 60 && y < view[3] + 60
            && !boxes.some((b) => x > b[0] - 12 && x < b[2] + 12 && y > b[1] - 12 && y < b[3] + 12) && !taken.some((b) => x > b[0] - 3 && x < b[2] + 3 && y > b[1] - 3 && y < b[3] + 3));
        if (!list.length) return;
        heads.set(id, list.map((m) => m[3]));
        put('head', id, list.map((m) => arrow(m, w)).join(''), { fill: g.color, stroke: '#fff', 'stroke-width': 2.2, 'paint-order': 'stroke' }, { 'data-leg': g.key });
      });
    });
    for (const [k, el] of els) if (el.namespaceURI === NS && !has.has(k)) { el.remove(); els.delete(k); }
    L = { ...pl, o, view, taken, heads, pick: pl.pick || (L && L.pick) || new Map() };
    showTag(!!held);
    moveCursor();
  }

  // ---- 點地圖：名牌、線 ----
  // 線與名牌自己不接手指（pointer-events: none），由引擎把「點了地圖哪裡」告訴這裡再判斷：
  // 接了的話，兩指縮放時有一指落在線上，Google 地圖就只收到一指、縮放不動。
  // 去程和回程常走同一條路，手指底下疊著好幾段：先亮最近的那一段，同一個地方再點就換下一段，都亮過了（或點到空白處）回到整天。
  const tried = new Set();
  function tap(x, y) {
    const f = L && frame();
    if (!f) return;
    const p = [x - f.o[0], y - f.o[1]];
    const card = L.pins.find((q) => { const c = q.label && q.label.card && L.pick.get(q.key); return c && p[0] >= c.b[0] && p[0] <= c.b[2] && p[1] >= c.b[1] && p[1] <= c.b[3]; });
    if (card) { zoomTo(card); return; }
    if (!onLeg) return;
    const close = L.out.filter((q) => !q.g.gap).map((q) => ({ k: q.g.key, d: Math.min(...q.segs.map((s) => gapTo(p, s.P))) })).filter((q) => q.d < TAP).sort((a, b) => a.d - b.d).map((q) => q.k);
    if (solo == null || !close.includes(solo)) tried.clear();
    const k = close.find((q) => !tried.has(q)) || null;
    if (k) tried.add(k); else if (solo == null) return;                    // 本來就在整天、也沒點到線：什麼都不動
    onLeg(k);
  }
  if (map.onTap) map.onTap(tap);

  // ---- 一天：編號、住宿；擠在一起的三站以上變成「1–4」 ----
  function groupBy(items, close) {
    const up = items.map((_, i) => i), find = (i) => (up[i] === i ? i : (up[i] = find(up[i]))), g = new Map();
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (Math.hypot(items[i].x - items[j].x, items[i].y - items[j].y) < close) up[find(i)] = find(j);
    items.forEach((it, i) => { const k = find(i); if (!g.has(k)) g.set(k, []); g.get(k).push(it); });
    return [...g.values()];
  }
  const mean = (a, k) => a.reduce((s, q) => s + q[k], 0) / a.length;
  function dayPins(z, px) {
    const items = S.stops.map((s) => { const [x, y] = px(s); return { s, x, y }; }), pins = [];
    for (const g of groupBy(items, z < 16.5 ? 21 : -1)) {
      if (g.length >= 3) {
        const ns = g.map((x) => x.s.n), t = nums(ns), w = Math.max(40, Math.ceil(textW(t, `800 15px ${FONT}`)) + 22);
        pins.push({ key: 'g' + ns.join(','), keys: g.map((x) => x.s.key), type: 'pill', text: t, color: g[0].s.color, x: mean(g, 'x'), y: mean(g, 'y'), w, h: 32, pts: g.map((x) => x.s), days: [g[0].s.d], prio: 6 });
      } else for (const { s, x, y } of g) {
        const r = s.photo ? 42 : 30;
        pins.push({ key: s.key, keys: [s.key], type: 'num', text: String(s.n), color: s.color, photo: s.photo, x, y, w: r, h: r, s, pts: [s], days: [s.d], prio: 5 - s.n / 100, label: nameLabel(s.name) });
      }
    }
    for (const st of S.stays) { const [x, y] = px(st); pins.push({ key: st.key, keys: [st.key], type: 'stay', color: '#37474f', x, y, w: 28, h: 28, days: st.days, prio: 1, label: nameLabel(st.name, true) }); }
    return apart(pins);
  }
  function nameLabel(name, soft = false) {
    const font = `${soft ? 600 : 800} ${soft ? 12 : 14}px ${FONT}`, t = cut(name, font, soft ? 128 : 136);
    return { t, soft, w: Math.ceil(textW(t, font)) + 3, h: soft ? 17 : 20 };
  }
  // 互相推開到不重疊；住宿的圓點與合併的牌子盡量不動
  const HEAVY = { pill: 0.3, base: 0.12 };
  function apart(pins) {
    for (const p of pins) { p.ox = p.x; p.oy = p.y; }
    for (let k = 0; k < 140; k++) {
      let any = false;
      for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) {
        const a = pins[i], b = pins[j], ra = Math.min(a.w, a.h), rb = Math.min(b.w, b.h), need = (ra + rb) / 2 + 2;
        let dx = b.x - a.x, dy = b.y - a.y; const wx = (a.w - ra + b.w - rb) / 2;
        const ex = Math.sign(dx || 1) * Math.max(0, Math.abs(dx) - wx), l = Math.hypot(ex, dy);
        if (l >= need) continue;
        any = true;
        if (l < 0.5) { dx = Math.cos(i * 2.4 + j); dy = Math.sin(i * 2.4 + j); } else { dx = ex / l; dy = dy / l; }
        const s = need - l + 0.4, wa = HEAVY[a.type] || 1, wb = HEAVY[b.type] || 1, t = wa + wb;
        a.x -= (dx * s * wa) / t; a.y -= (dy * s * wa) / t; b.x += (dx * s * wb) / t; b.y += (dy * s * wb) / t;
      }
      for (const p of pins) { p.x += (p.ox - p.x) * 0.03; p.y += (p.oy - p.y) * 0.03; }
      if (!any) break;
    }
    return pins;
  }

  // ---- 整趟：同一帶的站合成一塊，寫第幾天；有住宿的那一塊是白色名牌 ----
  function tripPins(z, px) {
    const items = [...S.stops.map((s) => ({ s, days: [s.d] })), ...S.stays.map((s) => ({ s, stay: true, days: s.days }))].map((it) => { const [x, y] = px(it.s); return { ...it, x, y }; }), pins = [];
    for (const g of groupBy(items, z < 11 ? 27 : 23)) {
      const inns = g.filter((q) => q.stay), stay = inns[0], days = [...new Set(g.flatMap((q) => q.days))].sort((a, b) => a - b), keys = g.map((q) => q.s.key);
      const base = { key: keys.join('+'), keys, days, pts: g.map((q) => q.s), x: stay ? stay.x : mean(g, 'x'), y: stay ? stay.y : mean(g, 'y') }, runs = dayRuns(days);
      if (stay) {
        // 併在一起的有好幾間：只寫其中一間的名字會變成「每一晚都住那裡」，改寫有幾間；放大分開之後各寫各的
        const font = `700 12px ${FONT}`, name = inns.length > 1 ? `${inns.length} 間住宿` : cut(stay.s.name, font, 116), chipsW = runs.reduce((a, [p, q]) => a + (p === q ? 25 : 60), -3);
        pins.push({ ...base, type: 'base', color: '#37474f', w: 18, h: 18, prio: 9, label: { card: true, name, runs, w: Math.ceil(Math.max(chipsW, textW(name, font))) + 17, h: runs.length ? 47 : 26, gap: 5, must: true } });
      } else {
        const only = g.length === 1 ? g[0].s : null, one = days.length === 1, w = one ? 26 : runs.reduce((a, [p, q]) => a + (p === q ? 25 : 60), 3);
        pins.push({ ...base, type: 'days', runs, w, h: one ? 26 : 28, prio: 5, color: only ? only.color : undefined, label: only && z >= 10.5 ? nameLabel(only.name) : null });
      }
    }
    return apart(pins);
  }

  // ---- 元素 ----
  const block = (d) => h('i', { style: `background:${dayHex(d)}` }, String(d));
  const chip = ([a, b]) => (a === b ? [block(a)] : [block(a), h('u', {}, '–'), block(b)]);
  const zoomTo = (p) => map.fit(p.pts.map((q) => ({ lat: q.lat, lng: q.lng })), { pad: [40, 44], max: kind === 'day' ? 16 : 13, nudge });
  const spotsOf = (p) => p.pts.filter((q) => q.id).map((q) => q.id).join(',');
  function pinEl(p) {
    let el = els.get('pin' + p.key);
    if (el && el.shot === p.photo) return el;
    if (el) el.remove();                                                    // 那一站的照片到了：換成照片（編號縮成角上的小牌）
    if (p.type === 'num') {
      el = h('button', { class: 'ra-pin is-num' + (p.photo ? ' has-photo' : ''), type: 'button', style: `--c:${p.color}`, dataset: { spot: p.s.id, n: String(p.s.n) }, 'aria-label': `第 ${p.s.n} 站 ${p.s.name}`, onclick: () => onStop(p.s) },
        p.photo ? h('img', { src: p.photo, alt: '' }) : null, h('b', {}, p.text));
    } else if (p.type === 'pill') {
      el = h('button', { class: 'ra-pin is-pill', type: 'button', style: `--c:${p.color};--w:${p.w}px`, 'aria-label': `第 ${p.text} 站擠在一起，點了放大`, onclick: () => zoomTo(p) }, h('b', {}, p.text));
    } else if (p.type === 'stay') {
      el = h('div', { class: 'ra-pin is-stay', role: 'img', 'aria-label': `住宿 ${p.label ? p.label.t : ''}` }, h('b', {}, '住'));
    } else if (p.type === 'base') {
      el = h('div', { class: 'ra-pin is-base', 'aria-hidden': 'true' }, h('b', {}));
    } else {
      const one = p.days.length === 1;
      el = h('button', { class: 'ra-pin is-days' + (one ? ' is-one' : ''), type: 'button', 'aria-label': `第 ${p.days.join('、')} 天`, onclick: () => (one ? onDay(p.days[0]) : zoomTo(p)) }, ...p.runs.flatMap(chip));
    }
    el.shot = p.photo;
    el.dataset.key = p.key;
    el.dataset.days = p.days.join(',');
    if (p.pts) el.dataset.spots = spotsOf(p);
    els.set('pin' + p.key, el); pinBox.append(el);
    return el;
  }
  function labelEl(p) {
    let el = els.get('txt' + p.key);
    if (el) return el;
    if (p.label.card) {
      el = h('button', { class: 'ra-card', type: 'button', style: `width:${p.label.w}px;height:${p.label.h}px`, 'aria-label': `住 ${p.label.name}${p.days.length ? `，第 ${p.days.join('、')} 天` : ''}，點了放大`, onclick: () => zoomTo(p) },
        h('span', { class: 'ra-card-n' }, p.label.name), p.label.runs.length ? h('span', { class: 'ra-card-d' }, ...p.label.runs.flatMap(chip)) : null);
    } else el = h('span', { class: 'ra-name' + (p.label.soft ? ' is-soft' : '') }, p.label.t);
    el.dataset.key = p.key;
    els.set('txt' + p.key, el); pinBox.append(el);
    return el;
  }

  // ---- 只亮一段時，線上的牌子：怎麼去、約幾分 ----
  function showTag(held = false) {
    const x = solo != null && L && L.out.find((q) => q.g.key === solo), g = x && x.g;
    if (!x || !g.tag || !told) { tag.hidden = true; return; }
    if (tag.dataset.leg !== g.key) {
      tag.dataset.leg = g.key;
      tag.replaceChildren(...(g.tag.img ? [h('img', { src: g.tag.img, alt: '' })] : []), h('span', {}, typeof g.tag.text === 'function' ? g.tag.text() : g.tag.text));
      tag.style.setProperty('--c', g.color);
    }
    tag.hidden = false;
    const at = along(x.segs.flatMap((s) => s.P)), len = at.len, w = tag.offsetWidth || 110, hh = tag.offsetHeight || 34, v = L.view;
    let best = null;
    const tries = held && tagAt && tagAt.leg === g.key ? [tagAt] : [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74].flatMap((t) => [[0, 0, 0], [0, -hh / 2 - 9, 3], [0, hh / 2 + 9, 3], [w / 2 + 12, 0, 3], [-w / 2 - 12, 0, 3]].map(([ox, oy, c]) => ({ leg: g.key, t, ox, oy, c })));
    for (const q of tries) {
      const { t, ox, oy, c } = q, [cx, cy] = at(len * t), b = [cx + ox - w / 2, cy + oy - hh / 2, cx + ox + w / 2, cy + oy + hh / 2];
      let s = c + Math.abs(t - 0.5) * 6 + (len < w + 30 && !ox && !oy ? 30 : 0);
      for (const e of L.boxes) if (hit(b, e, 3)) s += 30;
      for (const e of L.taken) if (hit(b, e, 2)) s += 26;
      if (b[0] < v[0] + 6 || b[1] < v[1] + 6 || b[2] > v[2] - 6 || b[3] > v[3] - 6) s += 50;
      if (!best || s < best.s) best = { s, b, q };
    }
    tagAt = best.q;
    tag.style.transform = `translate(${f1(best.b[0])}px,${f1(best.b[1])}px)`;
  }

  // ---- 回放的游標：移動時沿著那一段走；停在某一站時不蓋住編號，改成那個編號變大加一圈；
  //      輪到沒有位置的站時，淡淡地留在上一站（cur.dim） ----
  function moveCursor() {
    const here = cur && L ? L.pins.find((p) => p.now) : null;
    for (const [k, el] of els) if (k.startsWith('pin')) el.classList.toggle('is-now', !!here && k === 'pin' + here.key);
    if (!cur || !L || here) { cursor.hidden = true; return; }
    if ((cursor.dataset.img || '') !== (cur.img || '')) {                    // 移動中、有選交通方式：換成吉祥物圖示
      cursor.dataset.img = cur.img || '';
      cursor.classList.toggle('is-art', !!cur.img);
      cursor.replaceChildren(...(cur.img ? [h('img', { src: cur.img, alt: '' })] : []));
    }
    cursor.classList.toggle('is-dim', !!cur.dim);
    const pin = cur.stop != null ? L.pins.find((p) => p.keys.includes(cur.stop)) : null;
    const x = cur.leg != null && L.out.find((q) => q.g.key === cur.leg);
    let p;
    if (pin) p = [pin.x, pin.y];
    else if (x) { const at = along(x.segs.flatMap((s) => s.P)); p = at(at.len * cur.t); }
    else { const at = local(L.z), a = at(merc(cur.a.lat, cur.a.lng)), b = cur.b ? at(merc(cur.b.lat, cur.b.lng)) : a, t = cur.t || 0; p = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]; }
    cursor.hidden = false;
    cursor.style.transform = `translate(${f1(p[0])}px,${f1(p[1])}px)`;
  }

  map.onRender(() => draw(false));
  const again = () => draw(true);
  return {
    root, cursor, nudge,
    set(data) { S = { stops: [], stays: [], legs: [], ...data }; twin = twins(S.legs); ref = S.stops[0] || S.stays[0] || null; for (const el of els.values()) el.remove(); els.clear(); L = null; again(); },
    // 沿路的線到了：只換線，不動鏡頭、不重建圖釘
    legs(list) { S.legs = list; twin = twins(list); again(); },
    // 那一站的照片到了
    photo(key, url) { const s = S.stops.find((q) => q.key === key); if (!s || !url) return; s.photo = url; again(); },
    solo(key, withTag = true) {
      told = key != null && withTag;
      if (solo === key) { showTag(); return; }
      solo = key; tag.dataset.leg = ''; again();
    },
    // 畫面上看得出形狀、卻還沒有沿路的線的是哪幾段（畫面上的直線距離 > min px、至少有一部分在畫面裡）
    bare(min = 24) {
      if (!L) return [];
      const [x0, y0, x1, y1] = L.view, at = local(L.z);
      return L.out.filter(({ g }) => {
        if (g.gap || g.segs) return false;
        const a = at(M(g.a)), b = at(M(g.b));
        return Math.hypot(a[0] - b[0], a[1] - b[1]) > min && Math.min(a[0], b[0]) < x1 && Math.max(a[0], b[0]) > x0 && Math.min(a[1], b[1]) < y1 && Math.max(a[1], b[1]) > y0;
      }).map((x) => x.g);
    },
    pick(key) { if (sel === key) return; sel = key; again(); },
    day(d) { if (dayOn === d) return; dayOn = d; again(); },
    // 回放：null＝收起來；{ a, stop }＝停在那一站；{ a, stop, dim:true }＝輪到沒有位置的站；{ leg, a, b, t, img }＝在路上
    at(c) {
      const was = cur; cur = c;
      if ((was && was.stop) !== (c && c.stop) || !!(was && was.dim) !== !!(c && c.dim)) again();   // 換站：站名要讓開變大的編號
      else moveCursor();
    },
    get soloKey() { return solo; },
    layoutInfo: () => L,
  };
}
