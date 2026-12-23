// 沿鐵軌找路與整理鐵路資料（npm run railtest；js/railpath.js、scripts/build-rail.mjs、js/polyline.js；v1.148.0）。
// 純 node、秒級、不開瀏覽器、不上網。前半用自己造的一小張路網（同樣的 GeoJSON 格式），後半拿真的 data/rail/jp.json 對公開的營業里程。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（RB＝整理、RP＝找路、RD＝真資料）給突變的 expect 當錨點。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decodeLine, encodeLine, slim, thinLine } from '../js/polyline.js';
import { buildNet, classOf, FILES, LEAST } from './build-rail.mjs';
import { railNet, railPath, railLine, inJapan } from '../js/railpath.js';

let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = (v) => JSON.stringify(v);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const metres = (a, b) => Math.hypot((a[0] - b[0]) * 110540, (a[1] - b[1]) * 111320 * Math.cos(((a[0] + b[0]) * Math.PI) / 360));
const km = (p) => p.reduce((s, q, i) => (i ? s + metres(p[i - 1], q) : 0), 0) / 1000;
// 一點離一條折線最近幾公尺
const off = (p, L) => {
  let m = Infinity;
  const k = Math.cos((p[0] * Math.PI) / 180), xy = (q) => [(q[1] - p[1]) * 111320 * k, (q[0] - p[0]) * 110540];
  for (let i = 1; i < L.length; i++) {
    const [ax, ay] = xy(L[i - 1]), [bx, by] = xy(L[i]), dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    m = Math.min(m, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return m;
};
const at = (lat, lng) => ({ lat, lng });

// ---------- 編碼 polyline ----------
{
  const g = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];      // Google 文件上的例子
  yes(encodeLine(g) === '_p~iF~ps|U_ulLnnqC_mqNvxq`@' && J(decodeLine('_p~iF~ps|U_ulLnnqC_mqNvxq`@')) === J(g), 'RP01 編碼格式跟 Google 文件的例子一樣，解得回來');
  const p = [[35.1, 139.2], [35.10012, 139.20034], [34.99, 139.5]];
  yes(J(decodeLine(encodeLine(p.slice(1), p[0]), p[0])) === J(p.slice(1)) && encodeLine(p.slice(1), p[0]).length < encodeLine(p.slice(1)).length, 'RP01 從前一點算起也解得回來，而且比較短');
  const wave = Array.from({ length: 200 }, (_, i) => [35 + i * 1e-4, 139 + Math.sin(i / 9) * 1e-3]), thin = thinLine(wave, 5);
  yes(thin.length < 60 && thin.length > 5 && wave.every((q) => off(q, thin) <= 5.01), `RP02 去掉的點離線都在 5 公尺內（200 點剩 ${thin.length} 點）`);
  yes(slim([[0, 0], [5, 0], [10, 0]], 1).length === 2 && slim([[0, 0], [5, 3], [10, 0]], 1).length === 3, 'RP02 直線中間的點拿掉、轉彎的點留著');
}

// ---------- 自己造的路網（地名、站名都是假的） ----------
// 甲線（JR）四站，隔 15、15、98 公里，彎彎的；第二、三站之間有一點跟乙線共用（立體交叉，不能在那裡換車）
// 乙線（民營）：北邊兩站，跟甲線在丙站同一個車站群；乙線另外往南穿過甲線的那一點
// 新幹線：甲站 → 丁站；電車：離丙站約 300 公尺的另一個站名；甲線丁站之後有一段機廠線
const JR = { N02_001: '11', N02_002: '2', N02_003: '甲線', N02_004: '甲鐵道' }, PV = { N02_001: '12', N02_002: '4', N02_003: '乙線', N02_004: '乙鐵道' };
const SK = { N02_001: '11', N02_002: '1', N02_003: '甲新幹線', N02_004: '甲鐵道' }, TR = { N02_001: '21', N02_002: '3', N02_003: '丙電車', N02_004: '丙市' };
const secs = [], stas = [];
const G = (props, pts) => ({ type: 'Feature', properties: { ...props }, geometry: { type: 'LineString', coordinates: pts.map(([a, b]) => [Number(b.toFixed(5)), Number(a.toFixed(5))]) } });
const line = (props, pts) => secs.push(G(props, pts));
const stop = (props, name, group, pts, reverse = false) => { secs.push(G(props, pts)); stas.push(G({ ...props, N02_005: name, N02_005c: group + '1', N02_005g: group }, reverse ? [...pts].reverse() : pts)); };
const curve = (a, b, bend, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [a[0] + (b[0] - a[0]) * t + Math.sin(t * Math.PI) * bend, a[1] + (b[1] - a[1]) * t]; });
const P = (lng, lat = 35) => [[lat, lng], [lat, lng + 0.002]];                      // 月台：約 180 公尺
stop(JR, '甲', 'A', P(139));
line(JR, curve([35, 139.002], [35, 139.16], 0.03));
stop(JR, '乙', 'B', P(139.16), true);                                               // 車站檔裡的方向跟路線檔相反
const cross = [35.01, 139.24], mid1 = curve([35, 139.162], cross, 0, 10), mid2 = curve(cross, [35, 139.32], 0, 10);
line(JR, mid1); line(JR, mid2);                                                     // 兩條線的資料都在交叉的那一點切成兩筆（真的資料也會這樣）
stop(JR, '丙', 'C', P(139.32));
line(JR, curve([35, 139.322], [35, 140.4], -0.02));
stop(JR, '丁', 'D', P(140.4));
line(JR, curve([35, 140.402], [35.01, 140.42], 0, 4));                              // 機廠線
stop(PV, '丙', 'C', [[35.001, 139.32], [35.001, 139.322]]);
line(PV, [[35.001, 139.32], [35.03, 139.3], [35.03, 139.24]]);
line(PV, [[35.03, 139.24], cross]); line(PV, [cross, [34.95, 139.24]]);             // 直直穿過甲線
stop(PV, '南', 'S', [[34.95, 139.24], [34.948, 139.24]]);
stop(SK, '甲', 'A', [[35.0005, 139], [35.0005, 139.002]]);
line(SK, [[35.0005, 139.002], [35.0005, 140.4]]);
stop(SK, '丁', 'D', [[35.0005, 140.4], [35.0005, 140.402]]);
stop(TR, '丙前', 'T', [[34.9975, 139.3205], [34.9975, 139.3215]]);
line(TR, [[34.9975, 139.3205], [34.97, 139.3205]]);
stop(TR, '丙南', 'U', [[34.97, 139.3205], [34.969, 139.3205]]);

