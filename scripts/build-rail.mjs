// 日本鐵軌的形狀：国土数値情報 N02（鉄道）→ data/rail/jp.json（js/railpath.js 在手機上找路用）。v1.148.0
//
// 來源：https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N02-2024.html 的 N02-24_GML.zip（基準日 2024-12-31，CC BY 4.0；
//   出處寫在設定頁「關於」）。解開後要 UTF-8 資料夾裡的 N02-24_RailroadSection.geojson、N02-24_Station.geojson。
// 用法：node scripts/build-rail.mjs <放那兩個檔的資料夾>
//
// 做法：每條線自己一張網（同名同公司才相連，立體交叉的兩條線不會在交叉點接起來）；車站取月台中間那一點，
//   兩個車站之間的小段接成一條、去掉看不出差別的點；最後一站之後的機廠線拿掉。
//   換線只在同一個車站群（N02_005g）、走得到的車站，或一條線從另一條線半路分出去的那一點，由 railpath.js 處理。
// 來源不齊、筆數比登記的少、解析不了、整理完比上一次少太多 → 停下、一個檔都不寫（docs/CONVENTIONS.md §5.17）。
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { encodeLine, thinLine } from '../js/polyline.js';

export const FILES = { section: 'N02-24_RailroadSection.geojson', station: 'N02-24_Station.geojson' };
export const LEAST = { section: 21000, station: 10000 };    // 2024 年版實際 21,932、10,235 筆
const TOL = 3;                                              // 去掉點之後，線最多偏離原本這麼多公尺（v1.148.0 用 12：放大到第 16 級最多差 7px，彎道上看得出離開鐵軌）
const GAP = 60;                                             // 同一條線的兩個斷頭這麼近就接起來（公尺）

const metres = (a, b) => Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * Math.cos(((a[0] + b[0]) * Math.PI) / 360));
const lengthOf = (p) => p.reduce((s, q, i) => (i ? s + metres(p[i - 1], q) : 0), 0);

// JR 慢的地方線：車少、走得慢，兩地之間有幹線可走就該走幹線。只比里程的話，函館→札幌會走倶知安那條山線、
// 名古屋→高山會走太多線、岡山→出雲市會走吉備線。只影響「兩條都到得了時選哪一條」，那裡只有這條線的照樣走。
const SLOW = {
  北海道旅客鉄道: '釧網線 日高線 留萌線 富良野線 海峡線',
  東日本旅客鉄道: '両毛線 久留里線 五能線 八戸線 八高線 北上線 只見線 大湊線 大船渡線 小海線 山田線 左沢線 弥彦線 東金線 気仙沼線 水戸線 水郡線 津軽線 烏山線 男鹿線 相模線 石巻線 磐越東線 磐越西線 米坂線 花輪線 越後線 釜石線 陸羽東線 陸羽西線 飯山線 鶴見線 鹿島線',
  東海旅客鉄道: '参宮線 名松線 太多線 武豊線 飯田線',
  西日本旅客鉄道: '加古川線 可部線 吉備線 呉線 和歌山線 城端線 境線 大糸線 姫新線 宇部線 小浜線 小野田線 岩徳線 播但線 木次線 桜井線 氷見線 津山線 福塩線 美祢線 芸備線 草津線 赤穂線 越美北線',
  四国旅客鉄道: '予土線 牟岐線 鳴門線',
  九州旅客鉄道: '吉都線 唐津線 後藤寺線 日南線 日田彦山線 肥薩線 香椎線 久大線',
};
// 同一條線只有一截慢：函館線的長万部—小樽、室蘭線的沼ノ端—岩見沢、関西線的加茂—亀山、長崎線的江北—諫早（2022 年起特急改走武雄温泉接西九州新幹線）
const SLOW_PART = {
  '函館線|北海道旅客鉄道': ([lat, lng]) => lat > 42.5138 && lng < 140.9932,
  '室蘭線|北海道旅客鉄道': ([, lng]) => lng > 141.6947,
  '関西線|西日本旅客鉄道': ([, lng]) => lng > 135.87,
  '長崎線|九州旅客鉄道': ([lat, lng]) => lat < 33.188 && lng > 130.0425,
};
// 有一截在資料裡寫成軌道、其實車一路直通的普通鉄道：整條算同一種
const RAIL = ['けいはんな線|近畿日本鉄道', '南北線|北大阪急行電鉄', '福武線|福井鉄道', '富山港線|富山地方鉄道'];
const slowKeys = [...Object.entries(SLOW).flatMap(([co, names]) => names.split(' ').map((n) => `${n}|${co}`)), ...Object.keys(SLOW_PART)], slow = new Set(slowKeys.filter((k) => !SLOW_PART[k]));

