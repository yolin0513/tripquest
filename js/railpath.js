// 沿鐵軌找路（v1.148.0；Yolin 2026-12-23「直接做沿路版」、同日同意用日本官方的鐵路資料）。
//
// Google 的大眾運輸在日本一段都查不到（2026-12-23 實測），免費的路線服務沒有鐵路；所以 App 自帶一份日本鐵軌的形狀
// （data/rail/jp.json，scripts/build-rail.mjs 從国土数値情報 N02 整理，2024-12-31 的線形），在手機上找兩個地點之間沿鐵軌怎麼走。
// 只用來畫線：不寫站名、不寫班次、不拿來算時間。附近沒有車站、繞得太離譜 → 回空的，那一段照舊畫直連線，不硬湊一條。
// 資料檔用到才載（不在 sw.js 的 SHELL_ASSETS 裡）；算好的線由 js/legshape.js 存在手機。
import { decodeLine, encodeLine } from './polyline.js';

// 只有日本。釜山、首爾那一帶也在日本的經緯度範圍裡，切掉（對馬沒有鐵路，一起切掉沒關係）
export const inJapan = (p) => p.lat > 24 && p.lat < 45.7 && p.lng > 122.9 && p.lng < 146 && !(p.lat > 34 && p.lng < 129.7);

// 下面的「分鐘」只拿來比哪一條比較像人會搭的，不是真的車程，也不會寫在畫面上。
// 資料檔裡每條線寫成「哪一家 × 10 ＋ 種類」（build-rail.mjs）。種類：0 新幹線、1 JR、2 民營、3 地下鐵・公營・第三部門、4 路面電車・單軌、5 纜車、6 JR 慢的地方線；
// 哪一家：0 不分、1 往西的新幹線、2 往北的新幹線、3 JR 在來線、4 起是民營各公司
const PACE = [0.6, 1, 1.1, 1.4, 2.5, 4, 1.5];               // 每公里
const board = (l) => (l % 10 ? 0 : 40);                     // 搭上新幹線：不會為了短短一兩站去搭（大阪→京都、大阪→姬路、盛岡→平泉照走在來線）
const WALK = 13;                                            // 走路每公里
const firm = (l) => Math.floor(l / 10), isJR = (l) => firm(l) > 0 && firm(l) < 4;
// 換線：同一家多半直通；JR 跟私鐵之間要出站、等下一班，寧可一路搭到底（名古屋→高山不會先搭名鐵再換 JR）
const change = (a, b) => (firm(a) && firm(a) === firm(b) ? 2 : ((isJR(a) && b % 10 === 2) || (a % 10 === 2 && isJR(b)) ? 20 : 6) + board(b));
const HOP = 350;                                            // 不同名字、走得到的兩個車站可以換車（公尺）
const CELL = 0.03;                                          // 找附近車站用的格子（度）
// 車站離地點多近才算（公尺）：一般 2.5 公里；路程很長時放寬到 6 公里（車站接駁到山上的飯店那種）
const nearOf = (far) => Math.max(2500, Math.min(6000, far * 0.1));

const metres = (a, b) => { const y = (a[0] - b[0]) * 110540, x = (a[1] - b[1]) * 111320 * Math.cos(((a[0] + b[0]) * Math.PI) / 360); return Math.hypot(x, y); };

// 資料檔 → 找路用的網。j：{ node: 編碼線（每個節點的位置）, line: [每條線是哪一家、哪一種],
//   group: [每個節點屬於哪個車站；0＝不是車站；負的＝半路的分岔點，同號的可以換線、不能上下車],
//   edge: [[線, 節點甲, 節點乙, 長度（10 公尺）, 中間的點（編碼線，從甲算起，不含兩端）]…] }
export function railNet(j) {
  const at = decodeLine(j.node), next = at.map(() => []), line = new Uint16Array(at.length), cells = new Map(), stops = new Map();
  j.edge.forEach(([l, a, b], i) => { next[a].push([b, i]); next[b].push([a, i]); line[a] = line[b] = j.line[l]; });
  at.forEach(([lat, lng], n) => {
    const g = j.group[n], c = `${Math.floor(lat / CELL)}|${Math.floor(lng / CELL)}`;
    if (!g) return;
    if (!stops.has(g)) stops.set(g, []); stops.get(g).push(n);
    if (g < 0) return;
    if (!cells.has(c)) cells.set(c, []); cells.get(c).push(n);
  });
  // 一個位置附近的車站：[[節點, 公尺]…]
  const around = (p, max) => {
    const out = [], dy = max / 110540, dx = dy / Math.cos((p[0] * Math.PI) / 180) + 1e-4;
    for (let y = Math.floor((p[0] - dy) / CELL); y <= Math.floor((p[0] + dy) / CELL); y++) for (let x = Math.floor((p[1] - dx) / CELL); x <= Math.floor((p[1] + dx) / CELL); x++) {
      for (const n of cells.get(`${y}|${x}`) || []) {
        if (Math.abs(at[n][0] - p[0]) > dy) continue;
        const d = metres(p, at[n]);
        if (d <= max) out.push([n, d]);
      }
    }
    return out;
  };
  return { at, next, line, group: j.group, edge: j.edge, stops, around };
}

