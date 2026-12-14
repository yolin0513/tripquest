// 行程圖疊字的排版與檢查（v1.120.0；docs/ART_行程海報生圖流程.md 第 1.1、1.4 節）。
// 純函式：不讀檔、不碰影像，輸入是資料表文字＋版面設定（spec），輸出是 SVG 字串、畫了哪些字、檢查結果。
// 讀檔、合成影像在 scripts/art-poster.mjs；測試在 scripts/artpostertest.mjs（合成資料表，不用真的行程）。
//
// 兩種版面（Yolin 2026-12-12 16:56：兩種都保留；路線一律用粗彩色路，不用細虛線）：
//   map  真實地圖版：路接在地圖上的「點」之間；同一段被好幾天走過時分成並排的車道（每天一條），
//        同一天來回走同一段只畫一條、兩個方向都有箭頭。
//   path 沿路示意版：一條路照天數蛇行，景沿路排（12-12 poster3 的做法）。
//
// v1.120.0（Yolin 2026-12-14 09:30 看過 poster9，原話：「行程表擋到背景圖了，且這個行程表表示方法不好看，我希望照著
//   定案成品那樣做，不用列出每一個行程的時間點、虛線拉出，另外有關旭川的問題可以考慮景點距離遠的一樣拉過去顯示，
//   但像札幌很多點的只要顯示一個點、且不用列出代表的景點名，像定案成品那樣」；定案成品＝11-17 丙版）：
//   1. 行程框照定案成品：每天一個框——上面一個「第 N 天」色塊＋日期，下面站名用「・」接起來，最後一行住宿（小房子）。
//      不列時間、不列交通。框用細虛線拉到那天在路上的編號圈；框放在地圖兩側的空海／留白（量背景時找位置）。
//   2. 路上的點「依地區分群」（取代 v1.119.0 的「每天一個代表點」，那版沒推）：同一個城市、彼此 15 公里內的站與住宿
//      併成一個點；距離遠的（例如當天去旭川）另成一個點。所以一天可以有好幾個點，路依序連。點只畫白色小圓點，
//      旁邊不標名字；每天一個編號圈（只有數字，像定案成品）。
//      分群由生圖的人照公開的大概位置做（App 的文字不帶 Google 座標）：spec.at 寫「名字 → 地圖上的點」，
//      spec.geo 寫「名字 → [緯度, 經度]」時，檢查 H 照 15 公里單一連結重算一次、對不上就擋。
//
// 版面座標（點、框、吉祥物外框）是**看著生出來的背景量的**——生圖不照百分比畫（12-12 三次實測），
// 所以流程是「先生背景 → 量 → 寫 spec → 跑檢查」，不是先定版面再叫生圖照畫。這支不會自己找空位。
//
// 檢查（每一項都有對照組，checkControls() 先跑，沒過就不採信）：
//   A 圖上每段字都在資料表裡；B 表裡要上圖的欄位（標題、目的地、日期、每天的天數與日期、站名、住宿）都畫了；
//   C 標題與框在畫面內、互不重疊；D 框、編號圈不蓋吉祥物；E 路（含半個路寬＋白邊）與虛線不穿過吉祥物；
//   F 路不穿過標題與框、虛線不穿過標題與別天的框；G 編號圈彼此不疊、也不蓋到路上的白點；
//   H 點的分群照 15 公里的規則（有寫 spec.geo 才查）。

export const COLORS = ['#d9534f', '#e08a1e', '#2f9a6a', '#3f6fb5', '#8a5bb5', '#c2577f', '#4f9aa8'];
const INK = '#2f2c2a', SUB = '#6b6258', PAPER = '#fffdf8';
export const FONT = 'Microsoft JhengHei';
// 分群門檻：彼此 15 公里內（單一連結）算同一個點（ART 第 1.4 節）。數字只寫在 js/artprompt.js 一處，App 複製的說明與這裡同一個
import { GROUP_KM } from '../js/artprompt.js';
export { GROUP_KM };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const f1 = (v) => v.toFixed(1);