const built = buildNet(secs, stas), { j, stat } = built, net = railNet(JSON.parse(J(j)));
const near = (lat, lng) => net.around([lat, lng], 400).map(([n, d]) => ({ n, d, cls: net.line[n] % 10 }));
yes(stat.sections === secs.length && stat.stations === 10 && stat.stops === 10 && stat.groups === 7 && stat.lines === 4, `RB01 車站 10 個、7 個車站群、4 條線都在（${J(stat)}）`);
yes(stat.nodes === 10 && stat.edges === 6, 'RB01 兩個車站之間的小段接成一條、沒有多出來的節點', J(stat));
{
  const all = net.edge.flatMap((e) => [net.at[e[1]], ...decodeLine(e[4], net.at[e[1]]), net.at[e[2]]]);
  yes(secs.some((f) => f.geometry.coordinates.some(([x]) => x > 140.41)) && all.length > 20 && Math.max(...all.map((q) => q[1])) < 140.4011, 'RB02 最後一站之後的機廠線拿掉（原本的資料裡有）', String(Math.max(...all.map((q) => q[1]))));
}
yes(near(35, 139.161).some((x) => x.d < 3), 'RB03 車站取月台正中間（車站檔的方向相反也對得上）', J(near(35, 139.161)));
{
  const raw = [...curve([35, 139.002], [35, 139.16], 0.03)], jrAt = (lng) => (near(35, lng).find((x) => x.cls === 1) || {}).n, a = jrAt(139.001), b = jrAt(139.161);
  const e = net.edge.find((q) => (q[1] === a && q[2] === b) || (q[1] === b && q[2] === a)), full = e ? [net.at[e[1]], ...decodeLine(e[4], net.at[e[1]]), net.at[e[2]]] : [];
  yes(full.length > 2 && full.length < raw.length + 2 && raw.every((q) => off(q, full) <= 3.5), `RB04 去掉點之後，線離原本不超過 3 公尺（${raw.length + 2} 點剩 ${full.length} 點，最遠 ${Math.max(...raw.map((q) => off(q, full))).toFixed(1)} 公尺）`);
  yes(e && Math.abs(e[3] * 10 - km([[35, 139.001], ...raw, [35, 139.161]]) * 1000) <= 10, 'RB04 長度照去掉點之前的算', e ? `${e[3] * 10}` : '兩站之間沒有接成一段');
}
{
  const dup = buildNet([...secs, secs[0], G(JR, [...curve([35, 139.002], [35, 139.16], 0.03)].reverse())], stas);
  yes(dup.stat.edges === 6 && dup.stat.nodes === 10, 'RB05 重複的一筆（連方向相反的）只算一次', J(dup.stat));
  const cutAt = (m) => { const list = [...secs]; const k = list.findIndex((f) => f.properties.N02_003 === '丙電車' && f.geometry.coordinates.length === 2 && f.geometry.coordinates[1][1] === 34.97); list[k] = G(TR, [[34.9975, 139.3205], [34.97 + m / 110540, 139.3205]]); return buildNet(list, stas).stat; };
  yes(cutAt(40).joined === 1 && cutAt(40).edges === 6 && cutAt(300).joined === 0 && cutAt(300).edges === 5, 'RB06 同一條線的斷頭隔 40 公尺會接起來、300 公尺不接', J([cutAt(40), cutAt(300)]));
}
{
  const why = (s, t) => { try { buildNet(s, t); return ''; } catch (e) { return e.message; } };
  yes(/路線第 2 筆的格式不對/.test(why([secs[0], { type: 'Feature', properties: JR, geometry: { type: 'Point', coordinates: [1, 2] } }], [])), 'RB07 路線檔有一筆格式不對：停下並點名第幾筆');
  yes(/車站第 1 筆（甲）的路線 沒有這條 不在路線檔裡/.test(why(secs, [G({ ...JR, N02_003: '沒有這條', N02_005: '甲' }, P(139))])), 'RB07 車站的路線不在路線檔裡：停下並點名');
  const T = (a, b, name = '某線', co = '某鐵道', ...pts) => classOf({ N02_001: a, N02_002: b, N02_003: name, N02_004: co }, pts);
  yes(J([T('11', '1'), T('11', '2'), T('12', '4'), T('12', '5'), T('12', '3'), T('21', '3'), T('15', '5'), T('13', '4')]) === J([0, 1, 2, 3, 3, 4, 4, 5]), 'RB08 路線種類：新幹線、JR、民營、第三部門、公營、路面電車、單軌、纜車');
  const metro = [T('12', '4', '3号線銀座線', '東京地下鉄'), T('21', '4', '1号線(御堂筋線)', '大阪市高速電気軌道'), T('16', '3', '南北線', '札幌市')], cars = [T('16', '5', '東京臨海新交通臨海線', 'ゆりかもめ'), T('24', '5', '広島新交通1号線', '広島高速交通')];
  yes(J(metro) === '[3,3,3]' && J(cars) === '[4,4]', 'RB08 地下鐵在資料裡分成好幾種寫法（東京算民營、大阪算軌道、札幌算導軌）：都認得出來；新交通系統不算地下鐵', J([metro, cars]));
  const thru = [T('21', '4', 'けいはんな線', '近畿日本鉄道'), T('12', '4', 'けいはんな線', '近畿日本鉄道'), T('21', '5', '南北線', '北大阪急行電鉄'), T('12', '5', '南北線', '北大阪急行電鉄')];
  yes(J(thru) === '[2,2,3,3]', 'RB08 有一截寫成軌道、其實一路直通的線：兩截算同一種', J(thru));
  const HK = '北海道旅客鉄道', KY = '九州旅客鉄道', NI = '西日本旅客鉄道', local = [T('11', '2', '釧網線', HK), T('11', '2', '太多線', '東海旅客鉄道'), T('11', '2', '吉備線', NI)], trunk = [T('11', '2', '石北線', HK), T('11', '2', '高山線', '東海旅客鉄道'), T('11', '2', '伯備線', NI)];
  yes(J(local) === '[6,6,6]' && J(trunk) === '[1,1,1]', 'RB19 JR 的地方線（釧網、太多、吉備）跟幹線（石北、高山、伯備）分得開', J([local, trunk]));
  // 同一條線只有一截慢：[慢的那一截, 幹線那一截, 跨過去的]（跨過去的、沒給位置的都當幹線）
  const part = (name, co, slowAt, fastAt) => [T('11', '2', name, co, ...slowAt), T('11', '2', name, co, ...fastAt), T('11', '2', name, co, slowAt[0], fastAt[0]), T('11', '2', name, co)];
  const parts = [
    part('函館線', HK, [[42.9, 140.62], [42.95, 140.6]], [[42.2, 140.3], [42.4, 140.32]]), part('函館線', HK, [[43.18, 140.8], [43.19, 140.9]], [[43.13, 141.2], [43.07, 141.35]]),   // 倶知安那一段｜森—長万部；余市那一段｜小樽—札幌
    part('室蘭線', HK, [[42.8, 141.75], [42.9, 141.77]], [[42.4, 141.1], [42.5, 141.3]]), part('関西線', NI, [[34.76, 135.95], [34.8, 136.1]], [[34.64, 135.55], [34.6, 135.7]]),
    part('長崎線', KY, [[33.0, 130.1], [33.1, 130.15]], [[33.25, 130.2], [33.3, 130.4]]), part('長崎線', KY, [[32.9, 130.08], [32.95, 130.1]], [[32.85, 130.03], [32.8, 129.9]]),   // 肥前鹿島那一段｜佐賀；湯江那一段｜諫早—長崎
  ];
  yes(parts.length === 6 && parts.every((x) => J(x) === '[6,1,1,1]'), 'RB19 只有一截慢的四條線（函館、室蘭、関西、長崎）：慢的那一截跟幹線那一截分得開，跨過去的當幹線', J(parts));
  // 車站檔的那一小段跟路線檔差一點點（丁站往北挪）：差 11 公尺的接到同一條線上最近的端點，差 1.1 公里的不硬接、數出來
  const moved = (d) => buildNet(secs, stas.map((f) => (f.properties.N02_005 === '丁' && f.properties.N02_003 === '甲線' ? G(f.properties, f.geometry.coordinates.map(([x, y]) => [y + d, x])) : f))).stat;
  const [m1, m2] = [moved(0.0001), moved(0.01)];
  yes(m1.stops === 10 && m1.loose === 0 && m2.stops === 9 && m2.loose === 1, 'RB09 車站檔跟路線檔對不起來：300 公尺內接到最近的端點，再遠的不接、數出來', J([m1, m2]));
  const FK = [['高徳線', '予土線', '牟岐線'], ['高徳線', '予土線', '牟岐線', '鳴門線']].map((names) => names.map((n, i) => G({ ...JR, N02_003: n, N02_004: '四国旅客鉄道' }, [[33 + i / 10, 133], [33 + i / 10, 133.1]])));
  const FB = [['12', '別的線'], ['21', '福武線']].map(([k, n]) => G({ N02_001: k, N02_002: '4', N02_003: n, N02_004: '福井鉄道' }, [[36, 136.2], [36.1, 136.2]]));
  yes(/對不到路線檔：鳴門線\|四国旅客鉄道$/.test(why(FK[0], [])) && why(FK[1], []) === '' && /對不到路線檔：福武線\|福井鉄道$/.test(why([FB[0]], [])) && why([FB[1]], []) === '', 'RB22 寫死的線名在路線檔裡找不到（打錯、改名、廢線）：停下並點名；都在就照做、資料裡沒有的公司不管', J([why(FK[0], []), why(FK[1], []), why([FB[0]], []), why([FB[1]], [])]));
  // 每條線是「哪一家 × 10 ＋ 種類」（公司名用假的：真的公司名會去對上面那張表）
  const code = buildNet([
    ['11', '1', '東海道新幹線', '甲社'], ['11', '1', '山陽新幹線', '乙社'], ['11', '1', '九州新幹線', '丙社'], ['11', '1', '東北新幹線', '丁社'], ['11', '2', '東線', '甲社'], ['11', '2', '西線', '乙社'],
    ['12', '4', '本線', '戊社'], ['12', '4', '支線', '戊社'], ['21', '4', '軌道線', '戊社'], ['12', '4', '本線', '己社'], ['12', '5', '本線', '庚社'], ['12', '5', '支線', '庚社'], ['12', '3', '1号線', '辛市'], ['12', '3', '2号線', '辛市'], ['13', '4', '鋼索線', '戊社'],
  ].map(([a, b, n, co], i) => G({ N02_001: a, N02_002: b, N02_003: n, N02_004: co }, [[30 + i, 135], [30 + i, 135.1]])), []).j.line;
  yes(J(code) === J([10, 10, 10, 20, 31, 31, 42, 42, 44, 52, 63, 63, 3, 3, 5]), 'RB21 往西的新幹線算一家、往北的算一家、JR 在來線不分公司算一家、民營與第三部門照公司；地下鐵、公營、纜車每條線都不同家', J(code));
}

