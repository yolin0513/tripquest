// 行程圖疊字的排版與檢查（v1.117.0；docs/ART_行程海報生圖流程.md 第 1.1 節「兩種版面」）。
// 純函式：不讀檔、不碰影像，輸入是資料表文字＋版面設定（spec），輸出是 SVG 字串、畫了哪些字、檢查結果。
// 讀檔、合成影像在 scripts/art-poster.mjs；測試在 scripts/artpostertest.mjs（合成資料表，不用真的行程）。
//
// 兩種版面（Yolin 2026-12-12 16:56：兩種都保留；路線一律用粗彩色路，不用細虛線）：
//   map  真實地圖版：路接在地圖上的「點」（一個城市一個點）之間，每天一條、從前一晚住的地方出發；
//        同一段被好幾天走過時分成並排的車道（每天一條），同一天來回走同一段只畫一條、兩個方向都有箭頭。
//   path 沿路示意版：一條路照天數蛇行，景沿路排（12-12 poster3 的做法）。
// 兩種共用：每天一個顏色、白邊、白色中線虛線與箭頭、每天一個徽章、住宿畫小房子；行程框的高度照內容算，
// 交通方式放在站名後面同一行（放不下才換行），站多的那天可以分兩欄。
//
// 版面座標（點、框、吉祥物外框）是**看著生出來的背景量的**——生圖不照百分比畫（12-12 三次實測），
// 所以流程是「先生背景 → 量 → 寫 spec → 跑檢查」，不是先定版面再叫生圖照畫。這支不會自己找空位。
//
// 檢查（每一項都有對照組，checkControls() 先跑，沒過就不採信）：
//   A 圖上每段字都在資料表裡；B 表裡要上圖的欄位都畫了；C 標題與框在畫面內、互不重疊；
//   D 框、徽章、住宿小房子、點名不蓋吉祥物；E 路（含半個路寬＋白邊）不穿過吉祥物；F 路不穿過標題、框與點名；
//   G 徽章、住宿小房子彼此不疊（真實地圖版好幾天會停在同一個點）。

export const COLORS = ['#d9534f', '#e08a1e', '#2f9a6a', '#3f6fb5', '#8a5bb5', '#c2577f', '#4f9aa8'];
const INK = '#2f2c2a', SUB = '#6b6258', PAPER = '#fffdf8';
export const FONT = 'Microsoft JhengHei';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const f1 = (v) => v.toFixed(1);