// ---------- 讀資料表（js/artprompt.js 的 ② 那一塊） ----------
export function parseTable(md) {
  const pick = (k) => md.match(new RegExp(`^${k}：(.+)$`, 'm'))?.[1].trim() || '';
  const t = { title: pick('標題'), dest: pick('目的地'), dates: pick('日期'), days: [] };
  for (const l of md.split(/\r?\n/)) {
    let m;
    if ((m = l.match(/^第 (\d+) 天(?:（(.+)）)?$/))) t.days.push({ n: +m[1], head: l.trim(), date: m[2] || '', spots: [], stay: '' });
    else if (t.days.length && (m = l.match(/^\s+(\d+)\. (.+)$/))) {
      const raw = m[2];
      const leg = raw.match(/（從上一站：(.+)）/)?.[1] || '';
      const [name, time = ''] = raw.replace(/　*（從上一站：.+）/, '').split('　');
      t.days.at(-1).spots.push({ i: +m[1], name: name.trim(), time: time.trim(), leg });
    } else if (t.days.length && (m = l.match(/^\s+住宿：(.+)$/))) t.days.at(-1).stay = m[1].trim();
  }
  return t;
}

// ---------- 字寬（近似：英數半格、其餘一格） ----------
export const em = (s) => [...s].reduce((a, c) => a + (/[\u0000-ÿ]/.test(c) ? 0.56 : 1), 0);
export function wrap(s, size, maxW) {
  const out = []; let cur = '';
  for (const tok of s.split(/(\s+)/)) {
    if (em(cur + tok) * size <= maxW) { cur += tok; continue; }
    if (cur.trim()) out.push(cur.trim());
    cur = tok.trim();
    while (em(cur) * size > maxW) { let k = cur.length; while (k > 1 && em(cur.slice(0, k)) * size > maxW) k--; out.push(cur.slice(0, k)); cur = cur.slice(k); }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
// 站名用「・」接成幾行：名字盡量不拆開；一個名字本身就比一行長才照 wrap 拆。回傳 [[這一行的名字片段…]…]
export function wrapNames(names, size, maxW) {
  const lines = []; let cur = [];
  const w = (arr) => em(arr.join('・') + '・') * size;   // 行尾留一個「・」的位置（下一行還有）
  for (const n of names) {
    if (w([...cur, n]) <= maxW) { cur.push(n); continue; }
    if (cur.length) lines.push(cur);
    cur = [];
    const parts = em(n + '・') * size > maxW ? wrap(n, size, maxW - size) : [n];
    parts.slice(0, -1).forEach((p) => lines.push([p]));
    cur = [parts.at(-1)];
  }
  if (cur.length) lines.push(cur);
  return lines;
}

// ---------- 行程框（定案成品的樣子）：先排內容算高度 ----------
export const CARD_FONT = { HEAD: 16, DATE: 14, NAME: 16, STAY: 15, LINE: 23, PAD: 14 };
export function layoutCard(d, w) {
  const { NAME, STAY, LINE, PAD } = CARD_FONT;
  const rows = [];
  let y = PAD + 28 + 12;   // 「第 N 天」色塊 28 高
  const lines = wrapNames(d.spots.map((s) => s.name), NAME, w - 2 * PAD);
  lines.forEach((ln, j) => { rows.push({ t: 'stops', names: ln, cont: j < lines.length - 1, y: y + 16 }); y += LINE; });
  if (d.stay) {
    y += 4;
    const sl = wrap(d.stay, STAY, w - 2 * PAD - 24);
    sl.forEach((s, j) => { rows.push({ t: 'stay', s, first: j === 0, y: y + 16 }); y += LINE - 2; });
  }
  return { rows, h: y + PAD - 4 };
}

// ---------- 幾何小工具 ----------
const over = (p, q) => p[0] < q[0] + q[2] && q[0] < p[0] + p[2] && p[1] < q[1] + q[3] && q[1] < p[1] + p[3];
const sq = ([x, y], r) => [x - r, y - r, 2 * r, 2 * r];
function lineTo(out, p, q) { const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2)); for (let k = 1; k <= n; k++) out.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]); }
function quad(p, c, q) { const n = Math.max(8, Math.ceil((Math.hypot(c[0] - p[0], c[1] - p[1]) + Math.hypot(q[0] - c[0], q[1] - c[1])) / 2)); const o = [p]; for (let k = 1; k <= n; k++) { const t = k / n; o.push([(1 - t) ** 2 * p[0] + 2 * (1 - t) * t * c[0] + t * t * q[0], (1 - t) ** 2 * p[1] + 2 * (1 - t) * t * c[1] + t * t * q[1]]); } return o; }
const dense = (pts) => { const o = [pts[0]]; for (let i = 1; i < pts.length; i++) lineTo(o, pts[i - 1], pts[i]); return o; };
// 框上離 p 最近的點（p 在框外時就是框邊上的點）
const nearestOnRect = ([x, y, w, h], p) => [Math.min(Math.max(p[0], x), x + w), Math.min(Math.max(p[1], y), y + h)];

