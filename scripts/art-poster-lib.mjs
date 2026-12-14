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
// v1.121.0 加：C 也擋框頭放不下（日期連下一行都放不下）與資訊區超出框邊；I 資訊區（美食、天氣）委託資料的每一段都畫了；
//   J 美食小圖不出界、不蓋框、不疊吉祥物、彼此不疊；合併框（spec.groups）的分組要照順序把每天分一次（不對就停下，不出圖）。
//   對照組項目列在 CONTROL_ITEMS，報告照它印（artpostertest PT01 對過：清單跟 checkControls 裡的項目一一對上）。

// v1.121.0：12 個顏色（10 天以上的行程每天、或合併框每組一個，都分得出來；artpostertest PT13 量兩兩的色差）
export const COLORS = ['#d9534f', '#e08a1e', '#2f9a6a', '#3f6fb5', '#8a5bb5', '#c2577f', '#4f9aa8', '#8b5e3c', '#b8961a', '#6f9e2e', '#5a6b7d', '#b0399a'];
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
// 框頭：「第 N 天」（合併框是「第 a～b 天」）色塊＋日期（合併框是日期區間）
export const cardHead = (d) => (d.a && d.a !== d.b ? `第 ${d.a.n}～${d.b.n} 天` : `第 ${(d.a || d).n} 天`);
export const cardDate = (d) => (d.a && d.a !== d.b ? [d.a.date, d.b.date].filter(Boolean).join('～') : (d.a || d).date || '');
// 站名的共同前綴（v1.121.0）：連續兩個以上的站名開頭是同一個詞（以空白隔開，例如「某渡假村 A」「某渡假村 B」），
// 第二個起只寫前綴後面那段；第一個照寫全名。名字本身不改（mark 照記全名，A 用畫出來的那段比、B 用全名比）。
export function shortNames(names) {
  const head = (n) => (/^(\S+)\s+\S/.test(n) ? n.split(/\s+/)[0] : null);
  return names.map((n, i) => {
    const h = head(n);
    if (!h || i === 0 || head(names[i - 1]) !== h) return { show: n, full: n };
    return { show: n.slice(n.indexOf(h) + h.length).trim(), full: n };
  });
}
export function layoutCard(d, w) {
  const { HEAD, DATE, NAME, STAY, LINE, PAD } = CARD_FONT;
  const rows = [];
  const inner = w - 2 * PAD;
  // 框頭放不下日期（色塊＋10＋日期 > 框內寬）就把日期放到色塊下面一行；那一行還是放不下，headOver 記下來給檢查 C 擋
  const hw = em(cardHead(d)) * HEAD + 26, dw = em(cardDate(d)) * DATE;
  const dateBelow = !!cardDate(d) && hw + 10 + dw > inner;
  const headOver = hw > inner || (dateBelow && dw > inner);
  let y = PAD + 28 + 12 + (dateBelow ? 20 : 0);   // 「第 N 天」色塊 28 高；日期在下一行就多 20
  const items = shortNames(d.spots.map((s) => s.name));
  const lines = wrapNames(items.map((it) => it.show), NAME, inner);
  let at = 0, rem = null;   // 這一行的片段對回哪一個站名（名字太長被拆成兩行時，兩段都記同一個全名）
  lines.forEach((ln, j) => {
    const full = ln.map((piece) => {
      const it = items[Math.min(at, items.length - 1)];
      rem = (rem ?? it.show).replace(/^\s+/, '');
      rem = rem.startsWith(piece) ? rem.slice(piece.length).trim() : '';
      if (!rem) { at++; rem = null; }
      return it.full;
    });
    rows.push({ t: 'stops', names: ln, full, cont: j < lines.length - 1, y: y + 16 });
    y += LINE;
  });
  if (d.stay) {
    y += 4;
    const sl = wrap(d.stay, STAY, inner - 24);
    sl.forEach((s, j) => { rows.push({ t: 'stay', s, first: j === 0, y: y + 16 }); y += LINE - 2; });
  }
  const widest = Math.max(...rows.map((r) => (r.t === 'stops' ? em(r.names.join('・') + (r.cont ? '・' : '')) * NAME : em(r.s) * STAY + 24)), 0);
  // short：前綴省略的站（全名、畫出來的那段、前綴）。B 照全名查時，要畫出來的那段＋同一框裡畫了全名的前一站，才算畫了
  const short = items.map((it, i) => (it.show !== it.full ? { full: it.full, show: it.show, prev: items[i - 1].full } : null)).filter(Boolean);
  return { rows, h: y + PAD - 4, dateBelow, headOver, overflow: widest > inner + 0.5, short };
}