// ---------- 讀資料表（js/artprompt.js 的 ② 那一塊） ----------
export function parseTable(md) {
  const pick = (k) => md.match(new RegExp(`^${k}：(.+)$`, 'm'))?.[1].trim() || '';
  const t = { title: pick('標題'), dest: pick('目的地'), dates: pick('日期'), days: [] };
  for (const l of md.split(/\r?\n/)) {
    let m;
    if ((m = l.match(/^第 (\d+) 天(（.+）)?$/))) t.days.push({ n: +m[1], head: l.trim(), spots: [], stay: '' });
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

// ---------- 行程框：先排內容算高度 ----------
export const CARD_FONT = { NAME: 17, TIME: 14, LEG: 13, STAY: 14, HEAD: 34, ROWH: 27 };
export function layoutCard(d, w, cols = 1) {
  const { NAME, LEG, STAY, HEAD, ROWH } = CARD_FONT;
  const rows = []; let h = HEAD + 12;
  const colW = (w - 8) / cols, per = Math.ceil(d.spots.length / cols);
  const colH = Array(cols).fill(h);
  d.spots.forEach((sp, idx) => {
    const ci = Math.floor(idx / per), x0 = ci * colW;
    let y = colH[ci];
    const avail = colW - 44 - 12 - (sp.time ? 46 : 0);
    const legS = sp.leg ? `↓ ${sp.leg}` : '';
    const nl = wrap(sp.name, NAME, avail);
    const lastW = em(nl.at(-1)) * NAME;
    const inline = !!legS && nl.length === 1 && lastW + 10 + em(legS) * LEG <= avail;
    const row = { t: 'spot', sp, nl, x0, y: y + 19, colW, legS, inline, legX: lastW + 10 };
    rows.push(row);
    y += nl.length * 22 + (ROWH - 22);
    if (legS && !inline) { row.legY = y + 8; y += 17; }
    colH[ci] = y;
  });
  h = Math.max(...colH) + 2;
  if (d.stay) {
    const sl = wrap(`住宿：${d.stay}`, STAY, w - 50);
    rows.push({ t: 'stay', sl, y: h + 20 }); h += sl.length * 19 + 18;
  }
  return { rows, h };
}

// ---------- 幾何小工具 ----------
const over = (p, q) => p[0] < q[0] + q[2] && q[0] < p[0] + p[2] && p[1] < q[1] + q[3] && q[1] < p[1] + p[3];
const sq = ([x, y], r) => [x - r, y - r, 2 * r, 2 * r];
function lineTo(out, p, q) { const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2)); for (let k = 1; k <= n; k++) out.push([p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n]); }
function quad(p, c, q) { const n = Math.max(8, Math.ceil((Math.hypot(c[0] - p[0], c[1] - p[1]) + Math.hypot(q[0] - c[0], q[1] - c[1])) / 2)); const o = [p]; for (let k = 1; k <= n; k++) { const t = k / n; o.push([(1 - t) ** 2 * p[0] + 2 * (1 - t) * t * c[0] + t * t * q[0], (1 - t) ** 2 * p[1] + 2 * (1 - t) * t * c[1] + t * t * q[1]]); } return o; }

// 折點 → 密點（轉彎用圓角）
export function roundPath(points, radius) {
  const dense = [points[0]];
  let cur = points[0];
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    if (i === points.length - 1) { lineTo(dense, cur, p); break; }
    const nx = points[i + 1];
    const u = (a, b, r) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); const rr = Math.min(r, L / 2); return [a[0] + (b[0] - a[0]) * rr / L, a[1] + (b[1] - a[1]) * rr / L]; };
    const a = u(p, cur, radius), b = u(p, nx, radius);
    lineTo(dense, cur, a);
    dense.push(...quad(a, p, b).slice(1));
    cur = b;
  }
  return dense;
}
// 沿路示意版：一條蛇行的路，在住宿點切成每天一段
export function snakeDays(points, radius, stays, nDays) {
  const dense = roundPath(points, radius);
  const near = (pt) => dense.reduce((bi, q, i) => (Math.hypot(q[0] - pt[0], q[1] - pt[1]) < Math.hypot(dense[bi][0] - pt[0], dense[bi][1] - pt[1]) ? i : bi), 0);
  const cut = [0, ...stays.slice(0, nDays - 1).map(near), dense.length - 1];
  return Array.from({ length: nDays }, (_, k) => dense.slice(cut[k], cut[k + 1] + 1));
}

// 真實地圖版：每天一串點名 → 每天一條密點路線。
// 同一段（不分方向）被幾天走過，就分幾條並排的車道；車道的偏移照「固定的方向」算，所以來回走的那幾段對得齊。
// 同一天來回走同一段，兩趟用同一條車道（重疊成一條，箭頭兩個方向都有）。
export function mapDays(nodes, dayNodes, { bends = {}, lane = 16 } = {}) {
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
    const out = [];
    for (let i = 1; i < seq.length; i++) out.push(...legPts(seq[i - 1], seq[i], k));
    return out.length ? out : [nodes[seq[0]]];
  });
}