// 路線種類，對 js/railpath.js 的 PACE：0 新幹線、1 JR、2 民營、3 地下鐵・公營・第三部門、4 路面電車・單軌、5 纜車、6 JR 慢的地方線
// N02_001 鉄道区分：11 JR、12 普通鉄道、13 鋼索（纜車）、14–17 單軌・導軌・無軌、21 路面電車、22–25 單軌・導軌・磁浮；N02_002 事業者種別：1 新幹線、2 JR、3 公營、4 民營、5 第三部門
export function classOf(p, pts = []) {
  const kind = Number(p.N02_001), who = Number(p.N02_002), name = `${p.N02_003}|${p.N02_004}`;
  if (who === 1) return 0;
  if (kind === 13) return 5;
  // 地下鐵：東京地下鉄在資料裡算民營、大阪的算軌道（都叫「N号線」），札幌的算導軌
  if (/^\d+号線/.test(p.N02_003) ? kind === 12 || kind === 21 : kind === 16 && who === 3) return 3;
  if (kind !== 11 && kind !== 12 && !RAIL.includes(name)) return 4;
  if (who !== 2) return who === 4 ? 2 : 3;
  return slow.has(name) || (SLOW_PART[name] && pts.length && pts.every(SLOW_PART[name])) ? 6 : 1;
}

// 一筆 → { line, pts: [[lat,lng]…] }；格式不對就丟例外（點名第幾筆）
function read(list, what, lines, add) {
  return list.map((f, i) => {
    const p = f && f.properties, g = f && f.geometry;
    if (!p || !g || g.type !== 'LineString' || !Array.isArray(g.coordinates) || g.coordinates.length < 2 || !p.N02_003 || !p.N02_004) throw new Error(`${what}第 ${i + 1} 筆的格式不對`);
    const pts = g.coordinates.map(([lng, lat]) => [lat, lng]), cls = classOf(p, pts), key = `${p.N02_003}|${p.N02_004}|${cls}`;
    if (!lines.has(key)) { if (!add) throw new Error(`${what}第 ${i + 1} 筆（${p.N02_005}）的路線 ${p.N02_003} 不在路線檔裡`); lines.set(key, lines.size); }
    return { line: lines.get(key), cls, p, pts };
  });
}

