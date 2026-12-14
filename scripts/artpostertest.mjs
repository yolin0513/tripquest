// 行程圖疊字的排版與檢查（npm run artpostertest；scripts/art-poster-lib.mjs、scripts/art-poster.mjs；
// docs/ART_行程海報生圖流程.md 第 1.1、1.4 節）。合成資料表，不用真的行程；秒級（最後一段開一次 node 子程序、用 sharp 合一張小圖）。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（PT01…）給突變的 expect 當錨點；最後一行「N 項通過…」。
// v1.120.0：框照定案成品（不列時間、交通；虛線拉到編號圈）、路上的點依地區分群（PT09）、虛線的檢查（PT10）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildArtPrompt } from '../js/artprompt.js';
import { parseTable, layoutCard, wrapNames, mapDays, snakeDays, buildPoster, checkControls, checkBoxes, checkCover, checkPathHits, checkMarks, checkTextsInTable, checkFieldsDrawn, dayRoutes, geoGroups, checkGroups, kmBetween, GROUP_KM, em, stayGroups, checkGroupsShape, checkInfoDrawn, checkStickers, CONTROL_ITEMS, COLORS } from './art-poster-lib.mjs';

let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = JSON.stringify;

// PT01 每一項檢查的對照組（抓得到、也放行得了）
yes(checkControls().length === 0, 'PT01 檢查 A～J、合併框 的對照組都過', J(checkControls()));
// 報告印的對照組項目（CONTROL_ITEMS）跟 checkControls 裡真的有的項目一一對上（v1.121.0：以前報告寫死「A～J」，I 根本沒有對照組）
const ctlSrc = [...String(checkControls).matchAll(/bad\.push\('([^']+)'\)/g)].map((m) => m[1]);
yes(ctlSrc.length >= 10 && J([...ctlSrc].sort()) === J([...CONTROL_ITEMS].sort()), 'PT01 報告印的對照組項目跟 checkControls 裡的項目一一對上', J({ ctlSrc, CONTROL_ITEMS }));

// PT02 資料表從真實入口來：App 的「複製行程圖提示詞」（buildArtPrompt）的 ② 那一塊
const trip = { id: 't1', title: '合成冬日小旅行', region: '', startDate: '2031-01-10', endDate: '2031-01-12' };
const spots = [
  { id: 'a', day: 1, name: '合成港町' },
  { id: 'b', day: 1, name: '合成運河', legFrom: 'a', legMode: 'walk' },
  { id: 'c', day: 2, name: '合成花田' },
  { id: 'd', day: 2, name: '合成湖', legFrom: 'c', legMode: 'train' },
  { id: 'e', day: 3, name: '合成雪山' },
];
const stays = [{ name: '合成溫泉旅館', checkIn: '2031-01-10', checkOut: '2031-01-12' }, { name: '合成站前旅館', checkIn: '2031-01-12', checkOut: '2031-01-13' }];
const out = buildArtPrompt({ trip, place: '合成道', spots, stays, timeOf: (s) => (s.id === 'b' ? '14:30' : ''), legTimes: new Map([['c>d', { text: '約 40 分' }]]) });
const md = out.split(/^② .*$/m)[1].split(/^-----$/m)[1];
const T = parseTable(md);
yes(T.title === '合成冬日小旅行' && T.days.length === 3 && T.days[0].spots[1].name === '合成運河' && T.days[0].spots[1].time === '14:30' && T.days[0].spots[1].leg === '走路'
  && T.days[1].spots[1].leg === '鐵路 約 40 分' && T.days[0].stay === '合成溫泉旅館' && T.days[2].stay === '合成站前旅館' && T.days[0].date === '2031-01-10' && T.days[2].n === 3,
  'PT02 讀得懂 App 複製出來的資料表（站名、時間、交通、住宿、每天的日期）', J(T));

// PT03 行程框（定案成品的樣子）：高度照內容；站名用「・」接、名字不拆；太長的名字才拆
const d4 = { spots: [1, 2, 3, 4, 5, 6].map((i) => ({ i, name: `合成站名${i}`, time: '09:00', leg: '走路' })), stay: '合成旅館' };
const d2 = { spots: d4.spots.slice(0, 2), stay: '合成旅館' };
const L4 = layoutCard(d4, 260), L2 = layoutCard(d2, 260);
yes(L4.h > L2.h + 20, 'PT03 框高照站數長高（不是固定高度）', J({ h4: L4.h, h2: L2.h }));
const lines = wrapNames(d4.spots.map((s) => s.name), 16, 232);
yes(lines.length >= 2 && lines.flat().join('|') === d4.spots.map((s) => s.name).join('|') && lines.every((ln) => em(ln.join('・') + '・') * 16 <= 232),
  'PT03 站名用「・」接成幾行：名字不拆開、每行都放得下', J(lines));
const longL = wrapNames(['合成甲', '合成一個名字非常非常非常非常長的觀景台'], 16, 150);
yes(longL.length >= 3 && longL.flat().join('') === '合成甲合成一個名字非常非常非常非常長的觀景台', 'PT03 一個名字本身比一行長才拆開（拆完接起來還是原字）', J(longL));

// PT09 依地區分群（第 1.4 節）
yes(GROUP_KM === 15, 'PT09 分群門檻 15 公里', String(GROUP_KM));
const kmA = kmBetween([43.0, 141.0], [43.1, 141.0]);
yes(kmA > 10.5 && kmA < 11.6, 'PT09 距離用大圓距離（緯度差 0.1 度約 11 公里）', String(kmA));
// 單一連結：甲乙 10 公里、乙丙 10 公里、甲丙 20 公里 → 同一群；丁離丙 16 公里 → 另一群
const g1 = geoGroups({ 甲: [43.0, 141.0], 乙: [43.09, 141.0], 丙: [43.18, 141.0], 丁: [43.324, 141.0] });
yes(g1.length === 2 && g1.find((g) => g.includes('甲')).sort().join() === ['甲', '乙', '丙'].sort().join() && g1.find((g) => g.includes('丁')).length === 1,
  'PT09 單一連結：彼此連得到（15 公里內一站接一站）的算同一個點；超過 15 公里的另成一點', J(g1));
const geo = { 合成港町: [43.0, 141.0], 合成運河: [43.05, 141.0], 合成溫泉旅館: [43.0, 142.0], 合成湖: [43.02, 142.02], 合成花田: [42.5, 141.5], 合成雪山: [42.52, 141.52], 合成站前旅館: [43.01, 141.01] };
const at = { 合成港町: '港', 合成運河: '港', 合成溫泉旅館: '湖', 合成湖: '湖', 合成花田: '山', 合成雪山: '山', 合成站前旅館: '港' };
yes(checkGroups(at, geo).length === 0, 'PT09 H：照門檻分好的放行', J(checkGroups(at, geo)));
yes(checkGroups({ ...at, 合成運河: '湖' }, geo).some((s) => s.includes('15 公里內卻分成不同點')), 'PT09 H：同一個地區（15 公里內）分成兩個點會擋', J(checkGroups({ ...at, 合成運河: '湖' }, geo)));
yes(checkGroups({ ...at, 合成花田: '港', 合成雪山: '港' }, geo).some((s) => s.includes('相距超過 15 公里')), 'PT09 H：距離遠的併進同一個點會擋（例如旭川併進札幌）', J(checkGroups({ ...at, 合成花田: '港', 合成雪山: '港' }, geo)));
const { 合成花田: _drop, ...geoMiss } = geo;
yes(checkGroups(at, geoMiss).includes('沒有位置：合成花田'), 'PT09 H：有名字沒寫位置會擋（不當成通過）');
const R = dayRoutes(T, at);
yes(J(R.seqs) === J([['港', '湖'], ['湖', '山', '湖'], ['湖', '山', '港']]) && R.missing.length === 0,
  'PT09 每天的點：從前一晚住的地方出發 → 各站 → 當晚住宿；同一地區的好幾站併成一個點；遠的另成一點（一天可以好幾個點）', J(R.seqs));
yes(dayRoutes(T, { ...at, 合成雪山: undefined }).missing.join() === '合成雪山', 'PT09 有站沒對到點：點名哪一個（不默默跳過）');

// PT04 真實地圖版的車道：同一段被兩天走過 → 兩條並排；同一天來回 → 同一條
const nodes = { 港: [300, 600], 湖: [700, 700], 山: [500, 1000] };
const N2 = { 甲: [100, 100], 乙: [400, 100], 丙: [400, 400] };
const [r1, r2] = mapDays(N2, [['甲', '乙'], ['乙', '甲', '乙']], { lane: 17 });
const mid = (pts) => pts[Math.floor(pts.length / 2)];
const gap = Math.abs(mid(r1)[1] - mid(r2.slice(0, r2.length / 2))[1]);
yes(gap > 15 && gap < 19, 'PT04 車道：同一段兩天都走，分成兩條並排（間距＝車道寬）', J({ gap }));
const half = r2.length / 2, go = r2.slice(0, half), back = r2.slice(half).reverse();
yes(go.every((p, i) => Math.hypot(p[0] - back[i][0], p[1] - back[i][1]) < 0.01), 'PT04 同一天來回走同一段：兩趟疊成同一條車道', J([go[3], back[3]]));
const [solo] = mapDays(N2, [['乙', '丙']], { lane: 17 });
yes(Math.abs(mid(solo)[0] - 400) < 0.5, 'PT04 只有一天走的段落不偏移（走在兩點的連線上）', J(mid(solo)));
const bent = mapDays(N2, [['甲', '丙']], { bends: { '甲>丙': [[100, 400]] } })[0];
const bentR = mapDays(N2, [['丙', '甲']], { bends: { '甲>丙': [[100, 400]] } })[0];
yes(bent.some((p) => p[0] < 120 && p[1] > 300) && bentR.some((p) => p[0] < 120 && p[1] > 300) && Math.hypot(bentR[0][0] - 400, bentR[0][1] - 400) < 0.01,
  'PT04 繞路：bends 寫的經過點有照走（兩個方向寫哪一個都可以）', J([bent.slice(0, 2), bentR.slice(0, 2)]));

// PT07 沿路示意版：蛇行的路照住宿點切成每天一段、首尾相接
const sd = snakeDays([[50, 100], [900, 100], [900, 400], [50, 400]], 60, [[900, 250], [500, 400]], 3);
yes(sd.length === 3 && sd.every((p) => p.length > 10) && Math.hypot(sd[0].at(-1)[0] - sd[1][0][0], sd[0].at(-1)[1] - sd[1][0][1]) < 0.01, 'PT07 沿路示意版：切成每天一段、前一天的終點是下一天的起點', J(sd.map((p) => [p[0], p.at(-1)])));

// PT05 整張（真實地圖版）：合成的版面全過；框照定案成品（不畫時間、交通）；點不標名字
const spec = {
  mode: 'map', size: [1024, 1536], title: [262, 20, 500, 120], road: 14, badgeR: 15,
  nodes, at, geo,
  cards: [[20, 160, 300, 0], [700, 160, 300, 0], [600, 1200, 400, 0]],
  mascots: { 合成甲: [100, 900, 100, 120], 合成乙: [800, 900, 100, 120] },
};
const P = buildPoster(md, spec);
yes(P.ok && P.res.A.length === 0 && P.res.B.length === 0 && P.res.H.length === 0, 'PT05 合成版面：A～H 全過、字全對、欄位全上', P.report.join(' | ').replace(/\n/g, ' '));
yes(!P.drawn.some((s) => /14:30|走路|鐵路|約 40 分/.test(s)) && T.days[0].spots[1].time === '14:30', 'PT05 框不畫時間、不畫交通（表裡有，照定案成品不列）', J(P.drawn));
yes(P.drawn.filter((s) => s === '合成港町').length === 1 && P.drawn.filter((s) => s === '合成溫泉旅館').length === 2,
  'PT05 點旁不標名字：站名只出現在框裡（港町 1 次；溫泉旅館連住兩晚、兩個框各 1 次）', J(P.drawn));
const dotN = (P.svg.match(/data-mark="dot"/g) || []).length;
yes(dotN === 3, 'PT05 路上的白點一個地區一個（7 個名字 → 3 個點）', String(dotN));
yes(P.cards[0].rows.some((r) => r.t === 'stops' && r.names.join() === '合成港町,合成運河') && P.svg.includes('合成港町・合成運河'), 'PT05 框裡站名用「・」接成一行', J(P.cards[0].rows));
const arrows = [...P.svg.matchAll(/data-mark="arrow1" transform="translate\(([\d.]+) ([\d.]+)\)/g)].map((m) => [+m[1], +m[2]]);
const minGap = Math.min(...arrows.flatMap((a, i) => arrows.slice(i + 1).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))));
yes(arrows.length >= 2 && minGap >= 14 * 2.5, 'PT05 同一天來回：箭頭不疊成 X（同一天的箭頭彼此隔開）', J({ n: arrows.length, minGap }));

// PT10 虛線：從自己那天的框邊拉到編號圈、停在圈外；spec.leaders 的轉折點有照走
const inRectEdge = (p, c) => p[0] >= c.x - 0.01 && p[0] <= c.x + c.w + 0.01 && p[1] >= c.y - 0.01 && p[1] <= c.y + c.h + 0.01
  && (Math.abs(p[0] - c.x) < 0.01 || Math.abs(p[0] - c.x - c.w) < 0.01 || Math.abs(p[1] - c.y) < 0.01 || Math.abs(p[1] - c.y - c.h) < 0.01);
// v1.121.0：編號圈的外框改成方框（合併框是膠囊），虛線停在外框外 1～3.5 的地方
const toRect = (p, [x, y, w, h]) => Math.hypot(Math.max(x - p[0], 0, p[0] - x - w), Math.max(y - p[1], 0, p[1] - y - h));
yes(P.leaders.every((l, k) => l && inRectEdge(l[0], P.cards[k]) && toRect(l.at(-1), P.badgeBoxOf(k)) > 1 && toRect(l.at(-1), P.badgeBoxOf(k)) < 3.5) && (P.svg.match(/data-mark="leader/g) || []).length === 3,
  'PT10 虛線從那天的框邊出發、停在編號圈外（每天一條）', J(P.leaders.map((l) => [l[0], l.at(-1)])));
const PV = buildPoster(md, { ...spec, leaders: [[60, 640], null, null] });
yes(J(PV.leaders[0][1]) === J([60, 640]) && PV.leaders[0][0][1] === PV.cards[0].y + PV.cards[0].h, 'PT10 轉折點：先走到 spec.leaders 寫的點再斜到編號圈', J(PV.leaders[0]));

const PV2 = buildPoster(md, { ...spec, leaders: [[[60, 640], [200, 700]], null, null] });
yes(J(PV2.leaders[0].slice(1, 3)) === J([[60, 640], [200, 700]]), 'PT10 轉折點可以一串：照順序走', J(PV2.leaders[0]));
// PT05 窄框：住宿名在框裡換成兩行，B 照樣認得「畫了」（兩行接起來比）
const narrow = buildPoster(md, { ...spec, cards: [[20, 160, 300, 0], [700, 160, 300, 0], [600, 1200, 110, 0]] });
const stayRows = narrow.cards[2].rows.filter((r) => r.t === 'stay');
yes(stayRows.length >= 2 && narrow.res.B.length === 0, 'PT05 窄框：住宿名拆成兩行，B 不誤判沒畫到', J({ rows: stayRows.map((r) => r.s), B: narrow.res.B }));

// PT06 檢查真的會擋（從 buildPoster 進去，不只內層函式）
const bad = (patch) => buildPoster(md, { ...spec, ...patch }).res;
yes(bad({ cards: [[20, 160, 300, 0], [250, 160, 300, 0], [600, 1200, 400, 0]] }).C.length > 0, 'PT06 C 框疊框會擋');
yes(bad({ mascots: { 合成甲: [30, 180, 60, 60] } }).D.length > 0, 'PT06 D 框蓋到吉祥物會擋');
yes(bad({ mascots: { 合成甲: [380, 600, 40, 40] } }).E.some((s) => !s.startsWith('虛線')), 'PT06 E 路穿過吉祥物會擋');
// 路的中線從吉祥物外框旁經過：中線沒碰到、但路有寬度 → 要擋（路寬算進去）。第 3 天「山→港」那段只有一天走、不偏移
const sp = mapDays(nodes, [['山', '港']])[0], spm = sp[Math.floor(sp.length / 2)];
const nearRoad = { 合成甲: [spm[0] + 7, spm[1] - 5, 30, 10] };
yes(bad({ mascots: nearRoad }).E.includes('合成甲') && checkPathHits(sp, [nearRoad.合成甲], ['x'], 0).length === 0, 'PT06 E 路寬：中線沒碰到、路的寬度蓋到也擋', J(bad({ mascots: nearRoad }).E));
// 只有虛線經過的地方（第 1 天的虛線：框 1 右下 → 第 1 天的編號圈）
const l1 = P.leaders[0], lm = [(l1[0][0] + l1.at(-1)[0]) / 2, (l1[0][1] + l1.at(-1)[1]) / 2];
const onlyLeader = { 合成甲: [lm[0] - 6, lm[1] - 6, 12, 12] };
yes(bad({ mascots: onlyLeader }).E.join() === '虛線1×合成甲' && checkPathHits(P.dayPts.flat(), [onlyLeader.合成甲], ['x'], 10.5).length === 0, 'PT06 E 虛線穿過吉祥物也擋（路沒碰到）', J(bad({ mascots: onlyLeader }).E));
yes(bad({ cards: [[20, 160, 300, 0], [700, 160, 300, 0], [380, 560, 300, 0]] }).F.some((s) => !s.startsWith('虛線')), 'PT06 F 路穿過框會擋');
yes(bad({ cards: [[20, 160, 300, 0], [700, 160, 300, 0], [lm[0] - 100, lm[1] - 20, 200, 0]] }).F.some((s) => s.startsWith('虛線1×框3')) && bad({}).F.length === 0,
  'PT06 F 虛線穿過別天的框會擋（自己那天的框是起點，不算）', J(bad({ cards: [[20, 160, 300, 0], [700, 160, 300, 0], [lm[0] - 100, lm[1] - 20, 200, 0]] }).F));
yes(bad({ badges: [P.badges[0], [P.badges[0][0] + 5, P.badges[0][1]], null] }).G.length > 0, 'PT06 G 編號圈疊編號圈會擋');
yes(bad({ badges: [nodes.港, null, null] }).G.some((s) => s.includes('點港')), 'PT06 G 編號圈蓋到路上的白點會擋');
yes(bad({ at: { ...at, 合成運河: '湖' } }).H.length > 0, 'PT06 H 分群不照規則會擋（從 buildPoster 進去）');
let threw = '';
try { buildPoster(md, { ...spec, at: { ...at, 合成雪山: undefined } }); } catch (e) { threw = e.message; }
yes(/沒有對到地圖上的點.*合成雪山/.test(threw), 'PT06 有名字沒對到點：停下並點名', threw);
yes(checkTextsInTable(['合成港町', '合成不存在'], md).length === 1 && checkFieldsDrawn(['合成冬日小旅行'], T).length > 5, 'PT06 A 表外的字、B 漏畫的欄位都抓得到');
yes(checkBoxes([[0, 0, 10, 10]], 100, 100).length === 0 && checkCover({ 甲: [0, 0, 5, 5] }, [[50, 50, 5, 5]], ['框']).length === 0 && checkPathHits([[0, 0]], [[50, 50, 5, 5]], ['甲'], 5).length === 0 && checkMarks([]).length === 0,
  'PT06 對照：沒問題的輸入放行');

// ---------- v1.121.0（Yolin 12-14 看過 poster11a、11c 選 B「連住同一地的幾天合成一個框」；12-14「空白處可以放美食、或是天氣提醒等等資訊」） ----------
// PT11 合併框：連住同一間的連續幾天併一框；沒寫住宿的那天，結束在前一組住宿那個點就併進去，不然自己一框
yes(J(stayGroups(T)) === '[[0,1],[2]]', 'PT11 合併框：連住同一間的兩天併成一組、換住宿另起一組', J(stayGroups(T)));
const noStay = parseTable(md.replace('  住宿：合成站前旅館\n', ''));
const tNo = { ...noStay, days: noStay.days.map((d, k) => (k === 1 ? { ...d, stay: '' } : d)) };   // 第 2 天沒寫住宿（第 1 天住溫泉旅館、第 2 天結束在合成湖）
yes(J(stayGroups(tNo, at)) === '[[0,1],[2]]' && J(stayGroups(tNo, { ...at, 合成湖: '山' })) === '[[0],[1],[2]]',
  'PT11 合併框：沒寫住宿的那天結束在前一晚住宿同一個點才併進去，結束在別處就自己一框', J([stayGroups(tNo, at), stayGroups(tNo, { ...at, 合成湖: '山' })]));
yes(checkGroupsShape([[0, 1], [2]], 3).length === 0 && checkGroupsShape([[0], [2]], 3).length === 1 && checkGroupsShape([[1, 0], [2]], 3).length === 1 && checkGroupsShape([[0, 1, 2], []], 3).some((s) => s.includes('空的一組')),
  'PT11 合併框的分組：照順序把每天分一次才放行（漏一天、順序錯、空的一組都擋）');
const mSpec = { ...spec, groups: 'auto', cards: [[20, 160, 300, 0], [600, 1200, 400, 0]] };
// 分組或框數被改壞時 buildPoster 會丟例外：接住、讓後面照樣跑（突變時只紅該紅的那幾條，不整支崩潰）
const tryBuild = (m, sp) => { try { return buildPoster(m, sp); } catch (e) { return { ok: false, err: e.message, cards: [], badgeText: [], svg: '', drawn: [], groups: null, res: { B: ['丟例外：' + e.message], C: [], J: [] }, report: [e.message] }; } };
const PM = tryBuild(md, mSpec);
yes(PM.ok && PM.cards.length === 2 && PM.badgeText.join() === '1-2,3' && PM.svg.includes('第 1～2 天') && PM.svg.includes('2031-01-10～2031-01-11'),
  'PT11 合併框從 buildPoster 進去：2 個框、框頭「第 1～2 天」＋日期區間、編號圈「1-2」', PM.report.join(' | '));
yes(PM.drawn.filter((s) => s === '合成溫泉旅館').length === 1 && PM.res.B.length === 0, 'PT11 合併框：連住的住宿只寫一次、B 照合併框查（每組頭尾兩天）', J(PM.drawn));
const PMd = tryBuild(md.replace('1. 合成花田', '1. 合成港町'), mSpec);   // 第 2 天又去港町：同一框裡只列一次
yes(PMd.drawn.filter((s) => s === '合成港町').length === 1 && PMd.drawn.includes('合成湖'),'PT11 合併框：同一個站名只列一次（連住那幾天重複去的站）', J(PMd.drawn));
// 三天連住同一間：中間那天的「第 2 天」與日期不畫在框上，B 只照每組頭尾兩天查（兩天一組時頭尾就是全部，分不出照合併查還是照單日查）
const PM3 = tryBuild(md.replace('住宿：合成站前旅館', '住宿：合成溫泉旅館'), { ...mSpec, cards: [[20, 160, 300, 0]] });
yes(J(PM3.groups) === '[[0,1,2]]' && !PM3.drawn.includes('第 2 天') && PM3.res.B.length === 0,
  'PT11 合併框三天一組：中間那天不畫框頭，B 照頭尾兩天查', J({ groups: PM3.groups, B: PM3.res.B }));
let gThrew = '';
try { buildPoster(md, { ...mSpec, groups: [[0], [2]] }); } catch (e) { gThrew = e.message; }
yes(/groups 要照順序把第 1～3 天各分一次/.test(gThrew), 'PT11 合併框分組不對：停下並講明（不出圖）', gThrew);
let cThrew = '';
try { buildPoster(md, { ...mSpec, cards: spec.cards }); } catch (e) { cThrew = e.message; }
yes(/框的位置 3 個，合併後 2 組/.test(cThrew), 'PT11 合併框：框的位置數跟組數不一樣就停下', cThrew);

// PT12 框頭：日期擺不下就換到色塊下面一行；下一行也放不下，C 擋（以前窄框的日期超出框邊 C 不會擋）
const hd = { a: { n: 1, date: '2031-01-10' }, b: { n: 2, date: '2031-01-11' }, spots: [{ name: '合成甲' }] };
const wideH = layoutCard(hd, 400), midH = layoutCard(hd, 200), thinH = layoutCard(hd, 150);   // 150：色塊放得下、日期在下一行也放不下
yes(!wideH.dateBelow && !wideH.headOver && midH.dateBelow && !midH.headOver && thinH.headOver && midH.h > wideH.h,
  'PT12 框頭：寬框日期跟色塊同一行、擺不下換到下一行（框長高）、下一行也放不下記下來', J({ wideH: [wideH.dateBelow, wideH.headOver], midH: [midH.dateBelow, midH.headOver], thinH: thinH.headOver }));
const thinP = tryBuild(md,{ ...mSpec, cards: [[20, 160, 150, 0], [600, 1200, 400, 0]] });
yes(thinP.res.C.some((s) => s.startsWith('框1 框頭放不下')) && !thinP.ok, 'PT12 框頭放不下：C 擋、不出圖', J(thinP.res.C));

// PT13 顏色：12 個、兩兩分得出來（CIE Lab 距離 ≥ 20），超過 12 個框就停下（以前 7 個、第 8 天起重複）
const lab = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92));
  const F = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = F((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = F(r * 0.2126 + g * 0.7152 + b * 0.0722), z = F((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const gaps = COLORS.flatMap((a, i) => COLORS.slice(i + 1).map((b) => ({ a, b, d: Math.hypot(...lab(a).map((v, j) => v - lab(b)[j])) })));
const minGap13 = gaps.reduce((m, g) => (g.d < m.d ? g : m));
yes(COLORS.length === 12 && new Set(COLORS).size === 12 && gaps.length === 66 && minGap13.d >= 20, 'PT13 顏色 12 個、兩兩分得出來（Lab 距離最小的一對 ≥ 20）', J({ n: COLORS.length, pairs: gaps.length, minGap13 }));
const md13 = ['標題：合成', ...Array.from({ length: 13 }, (_, k) => `第 ${k + 1} 天\n  1. 合成港町`)].join('\n') + '\n';
let colThrew = '';
try { buildPoster(md13, { ...spec, cards: Array.from({ length: 13 }, (_, k) => [10, 10 + k * 100, 100, 0]) }); } catch (e) { colThrew = e.message; }
yes(/框 13 個，顏色只有 12 個/.test(colThrew), 'PT13 超過 12 個框：停下（不讓顏色重複）', colThrew);

// PT14 資訊區（美食、天氣）：內容從委託資料來、不算進 A／B；每一段都畫了（I）；超出框邊或疊到框 C 擋
const info = { sections: [{ title: '合成美食', rows: [['合成港町', '合成甲料理・合成乙甜點'], ['合成湖', '合成丙麵']] }, { title: '合成天氣', note: '往年 1 月平均', rows: [['氣溫', '合成 −5～0°C'], '合成防滑'] }],
  boxes: [[20, 1330, 400, 0], [440, 1330, 220, 0]] };
const PI = buildPoster(md, { ...spec, info });
const allInfo = ['合成美食', '合成甲料理', '合成丙麵', '合成天氣', '往年 1 月平均', '氣溫', '合成 −5～0°C', '合成防滑'];
yes(PI.ok && PI.res.I.length === 0 && PI.res.A.length === 0 && allInfo.every((s) => PI.infoDrawn.join('').includes(s)) && !PI.drawn.some((s) => s.includes('合成甲料理')),
  'PT14 資訊區：每一段都畫了（I）、資訊區的字另外記（不混進 A 查的字）', PI.report.join(' | '));
const PIn = buildPoster(md, { ...spec, info: { ...info, boxes: [[20, 1330, 200, 0], [440, 1330, 220, 0]] } });
const nRows = PIn.infoBlocks[0].rows;
yes(PI.infoBlocks[0].rows.length === 2 && nRows.length === 3 && nRows[0].s === '合成甲料理・' && nRows[1].s === '合成乙甜點' && PIn.infoBlocks[0].h > PI.infoBlocks[0].h && PIn.res.I.length === 0,
  'PT14 資訊區：窄框裡的內容照「・」分段換行（行尾留「・」）、框照內容長高', J([PI.infoBlocks[0].rows.map((r) => r.s), nRows.map((r) => r.s)]));
const PIs = buildPoster(md, { ...spec, info: { sections: [{ title: '合成天氣', rows: [['氣溫', '合成 −5～0°C']] }], boxes: [[20, 1330, 130, 0]] } });
yes(PIs.infoBlocks[0].rows.length >= 2 &&!PIs.infoBlocks[0].rows.some((r) => r.s.endsWith('・')) && PIs.res.I.length === 0,
  'PT14 資訊區：一段太長拆到下一行時，行尾不加「・」（加了就變成兩段、I 也認不得）', J(PIs.infoBlocks[0].rows.map((r) => r.s)));
const iMiss = (x) => checkInfoDrawn(info.sections, PI.infoDrawn.filter((s) => s !== x)).join();
yes(iMiss('往年 1 月平均') === '往年 1 月平均', 'PT14 I：漏畫一段（註）就點名那一段', iMiss('往年 1 月平均'));
yes(iMiss('合成天氣') === '合成天氣', 'PT14 I 漏標題：點名', iMiss('合成天氣'));
yes(iMiss('氣溫') === '氣溫', 'PT14 I 漏標籤（陣列列的第一欄）：點名', iMiss('氣溫'));
yes(iMiss('合成防滑') === '合成防滑', 'PT14 I 漏字串列：點名', iMiss('合成防滑'));
const PIo = buildPoster(md, { ...spec, info: { ...info, sections: [{ title: '合成一個標題非常非常非常長的美食區', rows: [['合成港町', '合成甲料理']] }], boxes: [[20, 1300, 200, 0]] } });
yes(PIo.res.C.includes('資訊1 有一行超出框邊'), 'PT14 資訊區有一行超出框邊：C 擋', J(PIo.res.C));
const PIc = buildPoster(md, { ...spec, info: { ...info, boxes: [[620, 1210, 300, 0], [20, 1330, 220, 0]] } });
yes(PIc.res.C.some((s) => /^\d+×\d+$/.test(s)) && PIc.res.D.length === 0 && !PIc.ok, 'PT14 資訊區疊到行程框：C 擋', J(PIc.res.C));
let infoThrew = '';
try { buildPoster(md, { ...spec, info: { ...info, boxes: [info.boxes[0]] } }); } catch (e) { infoThrew = e.message; }
yes(/資訊區第 2 塊沒有位置/.test(infoThrew), 'PT14 資訊區少寫位置：停下並點名第幾塊', infoThrew);

// PT15 美食小圖（spec.stickers）：J 四種（出界、蓋框、疊吉祥物、彼此疊）各自抓得到、乾淨的放行；小圖也當吉祥物給路、虛線查（E）
const st = (name, at4) => ({ name, box: at4 });
const j0 = checkStickers([st('甲', [400, 300, 50, 50])], { 合成甲: [100, 900, 100, 120] }, [[20, 160, 300, 100]], ['框1'], 1024, 1536);
const jOut = checkStickers([st('甲', [1000, 300, 50, 50])], {}, [], [], 1024, 1536);
const jBox = checkStickers([st('甲', [300, 200, 50, 50])], {}, [[20, 160, 300, 100]], ['框1'], 1024, 1536);
const jMas = checkStickers([st('甲', [180, 880, 50, 50])], { 合成甲: [100, 900, 100, 120] }, [], [], 1024, 1536);
const jTwo = checkStickers([st('甲', [400, 300, 50, 50]), st('乙', [440, 340, 50, 50])], {}, [], [], 1024, 1536);
// 每一支各一條斷言（突變拿掉哪一支，只紅那一條）
yes(j0.length === 0, 'PT15 J 放行：不出界、不蓋框、不疊吉祥物的小圖放行', J(j0));
yes(jOut.join() === '甲 出界', 'PT15 J 出界：點名', J(jOut));
yes(jBox.join() === '甲×框1', 'PT15 J 蓋框：點名哪個框', J(jBox));
yes(jMas.join() === '甲×合成甲', 'PT15 J 疊吉祥物：點名哪一隻', J(jMas));
yes(jTwo.join() === '甲×乙', 'PT15 J 互疊：點名哪兩張', J(jTwo));
const stOk = [{ name: '合成甲吃麵', file: 'st.png', at: [420, 300, 60, 60] }];
const PS = buildPoster(md, { ...spec, stickers: stOk });
yes(PS.ok && PS.stickers.length === 1 && PS.res.J.length === 0, 'PT15 美食小圖擺在空處：全過', PS.report.join(' | '));
yes(buildPoster(md, { ...spec, stickers: [{ ...stOk[0], at: [250, 200, 60, 60] }] }).res.J.some((s) => s.startsWith('合成甲吃麵×框1')), 'PT15 美食小圖蓋到行程框：J 擋（從 buildPoster 進去）');
const onRoad = P.dayPts[2][Math.floor(P.dayPts[2].length / 2)];
yes(buildPoster(md, { ...spec, stickers: [{ ...stOk[0], at: [onRoad[0] - 20, onRoad[1] - 20, 40, 40] }] }).res.E.includes('合成甲吃麵'), 'PT15 路穿過美食小圖：E 擋（小圖跟吉祥物一樣不給路壓）');
let stThrew = '';
try { buildPoster(md, { ...spec, stickers: [{ name: '合成甲吃麵', file: 'st.png', at: [1, 2, 3] }] }); } catch (e) { stThrew = e.message; }
yes(/美食小圖第 1 張要寫 file 與 at/.test(stThrew), 'PT15 美食小圖位置寫錯：停下並點名第幾張', stThrew);

// PT08 命令列入口：檢查全過才寫成品；沒過回 3、不寫成品；--draft 只寫草稿檔名
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'artposter-'));
try {
  const sharp = (await import('sharp')).default;
  await sharp({ create: { width: 1024, height: 1536, channels: 3, background: '#f4efe4' } }).png().toFile(path.join(tmp, 'bg.png'));
  fs.writeFileSync(path.join(tmp, 'table.txt'), md);
  const run = (s, extra = []) => { fs.writeFileSync(path.join(tmp, 'spec.json'), J({ ...s, table: 'table.txt', bg: 'bg.png', out: 'out.png', texts: 'texts.txt' })); return spawnSync(process.execPath, [path.join(here, 'art-poster.mjs'), path.join(tmp, 'spec.json'), ...extra], { encoding: 'utf8' }); };
  const okRun = run(spec);
  yes(okRun.status === 0 && fs.existsSync(path.join(tmp, 'out.png')) && fs.readFileSync(path.join(tmp, 'texts.txt'), 'utf8').includes('合成溫泉旅館'), 'PT08 入口：全過才寫成品與字表', okRun.stdout.slice(-300).replace(/\n/g, ' | '));
  fs.rmSync(path.join(tmp, 'out.png'), { force: true });
  const badSpec = { ...spec, badges: [P.badges[0], [P.badges[0][0] + 5, P.badges[0][1]], null] };
  const ng = run(badSpec);
  yes(ng.status === 3 && !fs.existsSync(path.join(tmp, 'out.png')) && /G 編號圈.*編號1×編號2/.test(ng.stdout), 'PT08 入口：檢查沒過回 3、不寫成品、講明哪一項', `${ng.status} ${ng.stdout.slice(-300).replace(/\n/g, ' | ')}`);
  const dr = run(badSpec, ['--draft']);
  yes(dr.status === 3 && fs.existsSync(path.join(tmp, 'out-draft.png')) && !fs.existsSync(path.join(tmp, 'out.png')), 'PT08 入口：--draft 只寫草稿檔名、不寫成品', `${dr.status} ${dr.stdout.slice(-200).replace(/\n/g, ' | ')}`);
  // v1.121.0：資訊區的內容從 spec.infoFile 讀、美食小圖照 spec.stickers 貼上去；字表也收資訊區的字。讀不到檔就停下並講明
  fs.writeFileSync(path.join(tmp, 'info.json'), J({ sections: info.sections }));
  await sharp({ create: { width: 80, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><circle cx="40" cy="40" r="30" fill="#e33"/></svg>') }]).png().toFile(path.join(tmp, 'st.png'));
  fs.rmSync(path.join(tmp, 'out.png'), { force: true });
  const iSpec = { ...spec, infoFile: 'info.json', info: { boxes: info.boxes }, stickers: stOk };
  const ir = run(iSpec);
  const px = ir.status === 0 ? await sharp(path.join(tmp, 'out.png')).extract({ left: 450 * 2 - 2, top: 330 * 2 - 2, width: 4, height: 4 }).raw().toBuffer() : Buffer.alloc(0);
  yes(ir.status === 0 && fs.readFileSync(path.join(tmp, 'texts.txt'), 'utf8').includes('合成丙麵') && /美食小圖 合成甲吃麵：st\.png/.test(ir.stdout) && px[0] > 200 && px[1] < 80,
    'PT08 入口：讀 infoFile 畫資訊區、字表收資訊區的字、美食小圖真的貼在 at 那一格', `${ir.status} px=${[...px.slice(0, 3)]} ${ir.stdout.slice(-300).replace(/\n/g, ' | ')}`);
  fs.rmSync(path.join(tmp, 'out.png'), { force: true });
  const noInfo = run({ ...iSpec, infoFile: 'no-such.json' });
  const noSt = run({ ...iSpec, stickers: [{ ...stOk[0], file: 'no-such.png' }] });
  yes(noInfo.status === 1 && /讀不到資訊區的檔/.test(noInfo.stdout) && noSt.status === 1 && /讀不到美食小圖 no-such\.png/.test(noSt.stdout) && !fs.existsSync(path.join(tmp, 'out.png')),
    'PT08 入口：資訊區的檔、美食小圖讀不到就回 1、講明是哪一個、不寫成品', `${noInfo.status} ${noInfo.stdout.slice(-120)} / ${noSt.status} ${noSt.stdout.slice(-120)}`.replace(/\n/g, ' | '));
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