// 折點 → 密點（轉彎用圓角）
export function roundPath(points, radius) {
  const out = [points[0]];
  let cur = points[0];
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (i === points.length - 1) { lineTo(out, cur, p); break; }
    const nx = points[i + 1];
    const u = (a, b, r) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); const rr = Math.min(r, L / 2); return [a[0] + (b[0] - a[0]) * rr / L, a[1] + (b[1] - a[1]) * rr / L]; };
    const a = u(p, cur, radius), b = u(p, nx, radius);
    lineTo(out, cur, a);
    out.push(...quad(a, p, b).slice(1));
    cur = b;
  }
  return out;
}
// 沿路示意版：一條蛇行的路，在住宿點切成每天一段
export function snakeDays(points, radius, stays, nDays) {
  const d = roundPath(points, radius);
  const near = (pt) => d.reduce((bi, q, i) => (Math.hypot(q[0] - pt[0], q[1] - pt[1]) < Math.hypot(d[bi][0] - pt[0], d[bi][1] - pt[1]) ? i : bi), 0);
  const cut = [0, ...stays.slice(0, nDays - 1).map(near), d.length - 1];
  return Array.from({ length: nDays }, (_, k) => d.slice(cut[k], cut[k + 1] + 1));
}

// 真實地圖版：每天一串點名 → 每天幾段（每段一串密點）。
// 同一段（不分方向）被幾天走過，就分幾條並排的車道；車道的偏移照「固定的方向」算，所以來回走的那幾段對得齊。
// 同一天來回走同一段，兩趟用同一條車道（重疊成一條，箭頭兩個方向都有）。
export function mapDayLegs(nodes, dayNodes, { bends = {}, lane = 16 } = {}) {
  const key = (a, b) => (a < b ? `${a}>${b}` : `${b}>${a}`);
  const users = new Map();
  dayNodes.forEach((seq, k) => { for (let i = 1; i < seq.length; i++) { const kk = key(seq[i - 1], seq[i]); if (!users.has(kk)) users.set(kk, []); if (!users.get(kk).includes(k)) users.get(kk).push(k); } });
  const legPts = (a, b, k) => {
    const kk = key(a, b), [c0, c1] = kk.split('>');
    const P = nodes[c0], Q = nodes[c1];
    if (!P || !Q) throw new Error(`地圖上沒有這個點：${!P ? c0 : c1}`);
    // bends：這一段（「甲>乙」）要繞的路——一個 [x,y] 是彎的控制點；一串 [[x,y]…] 是要經過的點（圓角接起來）
    //        兩個方向寫哪一個都可以（反方向寫的經過點倒過來用）
    const rv = bends[`${c1}>${c0}`];
    const bd = bends[kk] || (Array.isArray(rv?.[0]) ? [...rv].reverse() : rv);
    const base = Array.isArray(bd?.[0]) ? roundPath([P, ...bd, Q], 40) : quad(P, bd || [(P[0] + Q[0]) / 2, (P[1] + Q[1]) / 2], Q);
    const us = users.get(kk), off = (us.indexOf(k) - (us.length - 1) / 2) * lane;
    const pts = base.map((p, i) => {
      const a = base[Math.max(0, i - 1)], b = base[Math.min(base.length - 1, i + 1)];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [p[0] - (b[1] - a[1]) / L * off, p[1] + (b[0] - a[0]) / L * off];
    });
    return c0 === a ? pts : pts.reverse();
  };
  return dayNodes.map((seq, k) => {
    const legs = [];
    for (let i = 1; i < seq.length; i++) legs.push(legPts(seq[i - 1], seq[i], k));
    return legs;
  });
}
export function mapDays(nodes, dayNodes, opt) { return mapDayLegs(nodes, dayNodes, opt).map((legs) => legs.flat()); }