// ---------- 檢查（純函式；每一項配一個對照組在 checkControls） ----------
export function checkTextsInTable(drawn, md) {         // A
  const flat = md.replace(/\s+/g, '');
  const ok = (s) => flat.includes(s.replace(/^↓ /, '').replace(/^住宿：/, '').replace(/\s+/g, ''));
  return drawn.filter((s) => !s.split('　').every(ok));
}
export function needFields(t) {
  return [t.title, t.dest, t.dates, ...t.days.flatMap((d) => [d.head, d.stay, ...d.spots.flatMap((s) => [s.name, s.time, s.leg])])].filter(Boolean);
}
export function checkFieldsDrawn(drawn, t) {          // B
  const hay = drawn.join('').replace(/\s+/g, '');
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
  const md = '標題：合成\n第 1 天\n  1. 合成甲站　09:00\n  住宿：合成旅館\n';
  const t = parseTable(md);
  if (checkTextsInTable(['合成甲站', '表裡沒有'], md).join() !== '表裡沒有') bad.push('A');
  if (checkFieldsDrawn(['合成', '第 1 天', '合成甲站', '09:00'], t).join() !== '合成旅館' || checkFieldsDrawn(['合成', '第 1 天', '合成甲站', '09:00', '住宿：合成旅館'], t).length) bad.push('B');
  if (checkBoxes([[0, 0, 10, 10], [5, 5, 10, 10]], 100, 100).length !== 1 || checkBoxes([[0, 0, 10, 10], [20, 0, 10, 10]], 100, 100).length || checkBoxes([[95, 0, 10, 10]], 100, 100).length !== 1) bad.push('C');
  if (checkCover({ 甲: [0, 0, 10, 10] }, [[5, 5, 10, 10]], ['框']).length !== 1 || checkCover({ 甲: [0, 0, 10, 10] }, [[20, 20, 10, 10]], ['框']).length) bad.push('D');
  if (checkPathHits([[50, 50]], [[59, 40, 10, 10]], ['對照'], 10).length !== 1 || checkPathHits([[50, 50]], [[61, 40, 10, 10]], ['對照'], 10).length) bad.push('EF');
  if (checkMarks([{ name: '甲', box: [0, 0, 10, 10] }, { name: '乙', box: [8, 8, 10, 10] }]).length !== 1 || checkMarks([{ name: '甲', box: [0, 0, 10, 10] }, { name: '乙', box: [12, 0, 10, 10] }]).length) bad.push('G');
  return bad;
}