// ---------- 半路接出去的線 ----------
{
  const kit = () => { const S = [], T = []; return { S, T, line: (pr, ...pts) => S.push(G(pr, pts)), stop: (pr, name, ...pts) => { S.push(G(pr, pts)); T.push(G({ ...pr, N02_005: name, N02_005c: name, N02_005g: name }, pts)); } }; };
  const make = (k) => { const r = buildNet(k.S, k.T); return { stat: r.stat, net: railNet(r.j) }; };
  const PV2 = { ...PV, N02_003: '丁線' }, XX = { ...PV, N02_003: '戊線', N02_004: '戊鐵道' }, one = at(35.5, 139.001), two = at(35.5, 139.201), three = at(35.601, 139.1), knot = [35.5, 139.1];
  // 一 ── 二 的半路往北接出去到三（一到分岔點 9 公里、分岔點到三 11 公里）
  const main = (k, ...parts) => { k.stop(PV, '一', [35.5, 139], [35.5, 139.002]); for (const q of parts) k.line(PV, ...q); k.stop(PV, '二', [35.5, 139.2], [35.5, 139.202]); };
  const goes = (net) => { const u = railPath(net, one, three), t = railPath(net, one, two); return u && t && Math.abs(km(u) - 20.1) < 0.2 && u.some((q) => metres(q, knot) < 5) && Math.abs(km(t) - 18.1) < 0.2; };
  const a = kit();
  main(a, [[35.5, 139.002], [35.5, 139.05], knot, [35.5, 139.15], [35.5, 139.2]]); a.line(PV, knot, [35.6, 139.1]); a.stop(PV, '三', [35.6, 139.1], [35.602, 139.1]);
  yes(goes(make(a).net), 'RB10 同一條線從另一段的中間接出去、資料裡那一段沒有切開：在那一點切開，兩邊都走得到');
  const b = kit();
  main(b, [[35.5, 139.002], knot], [knot, [35.5, 139.2]]); b.line(PV2, knot, [35.6, 139.1]); b.stop(PV2, '三', [35.6, 139.1], [35.602, 139.1]);
  b.stop(XX, '四', [35.5015, 139.099], [35.5015, 139.101]); b.line(XX, [35.5015, 139.101], [35.55, 139.15]); b.stop(XX, '五', [35.55, 139.15], [35.551, 139.151]);   // 分岔點北邊 170 公尺有別家的車站
  const B = make(b), five = at(35.5505, 139.1505);
  yes(B.stat.forks === 1 && goes(B.net), 'RB20 從別條線的半路分出去、那裡沒有車站：車直接開過去', J(B.stat));
  yes(railPath(B.net, at(35.5015, 139.1), five) && !railPath(B.net, at(35.499, 139.1), three), 'RB20 分岔點不是車站，不能從那裡上車（旁邊那一站照樣可以）');
  yes(!railPath(B.net, one, five) && !railPath(B.net, five, one), 'RB20 也不能在分岔點下車、走去旁邊的車站');
  const c = kit();
  c.stop(PV, '一', [35.5, 139], [35.5, 139.002]); c.line(PV, [35.5, 139.002], [35.5, 139.1]); c.stop(PV, '二', [35.5, 139.1], [35.5, 139.102]);
  c.stop(PV2, '二', [35.5, 139.102], [35.5, 139.104]); c.line(PV2, [35.5, 139.104], [35.5, 139.2]); c.stop(PV2, '三', [35.5, 139.2], [35.5, 139.202]);
  const C = make(c), ct = railPath(C.net, one, two);
  yes(C.stat.forks === 0 && C.stat.nodes === 4 && ct && km(ct) > 17.9, 'RB20 兩條線的月台頭尾相接不算分岔點（本來就在車站換），檔案不多存那一點', J(C.stat));
}