// 兩個地點之間沿鐵軌的點 [[lat,lng]…]；沒有 → null
export function railPath(net, a, b) {
  const far = metres([a.lat, a.lng], [b.lat, b.lng]), A = net.around([a.lat, a.lng], nearOf(far)), B = net.around([b.lat, b.lng], nearOf(far));
  if (!A.length || !B.length) return null;
  const N = net.at.length, cost = new Float64Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), via = new Int32Array(N).fill(-1);
  const goal = new Map(B.map(([n, d]) => [n, (d / 1000) * WALK]));
  // 最小堆：[到這裡的分鐘, 節點]
  const heap = [], swap = (i, k) => { [heap[i], heap[k]] = [heap[k], heap[i]]; };
  const push = (c, n) => { let i = heap.push([c, n]) - 1; while (i && heap[(i - 1) >> 1][0] > heap[i][0]) { swap(i, (i - 1) >> 1); i = (i - 1) >> 1; } };
  const pop = () => {
    const top = heap[0], end = heap.pop();
    if (!heap.length) return top;
    heap[0] = end;
    for (let i = 0; ;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
      if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
      if (m === i) return top;
      swap(i, m); i = m;
    }
  };
  const go = (n, c, f, e) => { if (c < cost[n]) { cost[n] = c; from[n] = f; via[n] = e; push(c, n); } };
  for (const [n, d] of A) go(n, (d / 1000) * WALK + board(net.line[n]), -1, -1);
  let best = Infinity, end = -1;
  while (heap.length) {
    const [c, n] = pop();
    if (c > cost[n]) continue;
    if (c >= best) break;
    if (goal.has(n) && c + goal.get(n) < best) { best = c + goal.get(n); end = n; }
    const l = net.line[n], g = net.group[n];
    for (const [m, e] of net.next[n]) go(m, c + (net.edge[e][3] / 100) * PACE[l % 10], n, e);
    if (!g) continue;
    for (const m of net.stops.get(g)) if (m !== n) go(m, c + change(l, net.line[m]), n, -1);
    if (g > 0) for (const [m, d] of net.around(net.at[n], HOP)) if (net.group[m] !== g) go(m, c + change(l, net.line[m]) + (d / 1000) * WALK, n, -1);
  }
  if (end < 0) return null;
  // 從終點往回走，把每一段鐵軌的點接起來
  const pts = [];
  let len = 0;
  for (let n = end; n >= 0; n = from[n]) {
    pts.push(net.at[n]);
    if (via[n] < 0) continue;                                // 換車：兩個月台直接相連
    const [, p, , l, mid] = net.edge[via[n]], line = decodeLine(mid, net.at[p]);
    len += l * 10;
    pts.push(...(p === n ? line : line.reverse()));
  }
  // 沒真的搭到車（同一站進出）、或繞得離譜（兩地之間其實沒有像樣的鐵路）：不畫。別府→由布院要先到大分再折回來，是直線的 4 倍，那是真的有車的
  return len && len <= 4.5 * far + 3000 ? pts.reverse() : null;
}

let net = null, loading = null;
const load = () => loading || (loading = fetch('./data/rail/jp.json').then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).then((j) => { net = railNet(j); }).finally(() => { loading = null; }));
// js/legshape.js 用：[[0, 編碼線]]；[]＝沒有路可沿；null＝資料這次載不到（沒網路又還沒存過）
export async function railLine(a, b) {
  if (!net) { try { await load(); } catch { return null; } }
  const p = railPath(net, a, b);
  return p ? [[0, encodeLine(p)]] : [];
}