// ---------- 依地區分群（第 1.4 節） ----------
export function kmBetween([la1, lo1], [la2, lo2]) {
  const r = Math.PI / 180, dLa = (la2 - la1) * r, dLo = (lo2 - lo1) * r;
  const x = Math.sin(dLa / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLo / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}
// 單一連結：彼此 km 公里內的連起來，連得到的都是同一群（甲近乙、乙近丙 → 甲乙丙同一群）。回傳 [[名字…]…]
export function geoGroups(geo, km = GROUP_KM) {
  const names = Object.keys(geo), seen = new Set(), out = [];
  for (const n of names) {
    if (seen.has(n)) continue;
    const g = [n]; seen.add(n);
    for (let i = 0; i < g.length; i++) for (const m of names) if (!seen.has(m) && kmBetween(geo[g[i]], geo[m]) <= km) { seen.add(m); g.push(m); }
    out.push(g);
  }
  return out;
}
// H：spec.at（名字 → 點）跟 geo 照門檻算出來的分群要一模一樣。回傳問題（空陣列＝對得上）
export function checkGroups(at, geo, km = GROUP_KM) {
  const o = [];
  for (const n of Object.keys(at)) if (!geo[n]) o.push(`沒有位置：${n}`);
  for (const g of geoGroups(Object.fromEntries(Object.keys(at).filter((n) => geo[n]).map((n) => [n, geo[n]])), km)) {
    const ks = [...new Set(g.map((n) => at[n]))];
    if (ks.length > 1) o.push(`${km} 公里內卻分成不同點：${g.join('、')}`);
  }
  const byKey = new Map();
  for (const [n, k] of Object.entries(at)) if (geo[n]) { if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(n); }
  for (const [k, ns] of byKey) if (geoGroups(Object.fromEntries(ns.map((n) => [n, geo[n]])), km).length > 1) o.push(`點「${k}」裡有相距超過 ${km} 公里的：${ns.join('、')}`);
  return o;
}
// 每天走哪幾個點：從前一天結束的點出發（前一晚的住宿；沒住宿就是前一天最後一站）→ 每一站 → 當晚住宿；
// 相鄰重複的併掉（札幌市內好幾站 → 一個點）。第 1 天從第 1 站出發。回傳 { seqs: [[點…]…], missing: [名字…] }
export function dayRoutes(t, at) {
  const missing = [];
  const keyOf = (n) => { if (!at[n]) { if (!missing.includes(n)) missing.push(n); return null; } return at[n]; };
  let prev = null;
  const seqs = t.days.map((d) => {
    const raw = [prev, ...d.spots.map((s) => keyOf(s.name)), d.stay ? keyOf(d.stay) : null].filter(Boolean);
    const seq = raw.filter((k, i) => i === 0 || k !== raw[i - 1]);
    prev = seq.at(-1) || prev;
    return seq;
  });
  return { seqs, missing };
}

// ---------- 檢查（純函式；每一項配一個對照組在 checkControls） ----------
export function checkTextsInTable(drawn, md) {         // A
  const flat = md.replace(/\s+/g, '');
  const ok = (s) => flat.includes(s.replace(/\s+/g, ''));
  return drawn.filter((s) => !s.split('　').every(ok));
}
export function needFields(t) {
  return [t.title, t.dest, t.dates, ...t.days.flatMap((d) => [`第 ${d.n} 天`, d.date, d.stay, ...d.spots.map((s) => s.name)])].filter(Boolean);
}
export function checkFieldsDrawn(drawn, t) {          // B
  const hay = drawn.join('').replace(/\s+/g, '');   // 接起來比：框裡換行拆開的名字（兩行各一段）也算畫了
  return needFields(t).filter((n) => !hay.includes(n.replace(/\s+/g, '')));
}
export function checkBoxes(rects, W, H) {              // C
  const o = [];
  rects.forEach((p, i) => {
    if (p[0] < 0 || p[1] < 0 || p[0] + p[2] > W || p[1] + p[3] > H) o.push(`出界 ${i}`);
    rects.forEach((q, j) => { if (j > i && over(p, q)) o.push(`${i}×${j}`); });
  });
  return o;
}
export function checkCover(mascots, rects, rectNames) {   // D
  const o = [];
  for (const [n, m] of Object.entries(mascots)) rects.forEach((r, j) => { if (over(m, r)) o.push(`${n}×${rectNames[j]}`); });
  return o;
}
export function checkPathHits(pts, boxes, names, pad) {   // E、F
  const o = new Set();
  for (const p of pts) boxes.forEach((m, i) => { if (over(m, sq(p, pad))) o.add(names[i]); });
  return [...o];
}
export function checkMarks(marks) {                    // G：marks = [{ name, box }]
  const o = [];
  marks.forEach((a, i) => marks.forEach((b, j) => { if (j > i && over(a.box, b.box)) o.push(`${a.name}×${b.name}`); }));
  return o;
}
// 對照組：每一項各一個一定要抓到的、一個一定要放行的。回傳沒過的那幾項名字（空陣列＝全過）
export function checkControls() {
  const bad = [];
  const md = '標題：合成\n第 1 天（2031-01-01）\n  1. 合成甲站　09:00\n  住宿：合成旅館\n';
  const t = parseTable(md);
  if (checkTextsInTable(['合成甲站', '表裡沒有'], md).join() !== '表裡沒有') bad.push('A');
  const allB = ['合成', '第 1 天', '2031-01-01', '合成甲站', '合成旅館'];
  if (checkFieldsDrawn(allB.slice(0, 4), t).join() !== '合成旅館' || checkFieldsDrawn(allB, t).length) bad.push('B');
  if (checkBoxes([[0, 0, 10, 10], [5, 5, 10, 10]], 100, 100).length !== 1 || checkBoxes([[0, 0, 10, 10], [20, 0, 10, 10]], 100, 100).length || checkBoxes([[95, 0, 10, 10]], 100, 100).length !== 1) bad.push('C');
  if (checkCover({ 甲: [0, 0, 10, 10] }, [[5, 5, 10, 10]], ['框']).length !== 1 || checkCover({ 甲: [0, 0, 10, 10] }, [[20, 20, 10, 10]], ['框']).length) bad.push('D');
  if (checkPathHits([[50, 50]], [[59, 40, 10, 10]], ['對照'], 10).length !== 1 || checkPathHits([[50, 50]], [[61, 40, 10, 10]], ['對照'], 10).length) bad.push('EF');
  if (checkMarks([{ name: '甲', box: [0, 0, 10, 10] }, { name: '乙', box: [8, 8, 10, 10] }]).length !== 1 || checkMarks([{ name: '甲', box: [0, 0, 10, 10] }, { name: '乙', box: [12, 0, 10, 10] }]).length) bad.push('G');
  // H：甲乙相距約 11 公里（同一群）、丙離甲乙約 140 公里（另一群）
  const geo = { 甲: [43.0, 141.0], 乙: [43.1, 141.0], 丙: [44.0, 142.0] };
  if (checkGroups({ 甲: 'x', 乙: 'x', 丙: 'y' }, geo).length || !checkGroups({ 甲: 'x', 乙: 'y', 丙: 'y' }, geo).length || !checkGroups({ 甲: 'x', 乙: 'x', 丙: 'x' }, geo).length) bad.push('H');
  return bad;
}

// ---------- 組圖 ----------
// spec：見 docs/ART_行程海報生圖流程.md 第 1.4 節。回傳 { svg, drawn, report: [行], ok }
export function buildPoster(md, spec) {
  const t = parseTable(md);
  const W = spec.size?.[0] || 1024, H = spec.size?.[1] || 1536;
  const ROAD = spec.road || 14, BR = spec.badgeR || 15, DOT = 6;
  const report = [];
  const fail = (m) => { throw new Error(m); };
  if (!t.title || !t.days.length || t.days.some((d) => !d.spots.length)) fail('資料表讀不全（標題、每天至少一站）');
  if ((spec.cards || []).length !== t.days.length) fail(`框的位置 ${spec.cards?.length || 0} 個，資料表 ${t.days.length} 天`);
  const COL = t.days.map((_, k) => COLORS[k % COLORS.length]);
  const drawn = [];
  const text = (x, y, s, size, { w = 400, fill = INK, anchor = 'start', mark = s } = {}) => { drawn.push(...[].concat(mark)); return `<text x="${f1(x)}" y="${f1(y)}" font-family="${FONT}" font-weight="${w}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`; };

  // 路線：每天幾段（每段一串密點）、路上的白點、每天的編號圈
  let dayLegs, dots = [], seqs = null;
  if (spec.mode === 'map') {
    const at = spec.at || {};
    const r = dayRoutes(t, at);
    if (r.missing.length) fail(`這幾個名字沒有對到地圖上的點（spec.at）：${r.missing.join('、')}`);
    for (const k of new Set(Object.values(at))) if (!spec.nodes?.[k]) fail(`地圖上沒有這個點（spec.nodes）：${k}`);
    seqs = r.seqs;
    dayLegs = mapDayLegs(spec.nodes, seqs, { bends: spec.bends, lane: ROAD + 3 });
    dots = [...new Set(seqs.flat())].map((k) => ({ k, p: spec.nodes[k] }));
  } else if (spec.mode === 'path') {
    dayLegs = snakeDays(spec.snake.points, spec.snake.radius || 70, spec.snake.stays, t.days.length).map((p) => [p]);
  } else fail('mode 要是 map（真實地圖版）或 path（沿路示意版）');
  const dayPts = dayLegs.map((legs) => legs.flat());
  // 編號圈：預設放在那天最長那段的中間；那天沒移動就放在那天的點上。spec.badges 逐天改（null＝照預設）
  const badges = t.days.map((_, k) => {
    if (spec.badges?.[k]) return spec.badges[k];
    const legs = dayLegs[k];
    if (legs.length) { const L = legs.reduce((a, b) => (b.length > a.length ? b : a)); return L[Math.floor(L.length / 2)]; }
    return seqs?.[k]?.length ? spec.nodes[seqs[k][0]] : null;
  });

  let svg = '';
  // 標題
  const [tx, ty, tw, th] = spec.title;
  svg += `<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="24" fill="${PAPER}" fill-opacity="0.94" stroke="#c9b9a3" stroke-width="2.5"/>`;
  svg += text(tx + tw / 2, ty + th * 0.58, t.title, Math.round(th * 0.44), { w: 800, anchor: 'middle' });
  svg += `<rect x="${tx + tw * 0.1}" y="${ty + th * 0.67}" width="${tw * 0.8}" height="${th * 0.25}" rx="${th * 0.125}" fill="#efe4cf"/>`;
  svg += text(tx + tw / 2, ty + th * 0.85, [t.dest, t.dates].filter(Boolean).join('　'), Math.round(th * 0.15), { fill: '#5b4a36', w: 600, anchor: 'middle' });

  // 框的位置（高度照內容算）
  const cards = t.days.map((d, k) => {
    const [x, top, w, bot] = spec.cards[k];
    const L = layoutCard(d, w);
    return { x, y: top || bot - L.h, w, h: L.h, rows: L.rows };
  });
  const cardRect = (c) => [c.x, c.y, c.w, c.h];
  // 虛線：框邊（離第一個轉折點或編號圈最近的那一點）→（spec.leaders 的轉折點，一個或一串）→ 編號圈。轉折點像定案成品那樣讓線先直走再斜下
  const leaders = cards.map((c, k) => {
    const b = badges[k];
    if (!b) return null;
    const lv = spec.leaders?.[k], via = !lv ? [] : Array.isArray(lv[0]) ? lv : [lv];   // 一個 [x,y] 或一串 [[x,y]…]
    const start = nearestOnRect(cardRect(c), via[0] || b);
    const end = [...via, b];
    const last = via.length ? via.at(-1) : start, L = Math.hypot(b[0] - last[0], b[1] - last[1]) || 1;
    end[end.length - 1] = [b[0] - (b[0] - last[0]) / L * (BR + 2), b[1] - (b[1] - last[1]) / L * (BR + 2)];   // 停在圈外
    return [start, ...end];
  });

  // 路：先畫全部的白邊，再畫每天的色帶、白色中線虛線、箭頭
  const pl = (pts) => pts.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ');
  for (const pts of dayPts) if (pts.length) svg += `<polyline points="${pl(pts)}" fill="none" stroke="#fff" stroke-width="${ROAD + 7}" stroke-linecap="round" stroke-linejoin="round" opacity="0.92"/>`;
  dayPts.forEach((pts, k) => {
    if (!pts.length) return;
    svg += `<polyline points="${pl(pts)}" fill="none" stroke="${COL[k]}" stroke-width="${ROAD}" stroke-linecap="round" stroke-linejoin="round" opacity="0.95"/>`;
    svg += `<polyline points="${pl(pts)}" fill="none" stroke="#fff" stroke-width="${Math.max(1.6, ROAD * 0.13)}" stroke-dasharray="${ROAD * 0.7} ${ROAD * 0.55}" stroke-linejoin="round"/>`;
    const n = pts.length, every = Math.max(1, Math.round(n / Math.max(2, Math.round(n / 110))));
    const arrowAt = [];   // 同一天來回走同一條車道時，兩個方向的箭頭會疊成「X」：離已畫的箭頭太近就不畫
    for (let i = Math.floor(every / 2); i < n - 3; i += every) {
      const p = pts[i], q = pts[Math.min(i + 3, n - 1)];
      if (arrowAt.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < ROAD * 2.5)) continue;
      if (badges[k] && Math.hypot(badges[k][0] - p[0], badges[k][1] - p[1]) < BR + ROAD) continue;   // 編號圈底下不畫
      arrowAt.push(p);
      const ang = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI, a = ROAD * 0.36;
      svg += `<path data-mark="arrow${k}" transform="translate(${f1(p[0])} ${f1(p[1])}) rotate(${f1(ang)})" d="M${-a} ${-a} L${a * 0.7} 0 L${-a} ${a}" fill="none" stroke="#fff" stroke-width="${Math.max(2, ROAD * 0.17)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  });
  // 虛線（框 → 編號圈），畫在框底下
  leaders.forEach((l, k) => { if (l) svg += `<polyline data-mark="leader${k}" points="${pl(l)}" fill="none" stroke="${COL[k]}" stroke-width="2" stroke-dasharray="6 5" stroke-linejoin="round" opacity="0.9"/>`; });
  // 路上的點：白色小圓點，不標名字
  for (const d of dots) svg += `<circle data-mark="dot" cx="${f1(d.p[0])}" cy="${f1(d.p[1])}" r="${DOT}" fill="#fff" stroke="#7d746a" stroke-width="2.5"/>`;
  // 編號圈：只有數字（像定案成品）
  badges.forEach((b, k) => {
    if (!b) return;
    const [x, y] = b;
    svg += `<circle data-mark="badge${k}" cx="${f1(x)}" cy="${f1(y)}" r="${BR + 2.5}" fill="#fff"/><circle cx="${f1(x)}" cy="${f1(y)}" r="${BR}" fill="${COL[k]}"/>`;
    svg += text(x, y + BR * 0.4, String(t.days[k].n), Math.round(BR * 1.15), { w: 800, fill: '#fff', anchor: 'middle' });
  });
  // 框
  const { HEAD, DATE, NAME, STAY, PAD } = CARD_FONT;
  cards.forEach((c, k) => {
    const d = t.days[k], col = COL[k];
    let s = `<rect data-mark="card${k}" x="${c.x}" y="${f1(c.y)}" width="${c.w}" height="${f1(c.h)}" rx="14" fill="${PAPER}" fill-opacity="0.97" stroke="${col}" stroke-width="2.5"/>`;
    const head = `第 ${d.n} 天`, hw = em(head) * HEAD + 26;
    s += `<rect x="${c.x + PAD}" y="${f1(c.y + PAD)}" width="${f1(hw)}" height="28" rx="14" fill="${col}"/>`;
    s += text(c.x + PAD + hw / 2, c.y + PAD + 20, head, HEAD, { w: 700, fill: '#fff', anchor: 'middle' });
    if (d.date) s += text(c.x + PAD + hw + 10, c.y + PAD + 19, d.date, DATE, { fill: SUB });
    for (const r of c.rows) {
      const cy = c.y + r.y;
      if (r.t === 'stops') s += text(c.x + PAD, cy, r.names.join('・') + (r.cont ? '・' : ''), NAME, { w: 600, mark: r.names });
      if (r.t === 'stay') {
        if (r.first) s += `<path data-mark="house" d="M${c.x + PAD + 1} ${f1(cy + 1)} V${f1(cy - 8)} L${c.x + PAD + 8} ${f1(cy - 14)} L${c.x + PAD + 15} ${f1(cy - 8)} V${f1(cy + 1)} Z" fill="${col}"/>`;
        s += text(c.x + PAD + 24, cy, r.s, STAY, { w: 700, fill: col });
      }
    }
    svg += s;
  });

  // ---------- 檢查 ----------
  const ctl = checkControls();   // 對照組沒過：檢查不可信，ok 一律 false（不丟例外，讓報告照樣印出來）
  const rects = [spec.title, ...cards.map(cardRect)];
  const rectNames = ['標題', ...cards.map((_, k) => `框${k + 1}`)];
  const bIdx = badges.map((b, k) => (b ? k : -1)).filter((k) => k >= 0);
  const badgeBoxes = bIdx.map((k) => sq(badges[k], BR + 2.5)), badgeNames = bIdx.map((k) => `編號${k + 1}`);
  const pad = ROAD / 2 + 3.5;
  const allPts = dayPts.flat();
  const mascots = spec.mascots || {};
  // 虛線：不穿過吉祥物；不穿過標題與「別天」的框（自己那天的框是起點）
  const leaderHitsMascot = [], leaderHitsBox = [];
  leaders.forEach((l, k) => {
    if (!l) return;
    const pts = dense(l);
    leaderHitsMascot.push(...checkPathHits(pts, Object.values(mascots), Object.keys(mascots), 2).map((n) => `虛線${k + 1}×${n}`));
    const others = rects.map((r, i) => (i === k + 1 ? null : r));
    leaderHitsBox.push(...checkPathHits(pts.slice(2), others.filter(Boolean), rectNames.filter((_, i) => others[i]), 1).map((n) => `虛線${k + 1}×${n}`));
  });
  const res = {
    A: checkTextsInTable(drawn, md),
    B: checkFieldsDrawn(drawn, t),
    C: checkBoxes(rects, W, H),
    D: checkCover(mascots, [...rects, ...badgeBoxes], [...rectNames, ...badgeNames]),
    E: [...checkPathHits(allPts, Object.values(mascots), Object.keys(mascots), pad), ...leaderHitsMascot],
    F: [...checkPathHits(allPts, rects, rectNames, pad), ...leaderHitsBox],
    G: checkMarks([...badgeBoxes.map((box, i) => ({ name: badgeNames[i], box })), ...dots.map((d) => ({ name: `點${d.k}`, box: sq(d.p, DOT + 1) }))]),
    H: spec.mode === 'map' && spec.geo ? checkGroups(spec.at || {}, spec.geo) : [],
  };
  if (seqs) report.push(`路上的點（依地區分群，相鄰重複的併掉）：${seqs.map((s, k) => `第 ${k + 1} 天 ${s.join('→')}`).join('；')}`);
  report.push(ctl.length ? `✗ 對照組沒過：${ctl.join('、')}——檢查不可信，不出圖` : '對照組：A B C D E F G H 都抓得到、也都放行得了');
  report.push(`A 畫了 ${drawn.length} 段字，表裡找不到的 ${res.A.length}：${JSON.stringify(res.A)}`);
  report.push(`B 表裡要上圖的 ${needFields(t).length} 項（不含時間與交通），沒畫到的 ${res.B.length}：${JSON.stringify(res.B)}`);
  report.push(`C 標題＋框 ${rects.length} 個（框高 ${cards.map((c) => Math.round(c.h)).join('/')}），出界或重疊：${JSON.stringify(res.C)}`);
  report.push(`D 吉祥物 ${Object.keys(mascots).length} 隻 × 框、編號圈，蓋到的：${JSON.stringify(res.D)}`);
  report.push(`E 路 ${allPts.length} 點＋虛線 ${leaders.filter(Boolean).length} 條 × 吉祥物，穿過的：${JSON.stringify(res.E)}`);
  report.push(`F 路 × 標題與框、虛線 × 標題與別天的框，穿過的：${JSON.stringify(res.F)}`);
  report.push(`G 編號圈 ${badgeBoxes.length} 個、白點 ${dots.length} 個，彼此疊到的：${JSON.stringify(res.G)}`);
  report.push(spec.mode === 'map' ? (spec.geo ? `H 分群（${GROUP_KM} 公里）${Object.keys(spec.at || {}).length} 個名字，對不上的：${JSON.stringify(res.H)}` : 'H 沒寫 spec.geo：分群沒有查（照第 1.4 節，交付的圖要寫）') : 'H 沿路示意版不查');
  const ok = !ctl.length && Object.values(res).every((v) => !v.length);
  return { svg, drawn, report, ok, res, W, H, cards, dayPts, badges, leaders, seqs };
}

// ---------- 沿路示意版的版面示意圖（給生圖當第三張參考；無字、只有色塊） ----------
// 淺藍＝天空；綠＝只在這裡畫景與吉祥物；灰＝之後疊路（保持平坦雪地）；米白＝之後放框；深綠＝底部風景帶
export function guideSvg({ size = [1024, 1536], sky, bottom, pockets, road }) {
  const [W, H] = size;
  let s = `<rect width="${W}" height="${H}" fill="#fbf8f1"/><rect width="${W}" height="${sky}" fill="#cfe4f2"/><rect y="${bottom}" width="${W}" height="${H - bottom}" fill="#6f9c78"/>`;
  for (const p of pockets) s += `<rect x="${p[0]}" y="${p[1]}" width="${p[2]}" height="${p[3]}" rx="28" fill="#9fd19a"/>`;
  if (road) s += `<polyline points="${road.points.map((p) => p.join(',')).join(' ')}" fill="none" stroke="#b9b9b9" stroke-width="${road.width}" stroke-linejoin="round" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${s}</svg>`;
}
