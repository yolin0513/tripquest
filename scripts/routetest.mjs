// 規劃行程・第 2 批：移動時間矩陣、時刻鏈、排順序建議（npm run routetest）
//
// 投票決議的驗收點：
//   ① 一天一個 /table 請求（N 個點只打一次），重排 20 次不再打網路（快取矩陣）
//   ② OSRM 掛掉／離線 → 退回直線×係數，UI 明講是估的，功能不壞
//   ③ 時刻鏈：固定時間優先、推算晚於預定標 ⚠、停留未設用 1 小時推算並明講
//   ④ 排順序：最近鄰+2-opt，總移動不劣於現況；📌 釘住的永不移動；
//     永遠先預覽、按「套用」才寫入；套用後拖拉照常
//   ⑤ 沒座標的景點：排順序前擋下並引導「自動找出位置」

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { makeMargin } from './margin.mjs';   // 2026-11-12：門檻斷言印「實際／門檻／餘裕」（見 margin.mjs 檔頭）
const M = makeMargin();

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5517, OSRM = 5518;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });

// 假 OSRM：durations = 兩點直線距離（公尺）÷ 10（好驗證、可預測）
let tableHits = 0;
let osrmDown = false;
const osrmSrv = createServer((req, res) => {
  if (osrmDown) { res.writeHead(503); return res.end('down'); }
  const m = req.url.match(/\/table\/v1\/[a-z]+\/([^?]+)/);
  if (!m) { res.writeHead(404); return res.end(); }
  tableHits++;
  const pts = m[1].split(';').map((c) => c.split(',').map(Number));   // [lng,lat]
  const R = 6371000, rad = (x) => x * Math.PI / 180;
  const dist = (a, b) => {
    const dLat = rad(b[1] - a[1]), dLng = rad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const durations = pts.map((a) => pts.map((b) => dist(a, b) / 10));
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify({ code: 'Ok', durations }));
}).listen(OSRM);
await sleep(1400);

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };
const fail = (m, x) => { console.error('✗ ' + m + (x ? '\n   ' + x : '')); process.exitCode = 1; };
const yes = (c, m, x) => (c ? ok(m) : fail(m, x));

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844 });
page.on('pageerror', (e) => { console.log('  [pageerror]', e.message); process.exitCode = 1; });
page.on('dialog', (d) => d.accept());

