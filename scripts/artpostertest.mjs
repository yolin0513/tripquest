// 行程圖疊字的排版與檢查（npm run artpostertest；scripts/art-poster-lib.mjs、scripts/art-poster.mjs；
// docs/ART_行程海報生圖流程.md 第 1.1 節）。合成資料表，不用真的行程；秒級（最後一段開一次 node 子程序、用 sharp 合一張小圖）。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（PT01…）給突變的 expect 當錨點；最後一行「N 項通過…」。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildArtPrompt } from '../js/artprompt.js';
import { parseTable, layoutCard, mapDays, snakeDays, buildPoster, checkControls, checkBoxes, checkCover, checkPathHits, checkMarks, checkTextsInTable, checkFieldsDrawn } from './art-poster-lib.mjs';

let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = JSON.stringify;

// PT01 每一項檢查的對照組（抓得到、也放行得了）
yes(checkControls().length === 0, 'PT01 檢查 A～G 的對照組都過', J(checkControls()));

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
  && T.days[1].spots[1].leg === '鐵路 約 40 分' && T.days[0].stay === '合成溫泉旅館' && T.days[2].stay === '合成站前旅館',
  'PT02 讀得懂 App 複製出來的資料表（站名、時間、交通、住宿）', J(T));

// PT03 行程框：高度照內容；交通放在站名後面同一行、太長才換行；兩欄比一欄矮
const d4 = { spots: [1, 2, 3, 4].map((i) => ({ i, name: `合成站${i}`, time: i === 1 ? '09:00' : '', leg: i > 1 ? '走路' : '' })), stay: '合成旅館' };
const d2 = { spots: d4.spots.slice(0, 2), stay: '合成旅館' };
const L4 = layoutCard(d4, 300), L2 = layoutCard(d2, 300);
yes(L4.h > L2.h + 40, 'PT03 框高照站數長高（不是固定高度）', J({ h4: L4.h, h2: L2.h }));
const legRows = L4.rows.filter((r) => r.legS);
yes(legRows.length === 3 && legRows.every((r) => r.inline), 'PT03 交通同一行：短的交通方式放在站名後面', J(legRows.map((r) => r.inline)));
const longLeg = layoutCard({ spots: [{ i: 1, name: '合成甲' }, { i: 2, name: '合成一個名字很長很長的觀景台', time: '10:00', leg: '搭車 約 1 小時 5 分' }], stay: '' }, 260);
yes(longLeg.rows[1].inline === false && longLeg.rows[1].legY > 0, 'PT03 交通換行：放不下才換到下一行', J(longLeg.rows[1]));
const L4c2 = layoutCard(d4, 600, 2);
yes(L4c2.h < L4.h && L4c2.rows.some((r) => r.x0 > 0), 'PT03 兩欄：站多的那天分兩欄、比一欄矮', J({ one: L4.h, two: L4c2.h }));

// PT04 真實地圖版的車道：同一段被兩天走過 → 兩條並排；同一天來回 → 同一條
const nodes = { 甲: [100, 100], 乙: [400, 100], 丙: [400, 400] };
const [r1, r2] = mapDays(nodes, [['甲', '乙'], ['乙', '甲', '乙']], { lane: 17 });
const mid = (pts) => pts[Math.floor(pts.length / 2)];
const gap = Math.abs(mid(r1)[1] - mid(r2.slice(0, r2.length / 2))[1]);
yes(gap > 15 && gap < 19, 'PT04 車道：同一段兩天都走，分成兩條並排（間距＝車道寬）', J({ gap }));
const half = r2.length / 2, go = r2.slice(0, half), back = r2.slice(half).reverse();
yes(go.every((p, i) => Math.hypot(p[0] - back[i][0], p[1] - back[i][1]) < 0.01), 'PT04 同一天來回走同一段：兩趟疊成同一條車道', J([go[3], back[3]]));
const [solo] = mapDays(nodes, [['乙', '丙']], { lane: 17 });
yes(Math.abs(mid(solo)[0] - 400) < 0.5, 'PT04 只有一天走的段落不偏移（走在兩點的連線上）', J(mid(solo)));
const bent = mapDays(nodes, [['甲', '丙']], { bends: { '甲>丙': [[100, 400]] } })[0];
const bentR = mapDays(nodes, [['丙', '甲']], { bends: { '甲>丙': [[100, 400]] } })[0];
yes(bent.some((p) => p[0] < 120 && p[1] > 300) && bentR.some((p) => p[0] < 120 && p[1] > 300) && Math.hypot(bentR[0][0] - 400, bentR[0][1] - 400) < 0.01,
  'PT04 繞路：bends 寫的經過點有照走（兩個方向寫哪一個都可以）', J([bent.slice(0, 2), bentR.slice(0, 2)]));

// PT07 沿路示意版：蛇行的路照住宿點切成每天一段、首尾相接
const sd = snakeDays([[50, 100], [900, 100], [900, 400], [50, 400]], 60, [[900, 250], [500, 400]], 3);
yes(sd.length === 3 && sd.every((p) => p.length > 10) && Math.hypot(sd[0].at(-1)[0] - sd[1][0][0], sd[0].at(-1)[1] - sd[1][0][1]) < 0.01, 'PT07 沿路示意版：切成每天一段、前一天的終點是下一天的起點', J(sd.map((p) => [p[0], p.at(-1)])));