// 兩份 GeoJSON 的 features → { j（寫進檔案的）, stat（整理過程的數字，印出來看）, names（每條線的名字，查問題用） }
export function buildNet(sections, stations) {
  const lines = new Map(), secs = read(sections, '路線', lines, true), stas = read(stations, '車站', lines, false);
  // 上面兩張表的線名對不到資料（打錯、改名、廢線）就停：默默略過的話，那條線會變回跟幹線一樣快、或在半路斷掉
  const firms = new Set(secs.map((s) => s.p.N02_004)), have = new Set([...lines.keys()].flatMap((k) => [k, k.slice(0, k.lastIndexOf('|'))]));
  const lost = [...slowKeys.map((k) => `${k}|6`), ...RAIL].filter((k) => firms.has(k.split('|')[1]) && !have.has(k));
  if (lost.length) throw new Error(`上面的表裡有線對不到路線檔：${lost.map((k) => k.replace('|6', '')).join('、')}`);
  // 每條線寫成「哪一家 × 10 ＋ 種類」：同一家的線多半直通。1 往西的新幹線（東海道、山陽、九州）、2 往北的新幹線、3 JR 在來線、4 起民營與第三部門照公司；
  // 地下鐵、公營、纜車寫 0（每條線之間都要真的換車）
  const firm = new Map([['西', 1], ['北', 2], ['JR', 3]]), kind = [];
  for (const { line, cls, p } of secs) {
    if (kind[line] !== undefined) continue;
    const who = cls === 0 ? (/東海道|山陽|九州/.test(p.N02_003) ? '西' : '北') : cls === 1 || cls === 6 ? 'JR' : cls === 5 || (cls === 3 && p.N02_002 !== '5') ? '' : p.N02_004;
    if (who && !firm.has(who)) firm.set(who, firm.size + 1);
    kind[line] = (who ? firm.get(who) * 10 : 0) + cls;
  }
  const stat = { sections: secs.length, stations: stas.length, lines: lines.size, loose: 0, joined: 0, forks: 0, cut: 0 };

  const node = [], byKey = new Map();                       // 節點：{ at, line, group（正＝車站、負＝分岔點）, next: Set(邊) }
  const add = (at, line, group = 0) => node.push({ at, line, group, next: new Set() }) - 1;
  const spot = (at) => `${at[0].toFixed(5)},${at[1].toFixed(5)}`;
  const end = (line, at) => { const k = `${line}|${spot(at)}`; if (!byKey.has(k)) byKey.set(k, add(at, line)); return byKey.get(k); };
  const link = (a, b, pts) => { const e = { a, b, pts }; node[a].next.add(e); node[b].next.add(e); return e; };
  const unlink = (e) => { node[e.a].next.delete(e); node[e.b].next.delete(e); };
  const groups = new Map(), groupOf = (p) => { const k = p.N02_005g || p.N02_005c || p.N02_005; if (!groups.has(k)) groups.set(k, groups.size + 1); return groups.get(k); };
  const idOf = ({ line, pts }) => { const s = pts.map(spot), r = [...s].reverse(); return `${line}|${s[0] < r[0] ? s.join(' ') : r.join(' ')}`; };

  // 有的段是從同一條線另一段的「中間」接出去的，那一段在資料裡沒有切開（石北線、日豊線、山陽線、常磐線都有）：在那一點切開，不然整條線從那裡斷掉
  const tips = new Set(secs.flatMap(({ line, pts }) => [pts[0], pts[pts.length - 1]].map((q) => `${line}|${spot(q)}`)));
  const lay = (line, a, b, pts) => {
    let from = a, s = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      if (!tips.has(`${line}|${spot(pts[i])}`)) continue;
      const m = end(line, pts[i]);
      link(from, m, pts.slice(s, i + 1));
      from = m; s = i;
    }
    link(from, b, pts.slice(s));
  };
  // 車站的那一小段在路線檔裡也有同樣的一筆：從中間切開，切點就是車站
  const platform = new Map(stas.map((s) => [idOf(s), s])), done = new Set();
  for (const s of secs) {
    const id = idOf(s), st = platform.get(id), a = end(s.line, s.pts[0]), b = end(s.line, s.pts[s.pts.length - 1]);
    if (done.has(id)) continue;                             // 同一條線重複的一筆
    done.add(id);
    if (!st) { if (a !== b || s.pts.length > 2) lay(s.line, a, b, s.pts); continue; }
    const half = lengthOf(s.pts) / 2;
    let i = 1, run = 0;
    for (; i < s.pts.length - 1; i++) { const d = metres(s.pts[i - 1], s.pts[i]); if (run + d >= half) break; run += d; }
    const d = metres(s.pts[i - 1], s.pts[i]) || 1, t = (half - run) / d, mid = [0, 1].map((k) => s.pts[i - 1][k] + (s.pts[i][k] - s.pts[i - 1][k]) * t);
    const c = add(mid, s.line, groupOf(st.p));
    lay(s.line, a, c, [...s.pts.slice(0, i), mid]);
    lay(s.line, c, b, [mid, ...s.pts.slice(i)]);
  }
  // 對不到路線檔的車站：接到同一條線上最近的端點（太遠就算了，數出來看）
  for (const [id, st] of platform) {
    if (done.has(id)) continue;
    const mid = st.pts[Math.floor(st.pts.length / 2)];
    let best = null;
    node.forEach((n, i) => { if (n.line === st.line && !n.group) { const d = metres(n.at, mid); if (d < 300 && (!best || d < best.d)) best = { d, i }; } });
    if (best) node[best.i].group = groupOf(st.p); else stat.loose++;
  }

  // 同一條線斷成好幾截、斷頭靠得很近：接起來
  const heads = new Map();
  node.forEach((n, i) => { if (n.next.size === 1) { if (!heads.has(n.line)) heads.set(n.line, []); heads.get(n.line).push(i); } });
  for (const list of heads.values()) list.forEach((a, i) => {
    for (const b of list.slice(i + 1)) if (metres(node[a].at, node[b].at) <= GAP && ![...node[a].next].some((e) => e.a === b || e.b === b)) { link(a, b, [node[a].at, node[b].at]); stat.joined++; }
  });
  // 從別條線的半路分出去、在那裡沒有車站的線（名鐵犬山線從名古屋本線分出去），還有同一條線在半路換了種類（上面切出來的地方線）：
  // 斷頭跟別條線的端點是同一點 → 記成同一個分岔點，車直接開過去。月台那一小截的盡頭不算（那裡本來就在車站換）
  const spots = new Map(), stub = (i) => { const [e] = node[i].next; return node[i].next.size === 1 && !node[e.a === i ? e.b : e.a].group; };
  node.forEach((n, i) => { if (n.group) return; const k = spot(n.at); if (!spots.has(k)) spots.set(k, []); spots.get(k).push(i); });
  for (const list of spots.values()) if (list.length > 1 && list.some(stub)) { stat.forks++; for (const i of list) node[i].group = -stat.forks; }
  // 最後一站之後的線（機廠、留置線）：沒有車站的斷頭一路往回拿掉
  for (let todo = node.map((_, i) => i); todo.length;) {
    const n = todo.pop();
    if (node[n].group || node[n].next.size !== 1) continue;
    const e = [...node[n].next][0];
    unlink(e); stat.cut++;
    todo.push(e.a === n ? e.b : e.a);
  }
  // 中間的節點（不是車站、剛好兩條邊）拿掉，兩條接成一條
  node.forEach((n, i) => {
    if (n.group || n.next.size !== 2) return;
    const [x, y] = [...n.next], px = x.b === i ? x.pts : [...x.pts].reverse(), py = y.a === i ? y.pts : [...y.pts].reverse(), a = x.b === i ? x.a : x.b, b = y.a === i ? y.b : y.a;
    if (a === i || b === i) return;                         // 自己繞回自己的圈
    unlink(x); unlink(y);
    link(a, b, [...px, ...py.slice(1)]);
  });

  // 編號：照線走，相鄰的車站號碼相鄰（檔案比較小）
  const no = new Map(), edges = [], order = [];
  const visit = (i) => { if (!no.has(i)) { no.set(i, order.length); order.push(i); } return no.get(i); };
  const seen = new Set();
  const heads2 = node.map((_, i) => i).sort((p, q) => node[p].line - node[q].line || node[p].next.size - node[q].next.size || p - q);
  for (const s of heads2) {
    const todo = [s];
    while (todo.length) {
      const i = todo.pop();
      for (const e of node[i].next) {
        if (seen.has(e)) continue;
        seen.add(e);
        const fwd = e.a === i, a = visit(i), b = visit(fwd ? e.b : e.a), pts = fwd ? e.pts : [...e.pts].reverse();
        edges.push([node[i].line, a, b, Math.max(1, Math.round(lengthOf(pts) / 10)), encodeLine(thinLine(pts, TOL).slice(1, -1), node[i].at)]);
        todo.push(fwd ? e.b : e.a);
      }
    }
  }
  const renum = new Map(), group = order.map((i) => { const g = node[i].group; if (g <= 0) return g; if (!renum.has(g)) renum.set(g, renum.size + 1); return renum.get(g); });
  Object.assign(stat, { nodes: order.length, edges: edges.length, stops: group.filter((g) => g > 0).length, groups: renum.size });
  return { j: { src: 'N02-24', node: encodeLine(order.map((i) => node[i].at)), group, line: kind, edge: edges }, stat, names: [...lines.keys()] };
}

