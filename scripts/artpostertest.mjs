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
import { parseTable, layoutCard, wrapNames, mapDays, snakeDays, buildPoster, checkControls, checkBoxes, checkCover, checkPathHits, checkMarks, checkTextsInTable, checkFieldsDrawn, dayRoutes, geoGroups, checkGroups, kmBetween, GROUP_KM, em } from './art-poster-lib.mjs';

let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = JSON.stringify;

// PT01 每一項檢查的對照組（抓得到、也放行得了）
yes(checkControls().length === 0, 'PT01 檢查 A～H 的對照組都過', J(checkControls()));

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
yes(P.leaders.every((l, k) => l && inRectEdge(l[0], P.cards[k]) && Math.abs(Math.hypot(l.at(-1)[0] - P.badges[k][0], l.at(-1)[1] - P.badges[k][1]) - 17) < 0.5) && (P.svg.match(/data-mark="leader/g) || []).length === 3,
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
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