// PT05 整張（真實地圖版）：合成的版面全過；同一個點連住兩晚只畫一個小房子
const spec = {
  mode: 'map', size: [1024, 1536], title: [262, 20, 500, 120], road: 14, badgeR: 24,
  nodes: { 港: [300, 600], 湖: [700, 700], 山: [500, 1000] },
  days: [['港', '湖'], ['湖', '港', '湖'], ['湖', '山']],
  badges: [[420, 625], [600, 700], [620, 820]],
  labels: { 港: '合成港町' },
  cards: [[20, 160, 300, 0], [700, 160, 300, 0], [600, 1200, 400, 0]],
  mascots: { 合成甲: [100, 900, 100, 120], 合成乙: [800, 900, 100, 120] },
};
const P = buildPoster(md, spec);
yes(P.ok && P.res.A.length === 0 && P.res.B.length === 0, 'PT05 合成版面：A～G 全過、字全對、欄位全上', P.report.join(' | ').replace(/\n/g, ' '));
const houseN = (P.svg.match(/data-mark="house"/g) || []).length;
yes(houseN === 2, 'PT05 同一個點連住兩晚只畫一個小房子（三晚兩個地方 → 2 個）', String(houseN));
yes(P.svg.includes('合成港町'), 'PT05 點名照 spec 畫上（字取自資料表）');
// 第 2 天「湖→港→湖」來回同一條車道：同一天的箭頭兩兩至少隔 2.5 個路寬（不疊成 X）
const arrows = [...P.svg.matchAll(/data-mark="arrow1" transform="translate\(([\d.]+) ([\d.]+)\)/g)].map((m) => [+m[1], +m[2]]);
const minGap = Math.min(...arrows.flatMap((a, i) => arrows.slice(i + 1).map((b) => Math.hypot(a[0] - b[0], a[1] - b[1]))));
yes(arrows.length >= 2 && minGap >= 14 * 2.5, 'PT05 同一天來回：箭頭不疊成 X（同一天的箭頭彼此隔開）', J({ n: arrows.length, minGap }));

// PT06 檢查真的會擋（從 buildPoster 進去，不只內層函式）
const bad = (patch) => buildPoster(md, { ...spec, ...patch }).res;
yes(bad({ cards: [[20, 160, 300, 0], [250, 160, 300, 0], [600, 1200, 400, 0]] }).C.length > 0, 'PT06 C 框疊框會擋');
yes(bad({ mascots: { 合成甲: [30, 180, 60, 60] } }).D.length > 0, 'PT06 D 框蓋到吉祥物會擋');
// 路的中線從吉祥物外框旁 6px 經過：中線沒碰到、但路有寬度 → 要擋（路寬算進去）
yes(bad({ mascots: { 合成甲: [480, 630, 40, 40] } }).E.length > 0, 'PT06 E 路穿過吉祥物會擋');
const nearMascot = (() => { const pts = mapDays(spec.nodes, [['港', '湖']])[0]; const p = pts[Math.floor(pts.length / 2)]; return [p[0] - 20, p[1] - 6 - 1 - 30, 40, 30]; })();   // 外框底邊在中線上方 7px
yes(bad({ days: [['港', '湖'], ['湖', '湖'], ['湖', '山']], badges: [[420, 625], [700, 760], [620, 820]], mascots: { 合成甲: nearMascot } }).E.length > 0, 'PT06 E 路寬：中線沒碰到、路的寬度蓋到也擋');
yes(bad({ cards: [[20, 160, 300, 0], [700, 160, 300, 0], [380, 560, 300, 0]] }).F.length > 0, 'PT06 F 路穿過框會擋');
yes(bad({ labelAt: { 港: [130, 15] } }).F.length > 0 && bad({}).F.length === 0, 'PT06 F 點名壓在路上會擋', J(bad({ labelAt: { 港: [130, 15] } }).F));
yes(bad({ badges: [[420, 625], [430, 630], [620, 820]] }).G.length > 0, 'PT06 G 徽章疊徽章會擋');
yes(bad({ badges: [[420, 625], [690, 690], [620, 820]] }).G.length > 0, 'PT06 G 徽章疊住宿小房子會擋');
yes(checkTextsInTable(['合成港町', '合成不存在'], md).length === 1 && checkFieldsDrawn(['合成冬日小旅行'], T).length > 5, 'PT06 A 表外的字、B 漏畫的欄位都抓得到');
// 對照：上面那幾條用的檢查函式，同一個輸入換成沒問題的就放行（避免恆紅）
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
  const badSpec = { ...spec, badges: [[420, 625], [430, 630], [620, 820]] };
  const ng = run(badSpec);
  yes(ng.status === 3 && !fs.existsSync(path.join(tmp, 'out.png')) && /G 徽章.*徽章1×徽章2/.test(ng.stdout), 'PT08 入口：檢查沒過回 3、不寫成品、講明哪一項', `${ng.status} ${ng.stdout.slice(-300).replace(/\n/g, ' | ')}`);
  const dr = run(badSpec, ['--draft']);
  yes(dr.status === 3 && fs.existsSync(path.join(tmp, 'out-draft.png')) && !fs.existsSync(path.join(tmp, 'out.png')), 'PT08 入口：--draft 只寫草稿檔名、不寫成品', `${dr.status} ${dr.stdout.slice(-200).replace(/\n/g, ' | ')}`);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