// 合併框（v1.121.0；Yolin 2026-12-14 看過 poster11a、11c 選 B「連住同一地的幾天合成一個框」）：
// 連續幾天當晚住同一間（住宿名一樣）就併成一組；當晚沒寫住宿的那天，結束的地方跟前一組的住宿是同一個點（spec.at）就併進前一組，
// 不然自己一組。回傳 [[第幾天(0 起)…]…]
export function stayGroups(t, at = {}) {
  const out = [];
  let prevStay = null;
  t.days.forEach((d, k) => {
    const g = out.at(-1);
    if (d.stay) {
      if (g && prevStay === d.stay) g.push(k); else out.push([k]);
      prevStay = d.stay;
      return;
    }
    const end = d.spots.at(-1)?.name;
    if (g && prevStay && end && at[end] && at[end] === at[prevStay]) g.push(k);
    else { out.push([k]); prevStay = null; }
  });
  return out;
}
// groups 要剛好照順序把每一天分一次。回傳問題（空陣列＝對）
export function checkGroupsShape(groups, nDays) {
  const flat = groups.flat();
  const o = [];
  if (flat.length !== nDays || flat.some((k, i) => k !== i)) o.push(`groups 要照順序把第 1～${nDays} 天各分一次：${JSON.stringify(groups.map((g) => g.map((k) => k + 1)))}`);
  if (groups.some((g) => !g.length)) o.push('groups 有空的一組');
  return o;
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
// groups（合併框）有給時：每一組只要求頭尾兩天的「第 N 天」與日期（中間那幾天包在「第 a～b 天」與日期區間裡），站名與住宿照舊每一個都要
export function needFields(t, groups) {
  const ends = groups ? groups.flatMap((g) => [...new Set([g[0], g.at(-1)])]) : t.days.map((_, k) => k);
  return [...new Set([t.title, t.dest, t.dates, ...ends.flatMap((k) => [`第 ${t.days[k].n} 天`, t.days[k].date]), ...t.days.flatMap((d) => [d.stay, ...d.spots.map((s) => s.name)])].filter(Boolean))];
}
export function checkFieldsDrawn(drawn, t, groups) {          // B
  const hay = drawn.join('').replace(/\s+/g, '');   // 接起來比：框裡換行拆開的名字（兩行各一段）也算畫了
  return needFields(t, groups).filter((n) => !hay.includes(n.replace(/\s+/g, '')));
}
// 前綴省略的站算不算畫了：畫出來的那段有畫、而且同一框的前一站（全名或也是省略的）算畫了。回傳算畫了的全名
export function shortDrawn(short, drawn) {
  const ok = new Set(drawn);
  const out = [];
  for (const s of short) if (ok.has(s.show) && ok.has(s.prev)) { ok.add(s.full); out.push(s.full); }
  return out;
}
// 資訊區：每一段內容都畫了（I）。sections 是委託資料帶進來的原文
export function checkInfoDrawn(sections, infoDrawn) {
  const need = sections.flatMap((s) => [s.title, s.note, ...(s.rows || []).flatMap((r) => (Array.isArray(r) ? r : [r]))]).filter(Boolean);
  const hay = infoDrawn.join('').replace(/\s+/g, '');
  return need.filter((n) => !hay.includes(n.replace(/\s+/g, '')));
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
// J：美食小圖 stickers＝[{ name, box }]，不出界、不蓋標題／框／資訊區（rects）、不疊背景吉祥物、彼此不疊
export function checkStickers(stickers, mascots, rects, rectNames, W, H) {
  const o = [];
  stickers.forEach((s, i) => {
    const p = s.box;
    if (p[0] < 0 || p[1] < 0 || p[0] + p[2] > W || p[1] + p[3] > H) o.push(`${s.name} 出界`);
    rects.forEach((r, j) => { if (over(p, r)) o.push(`${s.name}×${rectNames[j]}`); });
    for (const [n, m] of Object.entries(mascots)) if (over(p, m)) o.push(`${s.name}×${n}`);
    stickers.forEach((q, j) => { if (j > i && over(p, q.box)) o.push(`${s.name}×${q.name}`); });
  });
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
  // J：疊到框、疊到吉祥物、兩張互疊、出界各要抓到 1 件；分開放要放行
  const st = (x, y) => ({ name: `圖${x}`, box: [x, y, 10, 10] });
  const jOk = checkStickers([st(0, 0)], { 甲: [50, 50, 10, 10] }, [[30, 0, 10, 10]], ['框'], 100, 100).length === 0;
  const jHit = [checkStickers([st(25, 0)], {}, [[30, 0, 10, 10]], ['框'], 100, 100), checkStickers([st(45, 45)], { 甲: [50, 50, 10, 10] }, [], [], 100, 100),
    checkStickers([st(0, 0), st(5, 5)], {}, [], [], 100, 100), checkStickers([st(95, 0)], {}, [], [], 100, 100)].every((r) => r.length === 1);
  if (!jOk || !jHit) bad.push('J');
  // v1.121.0 補：I（資訊區每段都畫了：標題、註、陣列列的兩欄、字串列各漏一段都要抓到；全畫要放行）
  const sec = [{ title: '合成甲', note: '合成乙', rows: [['合成丙', '合成丁'], '合成戊'] }];
  const full = ['合成甲', '合成乙', '合成丙', '合成丁', '合成戊'];
  const iHit = full.every((miss) => checkInfoDrawn(sec, full.filter((x) => x !== miss)).join() === miss);
  if (!iHit || checkInfoDrawn(sec, full).length) bad.push('I');
  // 合併框（M）：連住同一間的兩天併一組、換住宿另起一組；分組漏一天要擋、照順序分好的要放行
  const tm = parseTable('標題：合成\n第 1 天\n  1. 合成甲站\n  住宿：合成甲館\n第 2 天\n  1. 合成乙站\n  住宿：合成甲館\n第 3 天\n  1. 合成丙站\n  住宿：合成乙館\n');
  if (JSON.stringify(stayGroups(tm)) !== '[[0,1],[2]]' || !checkGroupsShape([[0], [2]], 3).length || checkGroupsShape([[0, 1], [2]], 3).length) bad.push('M');
  // 框頭（算進 C）：窄框放不下「第 a～b 天」與日期要記下來、寬框放行
  const hd = { a: { n: 1, date: '2031-01-01' }, b: { n: 3, date: '2031-01-03' }, spots: [{ name: '合成甲站' }] };
  if (!layoutCard(hd, 150).headOver || layoutCard(hd, 400).headOver) bad.push('C框頭');   // 150：色塊放得下、日期連下一行都放不下
  return bad;
}
// 對照組有跑的項目（報告照這張印，不手寫字串；checkControls 裡每一項各有一段）
export const CONTROL_ITEMS = ['A', 'B', 'C', 'C框頭', 'D', 'EF', 'G', 'H', 'I', 'J', 'M'];

// ---------- 組圖 ----------
// spec：見 docs/ART_行程海報生圖流程.md 第 1.4 節。回傳 { svg, drawn, report: [行], ok }
export function buildPoster(md, spec) {
  const t = parseTable(md);
  const W = spec.size?.[0] || 1024, H = spec.size?.[1] || 1536;
  const ROAD = spec.road || 14, BR = spec.badgeR || 15, DOT = 6;
  const report = [];
  const fail = (m) => { throw new Error(m); };
  if (!t.title || !t.days.length || t.days.some((d) => !d.spots.length)) fail('資料表讀不全（標題、每天至少一站）');
  // 合併框（v1.121.0）：spec.groups＝"auto"（照住宿自動併，stayGroups）或 [[第幾天(0 起)…]…]；不寫＝一天一框（v1.120.0 的樣子）
  const merged = !!spec.groups;
  const G = spec.groups === 'auto' ? stayGroups(t, spec.at || {}) : spec.groups || t.days.map((_, k) => [k]);
  if (merged) { const bad = checkGroupsShape(G, t.days.length); if (bad.length) fail(bad.join('；')); }
  if ((spec.cards || []).length !== G.length) fail(`框的位置 ${spec.cards?.length || 0} 個，${merged ? `合併後 ${G.length} 組` : `資料表 ${t.days.length} 天`}`);
  if (G.length > COLORS.length) fail(`框 ${G.length} 個，顏色只有 ${COLORS.length} 個（會重複、分不出來）`);
  const gOf = t.days.map((_, k) => G.findIndex((g) => g.includes(k)));
  const GCOL = G.map((_, g) => COLORS[g]);
  const COL = t.days.map((_, k) => GCOL[gOf[k]]);   // 每天的路用它那一組（那個框）的顏色
  const drawn = [], infoDrawn = [];
  const text = (x, y, s, size, { w = 400, fill = INK, anchor = 'start', mark = s, info = false } = {}) => { (info ? infoDrawn : drawn).push(...[].concat(mark)); return `<text x="${f1(x)}" y="${f1(y)}" font-family="${FONT}" font-weight="${w}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`; };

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
  // 編號圈：每個框一個（一天一框＝每天一個）。預設放在那一組最長那段的中間；那一組都沒移動就放在第一天的點上。
  // spec.badges 逐框改（null＝照預設）。合併框的圈寫「a-b」（膠囊形），跟框頭的「第 a～b 天」對得上
  const badges = G.map((g, gi) => {
    if (spec.badges?.[gi]) return spec.badges[gi];
    const legs = g.flatMap((k) => dayLegs[k]);
    if (legs.length) { const L = legs.reduce((a, b) => (b.length > a.length ? b : a)); return L[Math.floor(L.length / 2)]; }
    return seqs?.[g[0]]?.length ? spec.nodes[seqs[g[0]][0]] : null;
  });
  const badgeText = G.map((g) => (g.length > 1 ? `${t.days[g[0]].n}-${t.days[g.at(-1)].n}` : String(t.days[g[0]].n)));
  const badgeBox = (gi) => { const [x, y] = badges[gi], hw = Math.max(BR, em(badgeText[gi]) * BR * 1.1 / 2 + BR * 0.55) + 2.5; return [x - hw, y - BR - 2.5, 2 * hw, 2 * BR + 5]; };

  let svg = '';
  // 標題
  const [tx, ty, tw, th] = spec.title;
  svg += `<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="24" fill="${PAPER}" fill-opacity="0.94" stroke="#c9b9a3" stroke-width="2.5"/>`;
  svg += text(tx + tw / 2, ty + th * 0.58, t.title, Math.round(th * 0.44), { w: 800, anchor: 'middle' });
  svg += `<rect x="${tx + tw * 0.1}" y="${ty + th * 0.67}" width="${tw * 0.8}" height="${th * 0.25}" rx="${th * 0.125}" fill="#efe4cf"/>`;
  svg += text(tx + tw / 2, ty + th * 0.85, [t.dest, t.dates].filter(Boolean).join('　'), Math.round(th * 0.15), { fill: '#5b4a36', w: 600, anchor: 'middle' });

  // 框的位置（高度照內容算）
  // 每個框的內容：一天一框就是那天；合併框是那幾天的站名（同一個名字只列一次）＋組內最後一個有寫的住宿
  const cardData = G.map((g) => {
    const ds = g.map((k) => t.days[k]);
    if (ds.length === 1) return ds[0];
    const names = ds.flatMap((d) => d.spots.map((x) => x.name)).filter((n, i, a) => a.indexOf(n) === i);
    return { a: ds[0], b: ds.at(-1), spots: names.map((name) => ({ name })), stay: [...ds].reverse().find((d) => d.stay)?.stay || '' };
  });
  const cards = cardData.map((d, k) => {
    const [x, top, w, bot] = spec.cards[k];
    const L = layoutCard(d, w);
    return { x, y: top || bot - L.h, w, h: L.h, rows: L.rows, dateBelow: L.dateBelow, headOver: L.headOver, overflow: L.overflow };
  });
  const cardRect = (c) => [c.x, c.y, c.w, c.h];
  // 資訊區（v1.121.0；Yolin 2026-12-14：「空白處可以放美食、或是天氣提醒等等資訊」）：spec.info＝{ sections: [{ title, note?, rows: [[標籤, 內容]…] 或 [內容…] }…],
  //   boxes: [每一塊 [x, 上緣, 寬, 下緣]] }。內容由委託資料或另外的檔案帶入（art-poster.mjs 讀 spec.infoFile），不從行程資料表讀，所以不算進 A／B，另外查 I
  const INFO = { TITLE: 15, NOTE: 12, LABEL: 14, BODY: 14, LINE: 21, PAD: 14 };
  const infoBlocks = (spec.info?.sections || []).map((sec, i) => {
    const box = spec.info.boxes?.[i];
    if (!box) fail(`資訊區第 ${i + 1} 塊沒有位置（spec.info.boxes）`);
    const [x, top, w, bot] = box, inner = w - 2 * INFO.PAD;
    const rows = [];
    let y = INFO.PAD + 26 + 10;   // 標題色塊 26 高
    // 標籤一欄對齊（這一塊最寬的標籤＋14；英數字寬是估的，多留 10%）；內容照「・」分段換行，一段不拆到兩行（段本身比一行長才拆）
    const lw = Math.max(0, ...(sec.rows || []).map((r) => (Array.isArray(r) && r[0] ? em(r[0]) * INFO.LABEL * 1.1 + 14 : 0)));
    for (const r of sec.rows || []) {
      const [label, body] = Array.isArray(r) ? r : ['', r];
      const segs = body.split('・'), ls = wrapNames(segs, INFO.BODY, inner - lw);
      // 行尾的「・」只在這一行剛好收在一段的結尾時才加（一段太長被拆到下一行時不加——以前會加，畫出「合成・−5°C」，I 也因此認不得）
      let si = 0, acc = '';
      ls.forEach((parts, j) => {
        for (const p of parts) { acc += p; if (acc.replace(/\s+/g, '') === (segs[si] || '').replace(/\s+/g, '')) { si++; acc = ''; } }
        const dot = j < ls.length - 1 && acc === '';
        rows.push({ label: j === 0 ? label : '', lw, s: parts.join('・') + (dot ? '・' : ''), y: y + 15 }); y += INFO.LINE;
      });
      y += 3;
    }
    const h = y + INFO.PAD - 6;
    const widest = Math.max(0, ...rows.map((r) => r.lw + em(r.s) * INFO.BODY), em(sec.title || '') * INFO.TITLE + 26 + (sec.note ? 10 + em(sec.note) * INFO.NOTE : 0));
    return { sec, x, y: top || bot - h, w, h, rows, overflow: widest > inner + 0.5 };
  });
  // 虛線：框邊（離第一個轉折點或編號圈最近的那一點）→（spec.leaders 的轉折點，一個或一串）→ 編號圈。轉折點像定案成品那樣讓線先直走再斜下
  const leaders = cards.map((c, k) => {
    const b = badges[k];
    if (!b) return null;
    const lv = spec.leaders?.[k], via = !lv ? [] : Array.isArray(lv[0]) ? lv : [lv];   // 一個 [x,y] 或一串 [[x,y]…]
    const start = nearestOnRect(cardRect(c), via[0] || b);
    const end = [...via, b];
    const last = via.length ? via.at(-1) : start, L = Math.hypot(b[0] - last[0], b[1] - last[1]) || 1;
    // 停在圈外：沿著線往回退到圈（合併框是膠囊）的外面再多 2
    const bx = badgeBox(k);
    let d = 0;
    while (d < L && over(sq([b[0] - (b[0] - last[0]) / L * d, b[1] - (b[1] - last[1]) / L * d], 0.5), bx)) d += 1;
    d = Math.min(L, d + 2);
    end[end.length - 1] = [b[0] - (b[0] - last[0]) / L * d, b[1] - (b[1] - last[1]) / L * d];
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
      const bb = badges[gOf[k]] && badgeBox(gOf[k]);
      if (bb && over(bb, sq(p, ROAD * 0.6))) continue;   // 編號圈底下不畫
      arrowAt.push(p);
      const ang = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI, a = ROAD * 0.36;
      svg += `<path data-mark="arrow${k}" transform="translate(${f1(p[0])} ${f1(p[1])}) rotate(${f1(ang)})" d="M${-a} ${-a} L${a * 0.7} 0 L${-a} ${a}" fill="none" stroke="#fff" stroke-width="${Math.max(2, ROAD * 0.17)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  });
  // 虛線（框 → 編號圈），畫在框底下
  leaders.forEach((l, k) => { if (l) svg += `<polyline data-mark="leader${k}" points="${pl(l)}" fill="none" stroke="${GCOL[k]}" stroke-width="2" stroke-dasharray="6 5" stroke-linejoin="round" opacity="0.9"/>`; });
  // 路上的點：白色小圓點，不標名字
  for (const d of dots) svg += `<circle data-mark="dot" cx="${f1(d.p[0])}" cy="${f1(d.p[1])}" r="${DOT}" fill="#fff" stroke="#7d746a" stroke-width="2.5"/>`;
  // 編號圈：只有數字（像定案成品）；合併框寫「a-b」，畫成膠囊。字的 mark 記頭尾兩天的數字（都在資料表裡）
  badges.forEach((b, k) => {
    if (!b) return;
    const [x, y] = b, bx = badgeBox(k), r = BR + 2.5;
    svg += `<rect data-mark="badge${k}" x="${f1(bx[0])}" y="${f1(bx[1])}" width="${f1(bx[2])}" height="${f1(bx[3])}" rx="${r}" fill="#fff"/>`;
    svg += `<rect x="${f1(bx[0] + 2.5)}" y="${f1(bx[1] + 2.5)}" width="${f1(bx[2] - 5)}" height="${f1(bx[3] - 5)}" rx="${BR}" fill="${GCOL[k]}"/>`;
    const g = G[k];
    svg += text(x, y + BR * 0.4, badgeText[k], Math.round(BR * 1.1), { w: 800, fill: '#fff', anchor: 'middle', mark: [...new Set([String(t.days[g[0]].n), String(t.days[g.at(-1)].n)])] });
  });
  // 框
  const { HEAD, DATE, NAME, STAY, PAD } = CARD_FONT;
  cards.forEach((c, k) => {
    const d = cardData[k], col = GCOL[k];
    let s = `<rect data-mark="card${k}" x="${c.x}" y="${f1(c.y)}" width="${c.w}" height="${f1(c.h)}" rx="14" fill="${PAPER}" fill-opacity="0.97" stroke="${col}" stroke-width="2.5"/>`;
    const head = cardHead(d), hw = em(head) * HEAD + 26, date = cardDate(d);
    const ends = d.a ? [d.a, d.b] : [d];   // 合併框：mark 記頭尾兩天的「第 N 天」與日期（B 照這個查）
    s += `<rect x="${c.x + PAD}" y="${f1(c.y + PAD)}" width="${f1(hw)}" height="28" rx="14" fill="${col}"/>`;
    s += text(c.x + PAD + hw / 2, c.y + PAD + 20, head, HEAD, { w: 700, fill: '#fff', anchor: 'middle', mark: [...new Set(ends.map((e) => `第 ${e.n} 天`))] });
    if (date) s += c.dateBelow
      ? text(c.x + PAD + 2, c.y + PAD + 28 + 17, date, DATE, { fill: SUB, mark: [...new Set(ends.map((e) => e.date).filter(Boolean))] })
      : text(c.x + PAD + hw + 10, c.y + PAD + 19, date, DATE, { fill: SUB, mark: [...new Set(ends.map((e) => e.date).filter(Boolean))] });
    for (const r of c.rows) {
      const cy = c.y + r.y;
      // 站名：mark 記畫出來的那段（A 用）；前綴省略的站另外記全名（B 用，見 shortNames）
      if (r.t === 'stops') s += text(c.x + PAD, cy, r.names.join('・') + (r.cont ? '・' : ''), NAME, { w: 600, mark: r.names });
      if (r.t === 'stay') {
        if (r.first) s += `<path data-mark="house" d="M${c.x + PAD + 1} ${f1(cy + 1)} V${f1(cy - 8)} L${c.x + PAD + 8} ${f1(cy - 14)} L${c.x + PAD + 15} ${f1(cy - 8)} V${f1(cy + 1)} Z" fill="${col}"/>`;
        s += text(c.x + PAD + 24, cy, r.s, STAY, { w: 700, fill: col });
      }
    }
    svg += s;
  });
  // 資訊區：樣式跟框一致（米白底、圓角），框線用標題那個淡棕、標題色塊用中性的棕灰，不搶行程框的顏色
  for (const b of infoBlocks) {
    const P2 = INFO.PAD;
    let s = `<rect data-mark="info" x="${b.x}" y="${f1(b.y)}" width="${b.w}" height="${f1(b.h)}" rx="14" fill="${PAPER}" fill-opacity="0.95" stroke="#c9b9a3" stroke-width="2"/>`;
    const tw = em(b.sec.title) * INFO.TITLE + 26;
    s += `<rect x="${b.x + P2}" y="${f1(b.y + P2)}" width="${f1(tw)}" height="26" rx="13" fill="#8a7b68"/>`;
    s += text(b.x + P2 + tw / 2, b.y + P2 + 18.5, b.sec.title, INFO.TITLE, { w: 700, fill: '#fff', anchor: 'middle', info: true });
    if (b.sec.note) s += text(b.x + P2 + tw + 10, b.y + P2 + 18, b.sec.note, INFO.NOTE, { fill: SUB, info: true });
    for (const r of b.rows) {
      if (r.label) s += text(b.x + P2, b.y + r.y, r.label, INFO.LABEL, { w: 700, fill: '#5b4a36', info: true });
      s += text(b.x + P2 + r.lw, b.y + r.y, r.s, INFO.BODY, { fill: INK, info: true });
    }
    svg += s;
  }

  // ---------- 檢查 ----------
  const ctl = checkControls();   // 對照組沒過：檢查不可信，ok 一律 false（不丟例外，讓報告照樣印出來）
  const infoRects = infoBlocks.map((b) => [b.x, b.y, b.w, b.h]);
  const rects = [spec.title, ...cards.map(cardRect), ...infoRects];
  const rectNames = ['標題', ...cards.map((_, k) => `框${k + 1}`), ...infoBlocks.map((_, i) => `資訊${i + 1}`)];
  const bIdx = badges.map((b, k) => (b ? k : -1)).filter((k) => k >= 0);
  const badgeBoxes = bIdx.map((k) => badgeBox(k)), badgeNames = bIdx.map((k) => `編號${badgeText[k]}`);
  const shortOk = shortDrawn(cards.flatMap((c, k) => layoutCard(cardData[k], c.w).short), drawn);
  // 框頭：日期擺不下（連下一行也放不下）、或框裡有一行超出框邊（字寬是近似值，所以是「照估計超出」）→ 算進 C
  const cardOver = [...cards.flatMap((c, k) => [c.headOver ? `框${k + 1} 框頭放不下（${cardHead(cardData[k])}　${cardDate(cardData[k])}）` : null, c.overflow ? `框${k + 1} 有一行超出框邊` : null]),
    ...infoBlocks.map((b, i) => (b.overflow ? `資訊${i + 1} 有一行超出框邊` : null))].filter(Boolean);
  const pad = ROAD / 2 + 3.5;
  const allPts = dayPts.flat();
  // 美食小圖（spec.stickers＝[{ name?, file, at: [x, y, 寬, 高] }]）：art-poster.mjs 把圖等比縮進 at 那一格、貼在背景上（字與路的底下）。
  // 檢查時當成吉祥物（D、E、F 的虛線都照吉祥物查），另外查 J：不出界、不蓋標題／框／資訊區、不疊背景的吉祥物、彼此不疊
  const stickers = (spec.stickers || []).map((s, i) => {
    if (!Array.isArray(s.at) || s.at.length !== 4 || !s.file) fail(`美食小圖第 ${i + 1} 張要寫 file 與 at [x, y, 寬, 高]`);
    return { name: s.name || `小圖${i + 1}`, file: s.file, box: s.at };
  });
  const mascots = { ...(spec.mascots || {}), ...Object.fromEntries(stickers.map((s) => [s.name, s.box])) };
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
    B: checkFieldsDrawn([...drawn, ...shortOk], t, merged ? G : null),
    C: [...checkBoxes(rects, W, H), ...cardOver],
    D: checkCover(mascots, [...rects, ...badgeBoxes], [...rectNames, ...badgeNames]),
    E: [...checkPathHits(allPts, Object.values(mascots), Object.keys(mascots), pad), ...leaderHitsMascot],
    F: [...checkPathHits(allPts, rects, rectNames, pad), ...leaderHitsBox],
    G: checkMarks([...badgeBoxes.map((box, i) => ({ name: badgeNames[i], box })), ...dots.map((d) => ({ name: `點${d.k}`, box: sq(d.p, DOT + 1) }))]),
    H: spec.mode === 'map' && spec.geo ? checkGroups(spec.at || {}, spec.geo) : [],
    I: spec.info ? checkInfoDrawn(spec.info.sections || [], infoDrawn) : [],
    J: checkStickers(stickers, spec.mascots || {}, rects, rectNames, W, H),
  };
  if (seqs) report.push(`路上的點（依地區分群，相鄰重複的併掉）：${seqs.map((s, k) => `第 ${k + 1} 天 ${s.join('→')}`).join('；')}`);
  report.push(ctl.length ? `✗ 對照組沒過：${ctl.join('、')}——檢查不可信，不出圖` : `對照組：${CONTROL_ITEMS.join(' ')}（M＝合併框分組）都抓得到、也都放行得了`);
  report.push(`A 畫了 ${drawn.length} 段字，表裡找不到的 ${res.A.length}：${JSON.stringify(res.A)}`);
  if (merged) report.push(`合併框 ${G.length} 個：${G.map((g, k) => `${cardHead(cardData[k])}（${GCOL[k]}）`).join('、')}；前綴省略的站 ${shortOk.length} 個：${JSON.stringify(shortOk)}`);
  report.push(`B ${merged ? '合併框：每組頭尾兩天＋' : ''}表裡要上圖的 ${needFields(t, merged ? G : null).length} 項（不含時間與交通），沒畫到的 ${res.B.length}：${JSON.stringify(res.B)}`);
  report.push(`C 標題＋框＋資訊區 ${rects.length} 個（框高 ${cards.map((c) => Math.round(c.h)).join('/')}），出界、重疊、框頭或內容超出框邊：${JSON.stringify(res.C)}`);
  report.push(`D 吉祥物 ${Object.keys(mascots).length} 隻 × 框、編號圈，蓋到的：${JSON.stringify(res.D)}`);
  report.push(`E 路 ${allPts.length} 點＋虛線 ${leaders.filter(Boolean).length} 條 × 吉祥物，穿過的：${JSON.stringify(res.E)}`);
  report.push(`F 路 × 標題與框、虛線 × 標題與別天的框，穿過的：${JSON.stringify(res.F)}`);
  report.push(`G 編號圈 ${badgeBoxes.length} 個、白點 ${dots.length} 個，彼此疊到的：${JSON.stringify(res.G)}`);
  report.push(spec.mode === 'map' ? (spec.geo ? `H 分群（${GROUP_KM} 公里）${Object.keys(spec.at || {}).length} 個名字，對不上的：${JSON.stringify(res.H)}` : 'H 沒寫 spec.geo：分群沒有查（照第 1.4 節，交付的圖要寫）') : 'H 沿路示意版不查');
  report.push(stickers.length ? `J 美食小圖 ${stickers.length} 張 × 畫面邊、標題與框、資訊區、背景吉祥物 ${Object.keys(spec.mascots || {}).length} 隻、彼此，疊到或出界的：${JSON.stringify(res.J)}` : 'J 沒有美食小圖');
  report.push(spec.info ? `I 資訊區 ${infoBlocks.length} 塊、畫了 ${infoDrawn.length} 段字（不從行程資料表來，不算進 A、B），委託資料裡沒畫到的：${JSON.stringify(res.I)}` : 'I 沒有資訊區');
  const ok = !ctl.length && Object.values(res).every((v) => !v.length);
  return { svg, drawn, infoDrawn, report, ok, res, W, H, cards, dayPts, badges, badgeText, badgeBoxOf: (k) => (badges[k] ? badgeBox(k) : null), leaders, seqs, groups: G, stickers, infoBlocks, ctl };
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