// ---------- 從命令列跑 ----------
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const OUT = fileURLToPath(new URL('../data/rail/jp.json', import.meta.url)), dir = process.argv[2];
  const stop = (why) => { console.error(`✗ ${why}`); console.error(`擋下：一個檔都沒寫（${existsSync(OUT) ? '上一次的輸出還在' : '沒有上一次的輸出'}）`); process.exit(1); };
  if (!dir) stop('用法：node scripts/build-rail.mjs <放 N02-24 兩個 GeoJSON 的資料夾>');
  const src = {};
  for (const [k, name] of Object.entries(FILES)) {
    const f = `${dir}/${name}`;
    if (!existsSync(f)) stop(`找不到 ${name}`);
    try { src[k] = JSON.parse(await readFile(f, 'utf8')).features; } catch (e) { stop(`${name} 解析不了：${e.message}`); }
    if (!Array.isArray(src[k])) stop(`${name} 沒有 features`);
    if (src[k].length < LEAST[k]) stop(`${name} 只有 ${src[k].length} 筆，少於登記的 ${LEAST[k]} 筆`);
  }
  let r;
  try { r = buildNet(src.section, src.station); } catch (e) { stop(e.message); }
  if (existsSync(OUT)) {
    let old;
    try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch (e) { stop(`上一次的輸出讀不了：${e.message}`); }
    if (r.j.edge.length < old.edge.length * 0.95) stop(`整理出 ${r.j.edge.length} 段，比上一次的 ${old.edge.length} 段少太多`);
  }
  const text = JSON.stringify(r.j) + '\n';
  await mkdir(fileURLToPath(new URL('../data/rail/', import.meta.url)), { recursive: true });
  await writeFile(OUT + '.tmp', text);
  await rename(OUT + '.tmp', OUT);
  console.log(`✓ data/rail/jp.json：${(text.length / 1024).toFixed(0)} KB`, r.stat);
}