// ---------- 組圖 ----------
// spec：見 docs/ART_行程海報生圖流程.md 第 1.1 節。回傳 { svg, drawn, report: [行], ok }
export function buildPoster(md, spec) {
  const t = parseTable(md);
  const W = spec.size?.[0] || 1024, H = spec.size?.[1] || 1536;
  const ROAD = spec.road || 14, BR = spec.badgeR || 26, HR = 15;
  const report = [];
  const fail = (m) => { throw new Error(m); };
  if (!t.title || !t.days.length || t.days.some((d) => !d.spots.length)) fail('資料表讀不全（標題、每天至少一站）');
  if ((spec.cards || []).length !== t.days.length) fail(`框的位置 ${spec.cards?.length || 0} 個，資料表 ${t.days.length} 天`);
  const COL = t.days.map((_, k) => COLORS[k % COLORS.length]);
  const drawn = [];
  const text = (x, y, s, size, { w = 400, fill = INK, anchor = 'start' } = {}) => { drawn.push(s); return `<text x="${f1(x)}" y="${f1(y)}" font-family="${FONT}" font-weight="${w}" font-size="${size}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`; };

  // 路線（每天一串密點）、住宿點、徽章
  let dayPts, stayPts, badges;
  if (spec.mode === 'map') {
    const seqs = spec.days;
    if (!seqs || seqs.length !== t.days.length) fail(`每天走哪些點（days）${seqs?.length || 0} 天，資料表 ${t.days.length} 天`);
    dayPts = mapDays(spec.nodes, seqs, { bends: spec.bends, lane: ROAD + 3 });
    stayPts = seqs.map((s, k) => (t.days[k].stay ? { at: spec.nodes[s.at(-1)], node: s.at(-1), k } : null)).filter(Boolean);
    badges = spec.badges || dayPts.map((p) => p[Math.min(p.length - 1, Math.floor(p.length * 0.18))]);
  } else if (spec.mode === 'path') {
    dayPts = snakeDays(spec.snake.points, spec.snake.radius || 70, spec.snake.stays, t.days.length);
    stayPts = t.days.map((d, k) => (d.stay ? { at: k < t.days.length - 1 ? spec.snake.stays[k] : spec.snake.points.at(-1), node: `住宿${k}`, k } : null)).filter(Boolean);
    badges = spec.badges;
  } else fail('mode 要是 map（真實地圖版）或 path（沿路示意版）');
  // 同一個點連住幾晚只畫一個小房子（顏色用第一晚那天的）
  const houses = [];
  for (const s of stayPts) if (!houses.some((h) => Math.hypot(h.at[0] - s.at[0], h.at[1] - s.at[1]) < 2)) houses.push(s);

  let svg = '';
  // 標題
  const [tx, ty, tw, th] = spec.title;
  svg += `<rect x="${tx}" y="${ty}" width="${tw}" height="${th}" rx="24" fill="${PAPER}" fill-opacity="0.94" stroke="#c9b9a3" stroke-width="2.5"/>`;
  svg += text(tx + tw / 2, ty + th * 0.58, t.title, Math.round(th * 0.44), { w: 800, anchor: 'middle' });
  svg += `<rect x="${tx + tw * 0.1}" y="${ty + th * 0.67}" width="${tw * 0.8}" height="${th * 0.25}" rx="${th * 0.125}" fill="#efe4cf"/>`;
  svg += text(tx + tw / 2, ty + th * 0.85, [t.dest, t.dates].filter(Boolean).join('　'), Math.round(th * 0.15), { fill: '#5b4a36', w: 600, anchor: 'middle' });

  // 路：先畫全部的白邊，再畫每天的色帶、白色中線虛線、箭頭
  const pl = (pts) => pts.map((p) => `${f1(p[0])},${f1(p[1])}`).join(' ');
  for (const pts of dayPts) svg += `<polyline points="${pl(pts)}" fill="none" stroke="#fff" stroke-width="${ROAD + 7}" stroke-linecap="round" stroke-linejoin="round" opacity="0.92"/>`;
  dayPts.forEach((pts, k) => {
    svg += `<polyline points="${pl(pts)}" fill="none" stroke="${COL[k]}" stroke-width="${ROAD}" stroke-linecap="round" stroke-linejoin="round" opacity="0.95"/>`;
    svg += `<polyline points="${pl(pts)}" fill="none" stroke="#fff" stroke-width="${Math.max(1.6, ROAD * 0.13)}" stroke-dasharray="${ROAD * 0.7} ${ROAD * 0.55}" stroke-linejoin="round"/>`;
    const n = pts.length, every = Math.max(1, Math.round(n / Math.max(2, Math.round(n / 110))));
    const arrowAt = [];   // 同一天來回走同一條車道時，兩個方向的箭頭會疊成「X」：離已畫的箭頭太近就不畫
    for (let i = Math.floor(every / 2); i < n - 3; i += every) {
      const p = pts[i], q = pts[Math.min(i + 3, n - 1)];
      if (arrowAt.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < ROAD * 2.5)) continue;
      arrowAt.push(p);
      const ang = Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI, a = ROAD * 0.36;
      svg += `<path data-mark="arrow${k}" transform="translate(${f1(p[0])} ${f1(p[1])}) rotate(${f1(ang)})" d="M${-a} ${-a} L${a * 0.7} 0 L${-a} ${a}" fill="none" stroke="#fff" stroke-width="${Math.max(2, ROAD * 0.17)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  });
  // 地圖上的點名（只准用資料表裡的字；A 會查）
  const labels = [];
  for (const [node, s] of Object.entries(spec.labels || {})) {
    const p = spec.nodes?.[node]; if (!p) fail(`點名的點不在地圖上：${node}`);
    const [dx, dy] = spec.labelAt?.[node] || [0, -32];
    const w = em(s) * 15 + 16, x = p[0] + dx - w / 2, y = p[1] + dy - 13;
    svg += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(w)}" height="24" rx="12" fill="${PAPER}" fill-opacity="0.92" stroke="#b9a891"/>`;
    svg += text(p[0] + dx, p[1] + dy + 5, s, 15, { w: 700, anchor: 'middle' });
    labels.push([x, y, w, 24]);
  }
  // 住宿小房子
  for (const h of houses) {
    const [x, y] = h.at;
    svg += `<circle data-mark="house" cx="${f1(x)}" cy="${f1(y)}" r="${HR}" fill="#fff" stroke="${COL[h.k]}" stroke-width="3"/>`;
    svg += `<path d="M${f1(x - 7)} ${f1(y + 6)} V${f1(y - 1)} L${f1(x)} ${f1(y - 8)} L${f1(x + 7)} ${f1(y - 1)} V${f1(y + 6)} Z" fill="${COL[h.k]}"/>`;
  }
  // 徽章（「第　天」是固定字樣；數字在 drawn 裡，A 查得到「第 N 天」那一行）
  badges.forEach(([x, y], k) => {
    svg += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${BR + 3}" fill="#fff"/><circle cx="${f1(x)}" cy="${f1(y)}" r="${BR}" fill="${COL[k]}"/>`;
    svg += `<text x="${f1(x)}" y="${f1(y - BR * 0.2)}" font-family="${FONT}" font-weight="700" font-size="${Math.round(BR * 0.44)}" fill="#fff" text-anchor="middle">第　天</text>`;
    svg += text(x, y + BR * 0.62, String(t.days[k].n), Math.round(BR * 0.86), { w: 800, fill: '#fff', anchor: 'middle' });
  });
  // 框
  const { NAME, TIME, LEG, STAY, HEAD } = CARD_FONT;
  const cards = t.days.map((d, k) => {
    const [x, top, w, bot, cols = 1] = spec.cards[k];
    const L = layoutCard(d, w, cols);
    return { x, y: top || bot - L.h, w, h: L.h, rows: L.rows };
  });
  cards.forEach((c, k) => {
    const d = t.days[k], col = COL[k];
    let s = `<rect x="${c.x}" y="${f1(c.y)}" width="${c.w}" height="${f1(c.h)}" rx="16" fill="${PAPER}" fill-opacity="0.96" stroke="${col}" stroke-width="3"/>`;
    s += `<path d="M${c.x} ${f1(c.y + 16)} a16 16 0 0 1 16 -16 h${c.w - 32} a16 16 0 0 1 16 16 v${HEAD - 16} h${-c.w} Z" fill="${col}"/>`;
    s += text(c.x + 16, c.y + 24, d.head, 17, { w: 700, fill: '#fff' });
    for (const r of c.rows) {
      if (r.t === 'spot') {
        const cy = c.y + r.y, bx = c.x + r.x0;
        s += `<circle cx="${f1(bx + 25)}" cy="${f1(cy - 6)}" r="11" fill="${col}"/><text x="${f1(bx + 25)}" y="${f1(cy - 1)}" font-family="${FONT}" font-weight="700" font-size="13" fill="#fff" text-anchor="middle">${r.sp.i}</text>`;
        r.nl.forEach((nl, j) => { s += text(bx + 44, cy + j * 22, nl, NAME, { w: 600 }); });
        if (r.legS) s += r.inline ? text(bx + 44 + r.legX, cy - 1, r.legS, LEG, { fill: SUB }) : text(bx + 44, c.y + r.legY, r.legS, LEG, { fill: SUB });
        if (r.sp.time) s += text(bx + r.colW - 12, cy, r.sp.time, TIME, { fill: SUB, anchor: 'end' });
      }
      if (r.t === 'stay') {
        const cy = c.y + r.y;
        s += `<line x1="${c.x + 14}" y1="${f1(cy - 19)}" x2="${c.x + c.w - 14}" y2="${f1(cy - 19)}" stroke="${col}" stroke-opacity="0.35" stroke-dasharray="4 4"/>`;
        s += `<path d="M${c.x + 18} ${f1(cy + 3)} V${f1(cy - 6)} L${c.x + 25} ${f1(cy - 12)} L${c.x + 32} ${f1(cy - 6)} V${f1(cy + 3)} Z" fill="${col}"/>`;
        r.sl.forEach((sl, j) => { s += text(c.x + 44, cy + j * 19, sl, STAY); });
      }
    }
    svg += s;
  });

  // ---------- 檢查 ----------
  const ctl = checkControls();   // 對照組沒過：檢查不可信，ok 一律 false（不丟例外，讓報告照樣印出來）
  const rects = [spec.title, ...cards.map((c) => [c.x, c.y, c.w, c.h])];
  const rectNames = ['標題', ...cards.map((_, k) => `框${k + 1}`)];
  const badgeBoxes = badges.map((b) => sq(b, BR + 3)), houseBoxes = houses.map((h) => sq(h.at, HR + 2));
  const pad = ROAD / 2 + 3.5;
  const allPts = dayPts.flat();
  const mascots = spec.mascots || {};
  const res = {
    A: checkTextsInTable(drawn, md),
    B: checkFieldsDrawn(drawn, t),
    C: checkBoxes([...rects, ...labels], W, H),
    D: checkCover(mascots, [...rects, ...badgeBoxes, ...houseBoxes, ...labels], [...rectNames, ...badges.map((_, k) => `徽章${k + 1}`), ...houses.map((h) => `住宿${h.k + 1}`), ...labels.map((_, k) => `點名${k + 1}`)]),
    E: checkPathHits(allPts, Object.values(mascots), Object.keys(mascots), pad),
    F: checkPathHits(allPts, [...rects, ...labels], [...rectNames, ...labels.map((_, k) => `點名${k + 1}`)], pad),
    G: checkMarks([...badges.map((b, k) => ({ name: `徽章${k + 1}`, box: badgeBoxes[k] })), ...houses.map((h, k) => ({ name: `住宿${h.k + 1}`, box: houseBoxes[k] }))]),
  };
  report.push(ctl.length ? `✗ 對照組沒過：${ctl.join('、')}——檢查不可信，不出圖` : '對照組：A B C D E F G 都抓得到、也都放行得了');
  report.push(`A 畫了 ${drawn.length} 段字，表裡找不到的 ${res.A.length}：${JSON.stringify(res.A)}`);
  report.push(`B 表裡要上圖的 ${needFields(t).length} 項，沒畫到的 ${res.B.length}：${JSON.stringify(res.B)}`);
  report.push(`C 標題＋框 ${rects.length} 個、點名 ${labels.length} 個（框高 ${cards.map((c) => Math.round(c.h)).join('/')}），出界或重疊：${JSON.stringify(res.C)}`);
  report.push(`D 吉祥物 ${Object.keys(mascots).length} 隻 × 框、徽章、住宿、點名，蓋到的：${JSON.stringify(res.D)}`);
  report.push(`E 路 ${allPts.length} 點 × 吉祥物，穿過的：${JSON.stringify(res.E)}`);
  report.push(`F 路 × 標題、框、點名，穿過的：${JSON.stringify(res.F)}`);
  report.push(`G 徽章 ${badges.length} 個、住宿 ${houses.length} 個，彼此疊到的：${JSON.stringify(res.G)}`);
  const ok = !ctl.length && Object.values(res).every((v) => !v.length);
  return { svg, drawn, report, ok, res, W, H, cards };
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