try {
  await page.evaluateOnNewDocument((u) => { window.__TQ_OSRM_ENDPOINT = u; }, `http://localhost:${OSRM}`);
  await page.goto(`http://localhost:${WEB}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');

  // 一天五個點，故意排成之字形（0.01 度 ≈ 1.1km）：
  // A(0,0) C(0,0.02) B(0,0.01) E(0,0.04) D(0,0.03) —— 最佳應是 A B C D E
  const ids = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '排序測試', region: '宜蘭',
      startDate: '2026-10-01', endDate: '2026-10-01', allowWiki: false });
    const mk = async (name, order, lng, extra = {}) => {
      const id = uuid();
      await s.put({ id, type: 'spot', tripId: tid, name, emoji: '📍', day: 1, order,
        lat: 24.6, lng: 121.7 + lng, ...extra });
      return id;
    };
    const A = await mk('起點A', 0, 0, { startMin: 9 * 60, stayMin: 30 });
    const C = await mk('景點C', 1, 0.02, { stayMin: 30 });
    const B = await mk('景點B', 2, 0.01, { stayMin: 30 });
    const E = await mk('景點E', 3, 0.04, { stayMin: 30 });
    const D = await mk('景點D', 4, 0.03, { stayMin: 30, startMin: 13 * 60 });   // 有訂位時間
    return { tid, A, B, C, D, E };
  });

  // ---------- 純函式層 ----------
  console.log('— route.js 純函式 —');
  const core = await page.evaluate(async (ids) => {
    const s = await import('./js/store.js');
    const r = await import('./js/route.js');
    const inDay = s.spotsOf(ids.tid).sort((a, b) => a.order - b.order);
    const pts = inDay.map((x) => ({ lat: x.lat, lng: x.lng }));
    const m1 = await r.travelMatrix(pts, 'drive');
    const m2 = await r.travelMatrix(pts, 'drive');   // 第二次要吃快取
    const chain = r.chainTimes(inDay, m1, 'drive');
    const sug = r.suggestOrder(inDay, m1);
    return {
      src: m1.src, same: m1 === m2 || JSON.stringify(m1.sec) === JSON.stringify(m2.sec),
      sec01: m1.sec[0][1],
      chain: chain.map((c) => ({ a: c.arrive, l: c.late, t: c.travel })),
      order: sug.order.map((i) => inDay[i].name),
      before: sug.before, after: sug.after, changed: sug.changed,
    };
  }, ids);
  yes(core.src === 'osrm', '矩陣來源是 OSRM（假伺服器）');
  yes(tableHits === 1, `一天只打 1 個 /table 請求（實際 ${tableHits}）`);
  yes(core.same, '同一組點第二次取矩陣走快取');
  yes(core.chain[0].a === 540, '第一個點 09:00 出發（固定時間）');
  yes(core.chain[1].t != null && core.chain[1].a > 540, `第二點有移動時間（${core.chain[1].t}s）與推算到達`);
  yes(core.changed && core.order.join('') === '起點A景點B景點C景點D景點E',
    `之字形被排直：${core.order.join(' → ')}（${Math.round(core.before / 60)} 分 → ${Math.round(core.after / 60)} 分）`);
  yes(core.after < core.before, '建議的總移動時間變短');

  // 📌 釘住：把 C 釘在第 2 位（index 1），建議不可移動它
  const pinned = await page.evaluate(async (ids) => {
    const s = await import('./js/store.js');
    const r = await import('./js/route.js');
    await s.patch(ids.C, { pinned: true });
    const inDay = s.spotsOf(ids.tid).sort((a, b) => a.order - b.order);
    const pts = inDay.map((x) => ({ lat: x.lat, lng: x.lng }));
    const m = await r.travelMatrix(pts, 'drive');
    const sug = r.suggestOrder(inDay, m);
    const names = sug.order.map((i) => inDay[i].name);
    await s.patch(ids.C, { pinned: false });
    return { pos: names.indexOf('景點C'), names };
  }, ids);
  yes(pinned.pos === 1, `📌 釘住的景點位置不動（仍在第 ${pinned.pos + 1} 位：${pinned.names.join(' → ')}）`);

  // 降級：OSRM 掛掉 → est
  osrmDown = true;
  const down = await page.evaluate(async () => {
    const r = await import('./js/route.js');
    const pts = [{ lat: 24.6, lng: 121.75 }, { lat: 24.65, lng: 121.72 }];
    const m = await r.travelMatrix(pts, 'drive');
    return { src: m.src, sec: m.sec[0][1] };
  });
  yes(down.src === 'est' && down.sec > 0, `OSRM 掛掉 → 退回直線×係數（${Math.round(down.sec / 60)} 分），功能不壞`);
  osrmDown = false;

  // 跨日與跨區（實機回報：新千歲→伏見稻荷顯示「移動約 19 小時」「約 27:12 到」）
  const xday = await page.evaluate(async () => {
    const r = await import('./js/route.js');
    const chitose = { lat: 42.7752, lng: 141.6923 }, fushimi = { lat: 34.9671, lng: 135.7727 };
    const taipei = { lat: 25.048, lng: 121.517 }, kaohsiung = { lat: 22.62, lng: 120.31 };
    const taichung = { lat: 24.147, lng: 120.673 };
    const chain = r.chainTimes([
      { id: 'a', lat: chitose.lat, lng: chitose.lng, startMin: 420, stayMin: 60 },
      { id: 'b', lat: fushimi.lat, lng: fushimi.lng, stayMin: 60 },
    ], null, 'drive');
    return {
      f2712: r.fmtMin(27 * 60 + 12), f2d: r.fmtMin(50 * 60),
      range: r.fmtRange(23 * 60 + 30, 25 * 60), range2: r.fmtRange(25 * 60, 25 * 60 + 30),
      jp: r.longHaul(chitose, fushimi), tw: r.longHaul(taipei, kaohsiung), near: r.longHaul(taipei, taichung),
      c1: { a: chain[1].arrive, t: chain[1].travel, far: !!chain[1].longHaul },
    };
  });
  yes(xday.f2712 === '隔天 03:12', `27:12 顯示成「${xday.f2712}」（不出現 24 以上的時數）`);
  yes(xday.f2d === '2 天後 02:00', `跨兩天顯示成「${xday.f2d}」`);
  yes(xday.range === '23:30–隔天 01:00' && xday.range2 === '隔天 01:00–01:30',
    `區間跨日標示：「${xday.range}」「${xday.range2}」`);
  yes(xday.jp && xday.jp.crossSea && xday.jp.km > 800,
    `新千歲→伏見稻荷判為跨海（直線 ${xday.jp && xday.jp.km} 公里）`);
  yes(xday.tw && !xday.tw.crossSea, `台北→高雄（${xday.tw && xday.tw.km} 公里）標跨區、不標跨海`);
  yes(!xday.near, '台北→台中（~130 公里）照常給開車估算，不標跨區');
  yes(xday.c1.far && xday.c1.a === null && xday.c1.t === null,
    '跨區段：不給開車時間、也不往下推算到達（不會生出 27:12）');

  // ---------- v1.67：時刻鏈的四個修正 ----------
  console.log('\n— v1.67 時刻鏈 —');
  const fix = await page.evaluate(async () => {
    const r = await import('./js/route.js');
    const { loadThemes } = await import('./js/theme.js');
    await loadThemes();
    const osrm = (n) => ({ src: 'osrm', sec: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : 1800))) });
    const pick = (c) => ({ a: c.arrive, l: c.late, soft: c.lateSoft, stay: c.stayUsed, asm: c.stayAssumed, far: !!c.longHaul });
    const pc = await import('./js/plancheck.js');

    // ① 跨區之後不能沿用前一站的離開時間（實測修前第三站憑空算出 10:05 到）
    const teleport = r.chainTimes([
      { id: 'a', lat: 25.03, lng: 121.56, startMin: 540, stayMin: 60 },
      { id: 'b', lat: 26.21, lng: 127.68, stayMin: 60 },
      { id: 'c', lat: 26.22, lng: 127.69, stayMin: 60 },
    ], null, 'drive').map(pick);

    // ①-b 沒有座標的景點也會斷鏈 —— cur 要跟著斷（v1.73.2）
    // 修前：D 的抵達時刻是從 A 的離開時間算的，B/C 被當成零停留零車程，
    // 而且 lateSoft=false（B/C 的 arrive 是 null，soft 那一行沒觸發）→
    // dayIssues 會把它當成**硬**遲到報出來。dayMatrix 會把缺座標的點濾掉再算矩陣，
    // 所以 src 仍是 'osrm'，這條路在正式環境到得了。
    const nocoord = r.chainTimes([
      { id: 'a', name: 'A', lat: 24.60, lng: 121.70, startMin: 540, stayMin: 60 },
      { id: 'b', name: 'B' },                                   // 還沒找到位置
      { id: 'c', name: 'C', lat: 24.70, lng: 121.80 },
      { id: 'd', name: 'D', lat: 25.60, lng: 121.90, startMin: 600 },
    ], osrm(4), 'drive');
    const nocoordIssues = pc.dayIssues([
      { id: 'a', name: 'A', lat: 24.60, lng: 121.70, startMin: 540, stayMin: 60 },
      { id: 'b', name: 'B' },
      { id: 'c', name: 'C', lat: 24.70, lng: 121.80 },
      { id: 'd', name: 'D', lat: 25.60, lng: 121.90, startMin: 600 },
    ], nocoord, []);

    // ② 跨午夜的遲到（實測修前 late=1413 →「比預定晚 23 小時 33 分」）
    const midnight = r.chainTimes([
      { id: 'a', lat: 25.0, lng: 121.5, startMin: 23 * 60, stayMin: 90 },
      { id: 'b', lat: 25.005, lng: 121.505, startMin: 60, stayMin: 60 },
    ], null, 'drive').map(pick);

    // ③ 只有舊字串時間的記錄（實測修前整條鏈全 null）
    const legacy = r.chainTimes([
      { id: 'a', lat: 24.67, lng: 121.76, startTime: '09:00', endTime: '10:00' },
      { id: 'b', lat: 24.68, lng: 121.77, stayMin: 60 },
    ], null, 'drive').map(pick);

    // ④ 類別停留（修前一律 60）
    const stays = r.chainTimes([
      { id: 'a', lat: 24.67, lng: 121.76, startMin: 540, stayMin: 30 },
      { id: 'b', name: '羅東夜市', lat: 24.68, lng: 121.77 },
      { id: 'c', name: '桃園國際機場', lat: 24.69, lng: 121.78 },
      { id: 'd', name: '六福村主題遊樂園', lat: 24.70, lng: 121.79 },
      { id: 'e', name: '台北車站', lat: 24.71, lng: 121.80 },
      { id: 'f', name: '阿嬤家', lat: 24.72, lng: 121.81 },
    ], null, 'drive').map(pick);

    // ⑤ 遲到閘門
    const AB = (bStart, aStay) => [
      { id: 'a', lat: 25.0, lng: 121.5, startMin: 540, ...(aStay ? { stayMin: aStay } : {}) },
      { id: 'b', lat: 25.05, lng: 121.55, startMin: bStart, stayMin: 60 },
    ];
    const gate = {
      small: r.chainTimes(AB(615, 60), osrm(2), 'drive')[1],       // 晚 15 分 < 20
      big: r.chainTimes(AB(590, 60), osrm(2), 'drive')[1],         // 晚 40 分
      guessed: r.chainTimes(AB(590, 0), osrm(2), 'drive')[1],      // 上游停留是猜的
      offline: r.chainTimes(AB(590, 60), { src: 'est', sec: osrm(2).sec }, 'drive')[1],
      led: r.chainTimes(AB(590, 60), osrm(2), 'drive', { softStart: true })[1],   // 第 1 站幾點到本身就是推算的（v1.150.0）
    };

    // ⑥ 矛盾偵測
    const t = (id, name, startMin, stayMin) => ({ id, name, startMin, stayMin });
    const cf = {
      real: r.timeConflicts([t('a', '第1站', 900, 60), t('b', '第2站', 600, 60)]),
      midnight: r.timeConflicts([t('a', '夜市', 1380, 90), t('b', '宵夜', 60, 60)]),
      overlap: r.timeConflicts([t('a', '午餐', 780, 120), t('b', '下一站', 840, 60)]),
      ok: r.timeConflicts([t('a', 'A', 540, 60), t('b', 'B', 660, 60)]),
      sunrise: r.timeConflicts([t('a', '夜景', 1320, 60), t('b', '日出', 300, 60)]),
      evening: r.timeConflicts([t('a', 'A', 1200, 30), t('b', 'B', 1140, 30)]),
    };
    return { nocoord: nocoord.map(pick), nocoordIssues, teleport, midnight, legacy, stays, gate: {
      small: { l: gate.small.late, soft: gate.small.lateSoft },
      big: { l: gate.big.late, soft: gate.big.lateSoft },
      guessed: { l: gate.guessed.late, soft: gate.guessed.lateSoft },
      offline: { l: gate.offline.late, soft: gate.offline.lateSoft },
      led: { l: gate.led.late, soft: gate.led.lateSoft },
    }, cf };
  });

  // v1.73.2：缺座標的景點也要斷鏈
  yes(fix.nocoord[1].a === null && fix.nocoord[2].a === null && fix.nocoord[3].l === 0,
    `沒有座標的景點會斷鏈，下游不會從兩站以前接上`
    + `（D 自己填了 10:00 所以 arrive=${fix.nocoord[3].a} 是對的；`
    + `修前它會從 A 的離開時間算出 late=60，現在 late=${fix.nocoord[3].l}）`);
  yes(!fix.nocoordIssues.some((x) => x.kind === 'late'),
    `不會拿虛構的鏈報「硬」遲到（修前會出現「最快 01:00 才會到」這種句子）`,
    JSON.stringify(fix.nocoordIssues.filter((x) => x.kind === 'late')));
  yes(fix.teleport[1].far && fix.teleport[1].a === null && fix.teleport[2].a === null,
    `跨區之後不會瞬間移動（修前第三站憑空算出 10:05 到；現在 arrive=${fix.teleport[2].a}）`);
  yes(fix.midnight[1].l === 0 && fix.midnight[1].a === 1500,
    `跨午夜：23:00 夜市停 90 分 → 01:00 宵夜不算遲到（修前 late=1413，畫面會寫「晚 23 小時」；現在 late=${fix.midnight[1].l}、到達＝隔天 01:00）`);
  yes(fix.legacy[0].a === 540 && fix.legacy[1].a !== null,
    `只有 startTime 字串的舊記錄接得上時刻鏈（修前整條鏈全 null；現在首站 ${fix.legacy[0].a} 分、下一站 ${fix.legacy[1].a} 分）`);

  yes(fix.stays[1].stay === 90 && fix.stays[1].asm, `夜市沒填停留 → 用 90 分推算（不是一律 60）`);
  // v1.114：存著的約略交通時間（opts.storedMin）優先——不需要座標；沒有就照舊
  const st = await page.evaluate(async () => {
    const r = await import('./js/route.js');
    const sm = (a, b) => (a.id === 'a' && b.id === 'b' ? 25 : null);
    const noc = r.chainTimes([{ id: 'a', name: 'A', startMin: 600, stayMin: 60 }, { id: 'b', name: 'B' }], null, 'drive', { storedMin: sm });
    const withC = r.chainTimes([
      { id: 'a', name: 'A', lat: 24.60, lng: 121.70, startMin: 600, stayMin: 60 },
      { id: 'b', name: 'B', lat: 24.61, lng: 121.71, stayMin: 30 },
      { id: 'c', name: 'C', lat: 24.62, lng: 121.72 },
    ], { src: 'osrm', sec: [[0, 600, 900], [600, 0, 480], [900, 480, 0]] }, 'drive', { storedMin: sm });
    return { noc: noc.map((c) => [c.arrive, c.travel, c.stored]), withC: withC.map((c) => [c.arrive, c.travel, c.stored]) };
  });
  yes(st.noc[1][0] === 685 && st.noc[1][1] === 1500 && st.noc[1][2] === true,
    'RT-S1 存著的約略時間：兩站都沒座標也推得出下一站幾點到（10:00＋停 60＋25 分＝11:25）', JSON.stringify(st.noc));
  yes(st.withC[1][0] === 685 && st.withC[2][0] === 685 + 30 + 8 && st.withC[2][2] === false,
    'RT-S2 有存的那段用存的（蓋過路線服務的 10 分）；沒存的那段照舊用路線服務（8 分）', JSON.stringify(st.withC));
  yes(fix.stays[2].stay === 120, `機場 → 120 分（名稱覆寫贏過 transit 類別的 20 分）`);
  yes(fix.stays[3].stay === 240, `遊樂園 → 240 分`);
  yes(fix.stays[4].stay === 20, `車站 → 20 分（同屬 transit，靠名稱分開）`);
  yes(fix.stays[5].stay === 60, `判斷不出類別的維持 60 分，不裝懂`);

  yes(fix.gate.small.l === 15 && fix.gate.small.soft, '晚不到 20 分 → 不當警告（OSRM 本來就不含紅燈與找車位）');
  yes(fix.gate.big.l === 40 && !fix.gate.big.soft, 'OSRM＋停留都有填＋晚 40 分 → 才是硬警告');
  yes(fix.gate.guessed.soft, '上游的停留是我們猜的 → 遲到數字降級，不當警告');
  yes(fix.gate.offline.soft, '離線用直線估算 → 遲到數字降級，不當警告');
  yes(fix.gate.led.l === 40 && fix.gate.led.soft, 'RT-S3 出發時刻是推算的（從住宿過去的約略時間加上預設的 09:00）→ 同樣晚 40 分也降級，不當警告', JSON.stringify(fix.gate.led));

  yes(fix.cf.real.length === 1 && fix.cf.real[0].kind === 'order', '矛盾偵測：15:00 排在 10:00 前面 → 報');
  yes(fix.cf.overlap.length === 1 && fix.cf.overlap[0].kind === 'overlap', '矛盾偵測：13:00 停 2 小時卻排 14:00 → 報');
  yes(fix.cf.evening.length === 1, '矛盾偵測：20:00 → 19:00（傍晚）照樣報');
  yes(!fix.cf.midnight.length, '矛盾偵測：23:00 夜市 → 01:00 宵夜**不報**（跨午夜是正當安排）');
  yes(!fix.cf.sunrise.length, '矛盾偵測：22:00 夜景 → 05:00 日出**不報**');
  yes(!fix.cf.ok.length, '矛盾偵測：正常的一天不報任何東西');

  // ---------- UI 層 ----------
  console.log('\n— 調整行程頁 —');
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-list');
  await page.waitForFunction(() => document.querySelectorAll('.plan-travel-note').length >= 3, { timeout: 20000 });
  const ui = await page.evaluate(() => ({
    travel: [...document.querySelectorAll('.plan-travel-note')].map((x) => x.textContent),
    eta: [...document.querySelectorAll('.plan-eta:not([hidden])')].map((x) => x.textContent),
    warn: document.querySelectorAll('.plan-eta.warn').length,
    opt: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('排順序')),
    addBtns: [...document.querySelectorAll('button')].filter((b) => /加一天|減一天/.test(b.textContent))
      .map((b) => ({ t: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width) })),
    exportBlock: (() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('匯出成文字'));
      return b ? { w: Math.round(b.getBoundingClientRect().width), oneLine: b.scrollWidth <= b.clientWidth + 1 } : null; })(),
    note: document.querySelector('.plan-src-note')?.textContent || '',
    mains: document.querySelectorAll('.plan-row button.plan-main').length,
  }));
  yes(ui.travel.length === 4 && ui.travel[0].includes('約'), `兩點之間有移動小標 ×${ui.travel.length}（${ui.travel[0].trim()}）`);
  yes(ui.eta.some((x) => /約 \d\d:\d\d–\d\d:\d\d/.test(x)),
    `沒固定時間的點顯示「約 到–離開」區間，跟固定時間的格式一致（${ui.eta[0] || ''}）`);
  yes(ui.opt, '有「✨ 排順序」按鈕');
  // v1.51.3：交通切換已依使用者要求移除 —— 不可以再出現
  yes(ui.addBtns.length === 2 && Math.abs(ui.addBtns[0].w - ui.addBtns[1].w) <= 1,
    `加一天／減一天等寬（${ui.addBtns.map((x) => x.t + '=' + x.w + 'px').join('、')}）`);
  yes(!!ui.exportBlock && ui.exportBlock.oneLine, `匯出成文字獨立滿版一列（${ui.exportBlock.w}px、單行）`);
  const noSeg = await page.evaluate(() => !document.querySelector('.plan-modeseg')
    && ![...document.querySelectorAll('button')].some((b) => /開車|步行/.test(b.textContent)));
  yes(noSeg, '開車／步行切換已移除');
  yes(ui.note.includes('粗略估計') && ui.note.includes('不含大眾運輸'),
    `來源標示誠實：「${ui.note.slice(0, 34)}…」`);
  yes(ui.mains === 5, `每一站都點得開（改時間、換天、釘住都在點開的面板裡；${ui.mains} 站）`);

  // 工具區排版（實機回報四顆擠一列全折行）：兩層、全部不折行，360px＋大字級也要（2026-11-12 以前是特大字級，特大拿掉了）
  const toolCheck = () => page.evaluate(() => {
    const q = (t) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(t));
    const rowTop = (el) => Math.round(el.getBoundingClientRect().top);
    const btns = [...document.querySelectorAll('.plan-day-tools .btn')]
      .concat([[...document.querySelectorAll('button')].find((b) => b.textContent.includes('匯出成文字'))]);
    const noWrap = btns.map((b) => ({ t: b.textContent.trim(), oneLine: b.scrollWidth <= b.clientWidth + 1 }));
    return {
      dayRowSame: Math.abs(rowTop(q('加一天')) - rowTop(q('減一天'))) <= 3,
      exportBelow: rowTop(q('匯出成文字')) - rowTop(q('加一天')) > 20,
      wrapped: noWrap.filter((x) => !x.oneLine).map((x) => x.t),
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
  let tc = await toolCheck();
  yes(tc.dayRowSame && tc.exportBelow, '天數控制同一列、匯出在下一列');
  yes(!tc.wrapped.length && !tc.overflow, '390px：工具按鈕不折行', tc.wrapped.join('、'));
  await page.setViewport({ width: 360, height: 780 });
  await page.evaluate(async () => (await import('./js/prefs.js')).setPref('fs', 'l'));
  await sleep(500);
  tc = await toolCheck();
  yes(!tc.wrapped.length && !tc.overflow && tc.dayRowSame,
    '360px＋大字級：文字不折行、不橫向溢出', tc.wrapped.join('、'));
  await page.evaluate(async () => (await import('./js/prefs.js')).setPref('fs', 'm'));
  await page.setViewport({ width: 390, height: 844 });
  await sleep(400);
  // 入口不重複：零景點的調整行程頁，「搜尋加入」「加景點」各只出現一組
  const emptyTid = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '空', region: '宜蘭', allowWiki: false });
    return tid;
  });
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${emptyTid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-list');
  const dedupe = await page.evaluate(() => ({
    search: [...document.querySelectorAll('button')].filter((b) => b.textContent.includes('搜尋景點加入第')).length,
    add: [...document.querySelectorAll('button')].filter((b) => /加景點到|新增第一個/.test(b.textContent)).length,
  }));
  yes(dedupe.search === 1 && dedupe.add === 0,
    `零景點時只有一顆「搜尋景點加入第 1 天」（手動入口已收進搜尋頁；加景點鈕 ${dedupe.add} 顆）`);
  // 行程頁零景點：「去安排景點」帶去調整行程，不再彈簡易輸入框
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${emptyTid}`, { waitUntil: 'networkidle0' });
  await sleep(600);
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('去安排景點')).click());
  await sleep(600);
  const landed = await page.evaluate(() => ({
    hash: location.hash.includes('/plan'),
    dialog: !!document.querySelector('.modal-card'),
  }));
  yes(landed.hash && !landed.dialog, '行程頁「去安排景點」直達調整行程，不彈簡易輸入框');
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-travel-note', { timeout: 20000 });

  // 排順序 → 預覽 → 套用
  const hitsBefore = tableHits;
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('排順序')).click());
  await page.waitForSelector('.modal-card', { timeout: 20000 });
  const preview = await page.evaluate(() => ({
    txt: document.querySelector('.modal-card').textContent,
    items: [...document.querySelectorAll('.opt-list li')].map((x) => x.textContent),
  }));
  yes(preview.txt.includes('→') && preview.txt.includes('估計'), '預覽顯示 總移動 前→後（估計值）');
  yes(preview.items.length === 5, `預覽列出 ${preview.items.length} 個景點的新順序`);
  await page.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => b.textContent.includes('套用')).click());
  await sleep(800);
  const applied = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    return s.spotsOf(tid).sort((a, b) => a.order - b.order).map((x) => x.name);
  }, ids.tid);
  yes(applied.join('') === '起點A景點B景點C景點D景點E', `套用後寫入新順序：${applied.join(' → ')}`);
  yes(tableHits === hitsBefore, '排順序＋套用全程 0 個新網路請求（吃快取矩陣）');

  // 套用後拖拉還能用（把 E 往前一格 → ▲）
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.plan-row')];
    const last = rows[rows.length - 1];
    last.querySelector('.plan-arrow')?.click();   // ▲
  });
  await sleep(700);
  const nudged = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    return s.spotsOf(tid).sort((a, b) => a.order - b.order).map((x) => x.name).join('');
  }, ids.tid);
  yes(nudged === '起點A景點B景點C景點E景點D', '套用後 ▲▼ 微調照常運作');

  // ⑤ 沒座標的擋下
  const noCoordMsg = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    await s.put({ id: uuid(), type: 'spot', tripId: tid, name: '沒座標的店', emoji: '🍜', day: 1, order: 9 });
    return true;
  }, ids.tid);
  void noCoordMsg;
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-list');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('排順序')).click());
  await sleep(600);
  const toastTxt = await page.evaluate(() => document.getElementById('toast')?.textContent || '');
  yes(toastTxt.includes('沒有座標'), `沒座標時擋下並引導：「${toastTxt.slice(0, 30)}…」`);

  // ---------- 跨區行程（回報的實例：北海道 → 京都） ----------
  console.log('\n— 跨區行程 —');
  const xids = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '北海道到京都', region: '日本',
      startDate: '2026-11-01', endDate: '2026-11-02', allowWiki: false });
    const mk = (name, day, order, lat, lng, extra = {}) =>
      s.put({ id: uuid(), type: 'spot', tripId: tid, name, emoji: '📍', day, order, lat, lng, ...extra });
    // 第 1 天：跨海段之後接市內段；清水寺 23:00 收尾讓下一站跨過午夜
    await mk('新千歲機場', 1, 0, 42.7752, 141.6923, { startMin: 7 * 60, stayMin: 60 });
    await mk('伏見稻荷大社', 1, 1, 34.9671, 135.7727, { stayMin: 90 });
    await mk('清水寺', 1, 2, 34.9949, 135.7850, { startMin: 23 * 60, stayMin: 60 });
    await mk('金閣寺', 1, 3, 35.0394, 135.7292, { stayMin: 30 });
    // 第 2 天：故意把機場夾在中間，給「排順序」用
    await mk('伏見稻荷大社', 2, 0, 34.9671, 135.7727, { stayMin: 60 });
    await mk('新千歲機場', 2, 1, 42.7752, 141.6923, { stayMin: 60 });
    await mk('清水寺', 2, 2, 34.9949, 135.7850, { stayMin: 60 });
    return { tid };
  });
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${xids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.querySelectorAll('.plan-travel-note.far').length >= 3, { timeout: 20000 });
  const xui = await page.evaluate(() => ({
    far: [...document.querySelectorAll('.plan-travel-note.far')].map((n) => n.textContent.trim()),
    normal: [...document.querySelectorAll('.plan-travel-note:not(.far)')].map((n) => n.textContent.trim()),
    eta: [...document.querySelectorAll('.plan-eta:not([hidden])')].map((n) => n.textContent.trim()),
    badHour: (document.body.textContent.match(/(?<!\d)(2[4-9]|[3-9]\d|\d{3,}):[0-5]\d/g) || []).slice(0, 3),
  }));
  yes(xui.far.length === 3 && xui.far.every((x) => x.includes('跨海移動') && x.includes('自行安排') && x.includes('公里')),
    `跨海段 ×${xui.far.length} 不給開車時間，改提示（${xui.far[0]}）`);
  yes(xui.normal.length >= 2 && xui.normal.every((x) => /移動約 \d+ 分$/.test(x)),
    `市內段照常顯示分鐘數 ×${xui.normal.length}（${xui.normal[0] || ''}）`);
  yes(xui.eta.some((x) => x.includes('約 隔天 00:')),
    `跨過午夜的推算標「隔天」（${xui.eta.find((x) => x.includes('隔天')) || ''}）`);
  yes(!xui.badHour.length, '整頁沒有 24 以上的時數', xui.badHour.join('、'));

  // 第 2 天排順序：跨區段不計入總移動、提醒可能安排太滿
  await page.evaluate(() => [...document.querySelectorAll('button')].filter((b) => b.textContent.includes('排順序'))[1].click());
  await page.waitForSelector('.modal-card', { timeout: 20000 });
  const xprev = await page.evaluate(() => document.querySelector('.modal-card').textContent);
  yes(xprev.includes('1 段跨區移動未計') && !/[於約] ?\d+ 小時/.test(xprev),
    '排順序預覽：跨區段不計入總移動（不出現 19 小時這種數字）');
  yes(xprev.includes('安排得太滿'), '有跨區段時提醒這一天可能安排得太滿');
  await page.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => b.textContent.includes('先不要')).click());
  await sleep(400);

  // 匯出文字只寫使用者自己設定的時間，不會把推算的 27:12 寫進去
  const xtext = await page.evaluate(async (tid) => {
    const { exportItineraryText } = await import('./js/itinexport.js');
    return exportItineraryText(tid);
  }, xids.tid);
  yes(xtext.includes('07:00 新千歲機場') && !/(2[4-9]|\d{3,}):[0-5]\d/.test(xtext),
    '匯出文字沒有 24 以上的時數');

  // 矛盾提示要真的出現在畫面上（不是只有純函式對）
  const cfui = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const mk = async (name, order, startMin, stayMin) => {
      await s.put({ id: uuid(), type: 'spot', tripId: tid, name, emoji: '📍', day: 9, order,
        lat: 24.6 + order * 0.01, lng: 121.7, startMin, stayMin });
    };
    await mk('先訂位的午餐', 0, 13 * 60, 60);
    await mk('被拖到後面的景點', 1, 10 * 60, 60);
    return true;
  }, xids.tid);
  void cfui;
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${xids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-list');
  await page.waitForFunction(() => document.querySelectorAll('.plan-conflict').length > 0, { timeout: 20000 }).catch(() => {});
  const cfText = await page.evaluate(() => [...document.querySelectorAll('.plan-conflict')].map((n) => n.textContent.trim()));
  yes(cfText.length === 1 && cfText[0].includes('10:00') && cfText[0].includes('13:00') && cfText[0].includes('順序可能排反了'),
    `畫面上真的看得到矛盾提示：「${cfText[0] || '(沒有)'}」`);
  const cfSize = await page.evaluate(() => {
    const n = document.querySelector('.plan-conflict');
    return n ? parseFloat(getComputedStyle(n).fontSize) : 0;
  });
  const rCf = M.within(cfSize, '>=', 13, 'px', '矛盾提示字級');
  yes(rCf.ok, `矛盾提示字級沒縮小（${cfSize}px）—— 長輩要看得到${rCf.tail}`);

  // 連鎖項目要收斂回根因（v1.70.2）：訂位 10:00 的景點被拖到 13:00 後面時，
  // 同一列本來會同時出現「⚠ 比預定晚 N 小時」與「順序可能排反了」——
  // 兩個警告講同一件事，而且前者對這個情境是胡說八道。
  const dupRow = await page.evaluate(() => {
    const r = [...document.querySelectorAll('.plan-row')].find((x) => x.querySelector('.plan-conflict'));
    return r ? { eta: r.querySelector('.plan-eta:not([hidden])')?.textContent?.trim() || '',
      conflict: !!r.querySelector('.plan-conflict') } : null;
  });
  yes(dupRow && dupRow.conflict && !/比預定晚/.test(dupRow.eta),
    `有矛盾提示的那一列不再重複報「比預定晚」（eta＝「${dupRow ? dupRow.eta : '(沒有)'}」）`);

  // 建議順序清單的編號要完整（v1.71 使用者實機回報：編號被裁掉，10 以上變成「0.」）
  // 成因：.opt-list 的 padding-left 固定 22px，但標記寬度是跟著字級走的 ——
  // 標記畫在 padding 區，超出去的部分被 .modal-body 的 overflow 裁掉。
  console.log('\n— 建議順序的編號 —');
  const numIds = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '編號測試', region: '宜蘭',
      startDate: '2026-10-01', endDate: '2026-10-01', allowWiki: false });
    const N = 18;
    for (let i = 0; i < N; i++) {
      const zig = (i % 2 === 0 ? i : N - i) * 0.004;      // 之字形，保證會建議重排
      await s.put({ id: uuid(), type: 'spot', tripId: tid, name: '第' + (i + 1) + '個景點', emoji: '📍',
        day: 1, order: i, lat: 24.67 + zig, lng: 121.76 + (i % 3) * 0.003 });
    }
    return tid;
  });
  for (const [w, fs] of [[390, 'm'], [360, 'l']]) {   // 2026-11-12 'xl' → 'l'（特大拿掉）
    await page.setViewport({ width: w, height: 844, deviceScaleFactor: 2 });
    await page.goto('about:blank');
    await page.goto(`http://localhost:${WEB}/#/trip/${numIds}/plan`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.plan-list');
    await page.evaluate((v) => { document.documentElement.dataset.fs = v; }, fs);
    await page.waitForFunction(() => !!document.querySelector('.pd-opt'), { timeout: 25000 });
    await page.evaluate(() => document.querySelector('.pd-opt').click());
    await page.waitForSelector('.opt-list', { timeout: 25000 });
    await sleep(400);
    const num = await page.evaluate(() => {
      const list = document.querySelector('.opt-list');
      const cs = getComputedStyle(list);
      const body = document.querySelector('.modal-body');
      return {
        n: list.querySelectorAll('li').length,
        pad: parseFloat(cs.paddingLeft),
        font: parseFloat(cs.fontSize),
        // 標記畫在 ol 的左 padding 裡；padding 夠寬，標記就不會被裁到框外
        insideBody: list.getBoundingClientRect().left >= body.getBoundingClientRect().left - 0.5,
      };
    });
    // 兩位數的「18.」實測約需 1.9 個字寬
    yes(num.n === 18 && num.pad >= num.font * 1.9 && num.insideBody,
      `${w}px／${fs}：18 個景點的編號放得下（padding ${Math.round(num.pad)}px ≥ 需要的 ${Math.round(num.font * 1.9)}px）`);
    await page.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => b.textContent.includes('先不要')).click());
    await sleep(300);
  }
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.evaluate(() => { document.documentElement.dataset.fs = 'm'; });

  // ---------- 從住宿出發那一段算進時間（v1.150.0） ----------
  // 第 2 天：前一晚有住宿 → 甲（停 60 分）→ 2 分 → 乙（自己訂 09:40）。那一段在行程分頁選（legviewtest 驗），這裡驗這一頁怎麼算、怎麼補上去
  console.log('\n— 從住宿出發 —');
  await page.evaluate(async () => {
    const s = await import('./js/store.js'), at = { type: 'spot', tripId: 'rt-inn', emoji: '📍', startTime: '', stayMin: 60, lat: 24.6 };
    await s.put({ id: 'rt-inn-g', type: 'group', name: 'g' });
    await s.put({ id: 'rt-inn', type: 'trip', groupId: 'rt-inn-g', title: '合成兩天', region: '宜蘭', startDate: '2026-10-01', endDate: '2026-10-02', allowWiki: false });
    await s.put({ id: 'rt-inn-h', type: 'stay', tripId: 'rt-inn', name: '合成旅館', lat: 24.65, lng: 121.75, checkIn: '2026-10-01', checkOut: '2026-10-02' });
    await s.put({ ...at, id: 'rt-inn-0', name: '合成零', day: 1, order: 0, lng: 121.72 });
    await s.put({ ...at, id: 'rt-inn-a', name: '合成甲', day: 2, order: 0, lng: 121.70 });
    await s.put({ ...at, id: 'rt-inn-b', name: '合成乙', day: 2, order: 1, lng: 121.71, startMin: 580 });
  });
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/rt-inn/plan`, { waitUntil: 'networkidle0' });
  // 甲上面那一行、甲的推算、乙的推算、乙是不是 ⚠、那一天的檢查鈕
  const innIs = async (want) => {
    const read = () => page.evaluate(() => {
      const row = (id) => document.querySelector(`.plan-row[data-id="${id}"]`), t = (el) => (el && !el.hidden ? el.textContent.trim() : ''), b = row('rt-inn-b')?.querySelector('.plan-eta');
      return [t(row('rt-inn-a')?.querySelector('.plan-travel-note')), t(row('rt-inn-a')?.querySelector('.plan-eta')), t(b), !!b?.classList.contains('warn'), t(document.querySelector('.plan-divider[data-day="2"] .pd-check'))];
    });
    const w = JSON.stringify(want), t0 = Date.now();
    let got = await read();
    while (JSON.stringify(got) !== w && Date.now() - t0 < 6000) { await sleep(150); got = await read(); }
    return [JSON.stringify(got) === w, JSON.stringify(got)];
  };
  const put = (id, how) => page.evaluate(async (o) => {
    const s = await import('./js/store.js'), { stayEnds, legSlot } = await import('./js/staylegs.js');
    const out = stayEnds(s.get('rt-inn'), 2, s.spotsOf('rt-inn').filter((x) => x.day === 2)).out;
    await s.put({ ...s.getRaw(o.id), ...(o.how === 'car' ? legSlot(out, s.get(o.id)).set('car', 10) : o.how) });
  }, { id, how });
  let [okInn, sawInn] = await innIs(['', '約 09:00–10:00', '⚠ 比預定晚 22 分', true, '⚠️ 檢查（1）']);
  yes(okInn, 'RT-S4 對照：從住宿出發還沒選怎麼去——照舊從 09:00 推，乙晚 22 分是 ⚠', sawInn);
  // 選了搭車 10 分（旅伴在別支手機選的）：只補推算的那幾行，手指正要按的那幾顆 ▲▼ 不能被換掉
  await page.evaluate(() => { document.querySelector('.plan-row[data-id="rt-inn-b"] .plan-arrow').dataset.keep = '1'; });
  await put('rt-inn-a', 'car');
  [okInn, sawInn] = await innIs(['↓ 從住宿 搭車 約 10 分', '約 09:10–10:10', '可能有點趕（推算晚 32 分，含估算）', false, '']);
  yes(okInn, 'RT-S5 選了搭車 10 分：第 1 站上面寫一行、從 09:10 推；沒人設過幾點出發，後面的遲到只說「可能」、不進檢查清單', sawInn);
  yes(await page.evaluate(() => document.querySelector('.plan-row[data-id="rt-inn-b"] .plan-arrow').dataset.keep === '1'), 'RT-S6 旅伴改了怎麼去：只補推算的那幾行，清單沒有整張重畫（▲ 還是同一顆）');
  // 使用者自己設了幾點出發 → 遲到照舊是 ⚠
  await page.evaluate(() => document.querySelector('.pd-start[data-day="2"]').click());
  await page.waitForSelector('.modal-card input');
  await page.evaluate(() => { document.querySelector('.modal-card input').value = ''; });
  await page.type('.modal-card input', '08:50');
  await page.evaluate(() => [...document.querySelectorAll('.modal-card .btn')].find((b) => b.textContent.trim() === '確定').click());
  [okInn, sawInn] = await innIs(['↓ 從住宿 搭車 約 10 分', '約 09:00–10:00', '⚠ 比預定晚 22 分', true, '⚠️ 檢查（1）']);
  yes(okInn, 'RT-S7 自己設了 08:50 出發：加上 10 分從 09:00 推，乙晚 22 分照舊是 ⚠', sawInn);
  // 第 1 站自己填了幾點到 → 那一段不再往後推（乙拿掉自己訂的時間，才看得到推算出來的是幾點）
  await put('rt-inn-b', { startMin: null });
  await put('rt-inn-a', { startMin: 518 });
  [okInn, sawInn] = await innIs(['↓ 從住宿 搭車 約 10 分', '', '約 09:40–10:40', false, '']);
  yes(okInn, 'RT-S8 第 1 站自己填了 08:38 到：照他填的推（乙 09:40 到），不再加那 10 分', sawInn);

  // 建立行程頁唯一的送出鈕「建立旅程」（v1.103 把「幫我規劃行程」併進去；舊的「產生拍照任務」拿掉）
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/new`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.page');
  const planner = await page.evaluate(() => [...document.querySelectorAll('.btn-big')].map((b) => b.textContent.trim()));
  yes(planner.length === 1 && planner[0].includes('建立旅程'), '建立行程頁只有一顆送出鈕「建立旅程」', JSON.stringify(planner));

  console.log('\n' + M.summary());
  console.log('\n規劃第 2 批測試結束');
} catch (e) {
  fail('例外：' + (e && e.stack || e));
} finally {
  await browser.close();
  web.kill(); osrmSrv.close();
}
console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