// ---------- 從命令列跑：來源不齊就停、一個檔都不寫 ----------
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tq-rail-')), src = path.join(tmp, 'src'), out = path.join(tmp, 'data/rail/jp.json');
  for (const f of ['scripts/build-rail.mjs', 'js/polyline.js']) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f)); }
  fs.writeFileSync(path.join(tmp, 'package.json'), '{"type":"module"}');
  fs.mkdirSync(src); fs.mkdirSync(path.dirname(out), { recursive: true });
  const put = (k, features) => fs.writeFileSync(path.join(src, FILES[k]), typeof features === 'string' ? features : J({ type: 'FeatureCollection', features }));
  const run = (...a) => { const r = spawnSync(process.execPath, [path.join(tmp, 'scripts/build-rail.mjs'), ...a], { encoding: 'utf8' }); return { code: r.status, err: r.stderr, out: r.stdout }; };
  const old = J({ edge: Array.from({ length: 40000 }, () => 0) });
  const kept = () => fs.readFileSync(out, 'utf8') === old && fs.readdirSync(path.dirname(out)).join() === 'jp.json';
  fs.writeFileSync(out, old);
  // 夠多的一份：一條一條平行的線，每條三站
  const many = [], manyS = [];
  for (let i = 0; many.length < LEAST.section + 10 || manyS.length < LEAST.station + 10; i++) {
    const pr = { ...JR, N02_003: `線${i}` }, la = 30 + (i % 100) * 0.1, lo = 131 + Math.floor(i / 100) * 0.2;
    for (let k = 0; k < 3; k++) {
      const s = [[la, lo + k * 0.02], [la, lo + k * 0.02 + 0.002]];
      many.push(G(pr, s), G(pr, [[la, lo + k * 0.02 + 0.002], [la, lo + k * 0.02 + 0.02]]), G(pr, [[la, lo + k * 0.02 + 0.002], [la + 0.01, lo + k * 0.02 + 0.01]]));
      manyS.push(G({ ...pr, N02_005: `站${i}-${k}`, N02_005c: `${i}-${k}`, N02_005g: `${i}-${k}` }, s));
    }
  }
  const cases = [
    ['RB11 沒給資料夾', () => {}, [], /用法：node scripts\/build-rail\.mjs/],
    ['RB12 少了車站檔', () => { put('section', many); }, [src], /找不到 N02-24_Station\.geojson/],
    ['RB13 檔案壞掉', () => { put('section', many); put('station', '{"features": [' ); }, [src], /N02-24_Station\.geojson 解析不了/],
    ['RB14 沒有 features', () => { put('section', many); put('station', '{}'); }, [src], /N02-24_Station\.geojson 沒有 features/],
    ['RB15 筆數比登記的少', () => { put('section', many.slice(0, 500)); put('station', manyS); }, [src], new RegExp(`N02-24_RailroadSection\\.geojson 只有 500 筆，少於登記的 ${LEAST.section} 筆`)],
    ['RB16 有一筆格式不對', () => { put('section', many); put('station', [...manyS, { type: 'Feature', properties: {}, geometry: null }]); }, [src], new RegExp(`車站第 ${manyS.length + 1} 筆的格式不對`)],
    ['RB17 比上一次少太多', () => { put('section', many); put('station', manyS); }, [src], /比上一次的 40000 段少太多/],
  ];
  for (const [name, set, args, want] of cases) {
    for (const f of fs.readdirSync(src)) fs.unlinkSync(path.join(src, f));
    set();
    const r = run(...args);
    yes(r.code === 1 && want.test(r.err) && /擋下：一個檔都沒寫/.test(r.err) && kept(), `${name} → 停下、講明原因、上一次的輸出一個字都沒動`, J({ code: r.code, err: r.err.slice(0, 200), kept: kept() }));
  }
  fs.unlinkSync(out);
  const r = run(src), made = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
  yes(r.code === 0 && made && made.group.filter((g) => g > 0).length === manyS.length && fs.readdirSync(path.dirname(out)).join() === 'jp.json', 'RB18 來源齊了就寫得出來，每一站都在、沒有留下暫存檔', J({ code: r.code, err: r.err.slice(0, 200) }));
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------- 找路 ----------
const jr = [[35, 139.001], ...curve([35, 139.002], [35, 139.16], 0.03), [35, 139.161], ...mid1, ...mid2, [35, 139.321], ...curve([35, 139.322], [35, 140.4], -0.02), [35, 140.401]];
{
  const p = railPath(net, at(35.001, 139.001), at(35.001, 139.321));
  yes(p && p.every((q) => off(q, jr) < 13.5) && metres(p[0], [35, 139.001]) < 5 && metres(p[p.length - 1], [35, 139.321]) < 5 && km(p) > 29 && km(p) < 32, `RP03 兩站沿著彎彎的鐵軌走，從起點到終點（${p ? km(p).toFixed(1) : '沒有'} 公里）`);
  const r = railPath(net, at(35.001, 139.321), at(35.001, 139.001));
  yes(r && J([...r].reverse()) === J(p), 'RP03 反方向是同一條線倒過來');
  const lim = railPath(net, at(34.949, 139.2405), at(35.0005, 139.1605));       // 南（乙線）→ 乙（甲線）
  yes(lim && lim.some((q) => metres(q, [35, 139.321]) < 200) && off([35, 139.2], lim) < 700 && km(lim) > 25, 'RP04 兩條線立體交叉的那一點不能換車，要到同一個車站才換', lim ? km(lim).toFixed(1) : '');
  const far = railPath(net, at(35, 139.001), at(35, 140.401));
  yes(far && far.every((q) => Math.abs(q[0] - 35.0005) < 0.0002), 'RP05 夠遠：走新幹線', far ? J(far.slice(0, 4)) : '');
  const tram = railPath(net, at(35, 139.161), at(34.9695, 139.3206));
  yes(tram && metres(tram[tram.length - 1], [34.9695, 139.3205]) < 5 && tram.some((q) => metres(q, [35, 139.321]) < 5) && tram.some((q) => metres(q, [34.9975, 139.321]) < 5), 'RP06 不同名字、走得到的兩個車站可以換車（丙 → 丙前）');
}
// 兩條並行的線（第一條在北緯 35、第二條往北約 110 公尺，同一個經度的站是同一個車站群），從頭到尾搭哪一條。
// lines：[[哪一家 × 10 ＋ 種類, [每一段的長度（10 公尺）…]]…]；stops：車站的經度。回每一個經過的點在第幾條線上
// 10 往西的新幹線、20 往北的新幹線、31 JR、36 JR 地方線、42 某私鐵、3 地下鐵與公營、54 路面電車、5 纜車
const ride = (stops, ...lines) => {
  const node = [], group = [], edge = [];
  lines.forEach(([, len], l) => stops.forEach((lng, i) => { node.push([35 + l * 0.001, lng]); group.push(i + 1); if (i && len[i - 1]) edge.push([l, node.length - 2, node.length - 1, len[i - 1], '']); }));
  const p = railPath(railNet({ node: encodeLine(node), group, line: lines.map(([c]) => c), edge }), at(35.0005, stops[0]), at(35.0005, stops[stops.length - 1]));
  return p ? p.map((q) => Math.round((q[0] - 35) * 1000)).join('') : '沒有';
};
{
  const near2 = ride([139, 139.93], [31, [8500]], [20, [8500]]), far2 = ride([139, 140.32], [31, [12000]], [20, [12000]]);
  yes(near2 === '00' && far2 === '11', 'RP05 同樣兩站：85 公里走在來線、不為了短程去搭新幹線，120 公里才搭', J({ near2, far2 }));
  const kinds = [31, 42, 3, 54, 5], pace = [1, 2, 3, 4].map((c) => ride([139, 139.11], [kinds[c], [1000]], [kinds[c - 1], [1000]]));
  yes(J(pace) === J(['11', '11', '11', '11']), 'RP13 一樣長的兩條：JR、民營、公營、路面電車、纜車，前面的優先', J(pace));
  const slow = ride([139, 139.11], [36, [1000]], [31, [1300]]), only = ride([139, 139.11], [36, [1000]], [31, [1700]]);
  yes(slow === '11' && only === '00', 'RP17 JR 的地方線短一點也走幹線；幹線要繞很遠才走地方線', J({ slow, only }));
  const hopOn = ride([139, 139.11, 139.22], [31, [1000, 1000]], [3, [500, 0]]), thru = ride([139, 139.11, 139.22], [31, [1000, 1000]], [31, [700, 0]]), metros = ride([139, 139.11, 139.22], [3, [1000, 1000]], [3, [700, 0]]);
  yes(hopOn === '000' && metros === '000' && thru === '1100', 'RP14 為了省一兩分鐘不換車（地下鐵換另一條地下鐵也算換車）；JR 換 JR 多半直通，省三公里就換', J({ hopOn, metros, thru }));
  // JR 五十公里＋十公里，旁邊的私鐵把那五十公里縮成三十五公里：照樣一路搭 JR（名古屋→高山不先搭名鐵）；縮掉一半以上才換。地下鐵不用這樣算
  const gate = ride([139, 139.55, 139.66], [31, [5000, 1000]], [42, [3500, 0]]), gate2 = ride([139, 139.11, 139.66], [31, [1000, 5000]], [42, [0, 3500]]);
  const worth = ride([139, 139.55, 139.66], [31, [9000, 1000]], [42, [3500, 0]]), metro = ride([139, 139.22, 139.33], [31, [2000, 1000]], [3, [600, 0]]);
  yes(gate === '000' && gate2 === '000' && worth === '1100' && metro === '1100', 'RP16 JR 跟私鐵之間多算一點（兩個方向都是），省得夠多才換；跟地下鐵之間照一般的算', J({ gate, gate2, worth, metro }));
  const west = ride([139, 140, 141], [31, [9000, 9000]], [10, [9000, 0]], [10, [0, 9000]]), split = ride([139, 140, 141], [31, [9000, 9000]], [10, [9000, 0]], [20, [0, 9000]]);
  yes(west === '1122' && split === '000', 'RP18 東海道接山陽新幹線算直通；往西跟往北的新幹線要在東京重新搭一次（名古屋→長野不繞東京）', J({ west, split }));
  const one = railNet({ node: encodeLine([[35, 139], [35, 139.02], [35, 139.2], [35, 139.22]]), group: [1, 2, 3, 4], line: [31], edge: [[0, 0, 1, 182, ''], [0, 1, 2, 1640, ''], [0, 2, 3, 182, '']] }), ends = railPath(one, at(35.001, 139), at(35.001, 139.22));
  yes(ends && ends.length === 4, 'RP15 從最近的車站上車、在最近的車站下車，不走去下一站', J(ends));
}
{
  yes(railPath(net, at(35.05, 139.001), at(35, 139.321)) === null, 'RP07 起點附近沒有車站：不畫');
  yes(railPath(net, at(35.001, 139.0005), at(34.999, 139.0015)) === null, 'RP07 兩點都是同一個車站：不畫');
  const bare = at(35.01, 139.24), close = Math.min(...[[35, 139.161], [35, 139.321], [34.949, 139.24]].map((s) => metres([bare.lat, bare.lng], s)));   // 兩條線交叉的那一點
  yes(close > 6000 && close < 7000 && railPath(net, at(35, 140.401), bare) === null, 'RP08 丁 → 鐵軌經過但沒有站的地方（最近的車站在 6.7 公里外，路程再長也不算附近）：不畫', close.toFixed(0));
  const wide = railNet(buildNet(secs, [...stas]).j), hop = railPath(wide, at(35.0005, 139.1605), at(34.95, 139.2405));   // 直線 9 公里、鐵路要繞 33 公里
  yes(hop && km(hop) > 25 && km(hop) < 35, `RP09 直線 9 公里、鐵路要繞 ${hop ? km(hop).toFixed(1) : '（沒有）'} 公里：還在容許的範圍裡，畫得出來`);
  // 直線 2.7 公里，鐵軌 15.0 與 15.6 公里
  const loop = (len) => railPath(railNet({ node: encodeLine([[35, 139], [35, 139.03]]), group: [1, 2], line: [31], edge: [[0, 0, 1, len, encodeLine([[35.05, 139.015]], [35, 139])]] }), at(35, 139), at(35, 139.03));
  yes(loop(1500) && !loop(1560), 'RP09 繞得太離譜（超過直線的 4.5 倍再加 3 公里）：不畫');
  yes(railPath(net, at(35.04, 139.001), at(35, 140.401)) && !railPath(net, at(35.04, 139.001), at(35, 139.161)), 'RP10 離車站 4.4 公里：路程 128 公里的算得到、15 公里的不算');
}
{
  yes(inJapan(at(35.68, 139.76)) && inJapan(at(43.06, 141.35)) && inJapan(at(26.2, 127.68)) && inJapan(at(33.59, 130.42)), 'RP11 東京、札幌、那霸、博多算日本');
  yes(!inJapan(at(25.03, 121.56)) && !inJapan(at(37.56, 126.98)) && !inJapan(at(35.1, 129.04)) && !inJapan(at(31.2, 121.5)), 'RP11 台北、首爾、釜山、上海不算');
}
{
  const real = globalThis.fetch;
  let n = 0, mode = 'down';
  globalThis.fetch = async () => { n++; if (mode === 'down') throw new Error('offline'); if (mode === '404') return { ok: false, status: 404 }; return { ok: true, json: async () => j }; };
  const a = at(35.001, 139.001), b = at(35.001, 139.321), r1 = await railLine(a, b); mode = '404';
  const r2 = await railLine(a, b); mode = 'up';
  const [r3, r4] = await Promise.all([railLine(a, b), railLine(at(35.05, 139.001), b)]), r5 = await railLine(b, a);
  globalThis.fetch = real;
  yes(r1 === null && r2 === null, 'RP12 鐵路資料載不到（沒網路、沒有這個檔）：回 null，之後再試');
  yes(n === 3 && r3 && r3.length === 1 && r3[0][0] === 0 && J(decodeLine(r3[0][1])) === J(railPath(net, a, b).map(([x, y]) => [Number(x.toFixed(5)), Number(y.toFixed(5))])), 'RP12 載到之後只載一次，回一條不是走路的線', J({ n }));
  yes(J(r4) === '[]' && r5 && r5.length === 1, 'RP12 沒有路可沿：回空的（跟「載不到」分得開）');
}

// ---------- 真的那一份（data/rail/jp.json）：對公開的營業里程 ----------
{
  const f = path.join(ROOT, 'data/rail/jp.json');
  if (!fs.existsSync(f)) yes(false, 'RD01 data/rail/jp.json 不在：這一版的電車段都會是直連線');
  else {
    const jp = JSON.parse(fs.readFileSync(f, 'utf8')), t0 = process.hrtime.bigint(), N = railNet(jp), ms = Number(process.hrtime.bigint() - t0) / 1e6;
    const nSta = jp.group.filter((g) => g > 0).length;
    yes(nSta > 9500 && fs.statSync(f).size < 1.2e6, `RD01 全日本的車站都在（${nSta} 個、${(fs.statSync(f).size / 1024).toFixed(0)} KB，建網 ${ms.toFixed(0)} 毫秒）`);
    // 起、訖、大約幾公里（在來線用公開的營業里程，新幹線用線路實際長度）。容許差 8%（至少 0.5 公里）；
    // 東京→京都只容許 3%：在來線是 513.6 公里，放到 8% 就分不出走的是哪一條。東京→新宿搭地下鐵是 8 公里多，也要分得出來。
    // 北海道那幾條逐站查過（2026-12-23）：小樽 252.5／札幌 286.3／旭川 423.1（函館本線）；南千歳—新千歳空港 2.6、南千歳—トマム 98.6（石勝線）；
    // 洞爺 41.5／沼ノ端 144.0（室蘭本線）、沼ノ端—札幌 62.4（千歳線＋函館本線）
    const S = {
      札幌: at(43.0686, 141.3508), 小樽: at(43.1978, 140.9938), 旭川: at(43.7630, 142.3583), 新千歲機場: at(42.7877, 141.6812), Tomamu: at(43.0607, 142.6167), 洞爺: at(42.5525, 140.7640),
      東京: at(35.6812, 139.7671), 新宿: at(35.6896, 139.7006), 京都: at(34.9858, 135.7588), 大阪: at(34.7025, 135.4959), 博多: at(33.5902, 130.4207), 鹿兒島中央: at(31.5837, 130.5413), 上野: at(35.7141, 139.7774),
    };
    for (const [a, b, want, tol = 0.08] of [['札幌', '小樽', 33.8], ['旭川', '札幌', 136.8], ['新千歲機場', 'Tomamu', 101.2], ['洞爺', '札幌', 164.9], ['東京', '新宿', 10.3], ['東京', '上野', 3.6], ['東京', '京都', 476.3, 0.03], ['大阪', '京都', 42.8], ['博多', '鹿兒島中央', 256.8]]) {
      const p = railPath(N, S[a], S[b]), d = p ? km(p) : 0;
      yes(p && Math.abs(d - want) < Math.max(0.5, want * tol), `RD02 ${a} → ${b}：${d.toFixed(1)} 公里（應該約 ${want}）`);
    }
    const local = railPath(N, S.大阪, S.京都);
    yes(local && local.some((q) => metres(q, [34.8151, 135.5624]) < 400), 'RD03 大阪 → 京都走在來線（經過茨木），不搭新幹線');
    // 選哪一條線：2026-12-23 拿約 210 段常見路線逐條看過，這幾條是那天選錯過的。[起, 訖, 公開的營業里程（容許差 3%；沒查證的不寫）, 一定要經過（400 公尺內）, 為什麼]
    Object.assign(S, {
      函館: at(41.7740, 140.7266), 登別: at(42.4514, 141.1797), 網走: at(44.0201, 144.2554), 北見: at(43.8062, 143.8988), 名古屋: at(35.1720, 136.8814), 岐阜: at(35.4094, 136.7577), 高山: at(36.1414, 137.2513), 岡山: at(34.6656, 133.9174),
      倉敷: at(34.6010, 133.7645), 出雲市: at(35.3605, 132.7550), 松本: at(36.2314, 137.9640), 長野: at(36.6428, 138.1878), 塩尻: at(36.1157, 137.9479), 難波: at(34.6635, 135.5021), 關西機場: at(34.4360, 135.2435), 日光: at(36.7479, 139.6215),
      宇都宮: at(36.5599, 139.8988), 長崎: at(32.7536, 129.8687), 武雄溫泉: at(33.1962, 130.0225), 伊勢市: at(34.4921, 136.7098), 近鐵四日市: at(34.9665, 136.6185), 犬山: at(35.3793, 136.9453), 岩倉: at(35.2783, 136.8735),
      別府: at(33.2803, 131.5007), 大分: at(33.2329, 131.6061), 由布院: at(33.2625, 131.3549), 梅田: at(34.7021, 135.4980), 箕面萱野: at(34.8325, 135.4890), 千里中央: at(34.8089, 135.4950),
    });
    for (const [a, b, want, via, why] of [
      ['函館', '札幌', 318.7, '登別', '走特急走的海線，不走比較短的倶知安那條山線'], ['札幌', '網走', 374.5, '北見', '石北線沒有斷在新旭川'], ['名古屋', '高山', 166.7, '岐阜', '一路搭 JR，不先搭名鐵、也不走太多線'],
      ['東京', '日光', 150, '宇都宮', '搭 JR 到宇都宮接日光線，不在半路換東武'], ['新宿', '松本', 225.1, '塩尻', '走中央線，不繞長野新幹線'], ['名古屋', '長野', 250.8, '塩尻', '走中央線、篠ノ井線，不繞東京'],
      ['岡山', '出雲市', 220.7, '倉敷', '走伯備線特急那條，不走吉備線'], ['博多', '長崎', 0, '武雄溫泉', '接西九州新幹線，不走 2022 年起沒有特急的舊線'], ['名古屋', '伊勢市', 0, '近鐵四日市', '近鐵一路到底'],
      ['難波', '關西機場', 42.8, '', '南海一路到底'], ['名古屋', '犬山', 0, '岩倉', '名鐵犬山線從名古屋本線的半路分出去'], ['別府', '由布院', 0, '大分', '先到大分再折回來，直線的四倍也畫得出來'], ['梅田', '箕面萱野', 0, '千里中央', '北大阪急行有一截寫成軌道，照樣直通'],
    ]) {
      const p = railPath(N, S[a], S[b]), d = p ? km(p) : 0, to = [S[b].lat, S[b].lng];
      yes(p && metres(p[p.length - 1], to) < 600 && (!want || Math.abs(d - want) < want * 0.03) && (!via || p.some((q) => metres(q, [S[via].lat, S[via].lng]) < 400)), `RD04 ${a} → ${b}：${why}（${d.toFixed(1)} 公里${want ? `，應該約 ${want}` : ''}）`);
    }
  }
}

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
