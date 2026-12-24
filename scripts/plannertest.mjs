// 規劃行程・第 1 批：搜尋景點加入某天＋時間停留＋純文字匯出（npm run plannertest）
//
// 三代理投票決議的驗收點，逐條釘住：
//   ① 按鈕觸發才查（打字不打 API —— Nominatim 規範禁止 autocomplete）
//   ② 候選 ≤5、帶類別/地址/離行程距離；策展庫優先
//   ③ 加入的當下座標就寫進景點（不繞文字、不事後重查）＋時間/停留/任務都到位
//   ④ 同關鍵字第二次搜尋 0 請求（快取）
//   ⑤ 離線時明講「沒有網路」，不是壞掉
//   ⑥ 匯出文字 round-trip：export → parseItinerary → 天/名稱/時間/停留逐筆相等

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { makeMargin } from './margin.mjs';   // 2026-11-12：門檻斷言印「實際／門檻／餘裕」（見 margin.mjs 檔頭）
const M = makeMargin();

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5503, GEO = 5504;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });

const hits = [];
// v1.103 起找景點送去免費地圖的字不加城市字尾（舊版是「林場肉羹 宜蘭」），鍵就是使用者打的字
const FIX = {
  '林場肉羹': [
    { lat: '24.6786', lon: '121.7712', display_name: '林場肉羹, 中正路, 羅東鎮, 宜蘭縣, 臺灣',
      class: 'amenity', type: 'restaurant', address: { country: '臺灣', county: '宜蘭縣', town: '羅東鎮' } },
    { lat: '24.9986', lon: '121.5112', display_name: '林場肉羹 分店, 某路, 新北市, 臺灣',
      class: 'amenity', type: 'restaurant', address: { country: '臺灣', city: '新北市' } },
  ],
  '粉鳥林': [
    { lat: '24.4736', lon: '121.8355', display_name: '粉鳥林漁港, 東澳, 南澳鄉, 宜蘭縣, 臺灣',
      class: 'natural', type: 'beach', address: { country: '臺灣', county: '宜蘭縣', town: '南澳鄉' } },
  ],
};
const geoSrv = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/fail') { res.writeHead(500); return res.end('down'); }
  const q = u.searchParams.get('q') || '';
  hits.push(q);
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(FIX[q] || []));
}).listen(GEO);
await sleep(1400);

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };
const fail = (m, x) => { console.error('✗ ' + m + (x ? '\n   ' + x : '')); process.exitCode = 1; };
const yes = (c, m, x) => (c ? ok(m) : fail(m, x));

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844 });
page.on('pageerror', (e) => { console.log('  [pageerror]', e.message); process.exitCode = 1; });

try {
  // 換頁會重載模組 —— 端點覆寫要在每一次文件載入前注入，不然 UI 會打到真的 Nominatim
  await page.evaluateOnNewDocument((geoUrl) => { window.__TQ_GEO_ENDPOINT = geoUrl; }, `http://localhost:${GEO}/search`);
  // 行程頁的當日地圖會抓 OSM 圖磚：指到本機不存在的路徑（404 → 地圖退回示意圖），測試不去抓真的 OSM
  // （2026-11-05 監看實測：沒加這行時每跑一次抓 10 張）
  await page.evaluateOnNewDocument((u) => { window.__TQ_TILE_URL = u; }, `http://localhost:${WEB}/__no_tiles__/{z}/{x}/{y}.png`);
  await page.goto(`http://localhost:${WEB}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');

  const tid = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '宜蘭規劃測試', region: '宜蘭',
      startDate: '2026-10-01', endDate: '2026-10-02', allowWiki: false });
    await s.put({ id: uuid(), type: 'spot', tripId: tid, name: '羅東觀光夜市', emoji: '📍',
      day: 1, order: 0, lat: 24.6779, lng: 121.7674, startMin: 18 * 60, stayMin: 90 });
    return tid;
  });

  // ---------- 入口 ----------
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-list');
  const entries = await page.evaluate(() => ({
    search: [...document.querySelectorAll('button')].filter((b) => b.textContent.includes('搜尋景點加入第')).length,
    manualBtn: [...document.querySelectorAll('button')].filter((b) => /加景點|新增第一個/.test(b.textContent)).length,
    exportBtn: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('匯出成文字')),
  }));
  yes(entries.search >= 2, `調整行程頁每天一顆「🔍 搜尋景點加入第 N 天」（${entries.search} 顆）`);
  yes(entries.manualBtn === 0, '「＋ 加景點」手動入口已移除（手動輸入收進搜尋頁）');
  yes(entries.exportBtn, '調整行程頁有「📤 匯出成文字」');

  // ---------- 搜尋頁 ----------
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${tid}/findspot?day=2`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.fs-bar input');

  // ① 打字不打 API
  const before = hits.length;
  await page.type('.fs-bar input', '林場肉羹', { delay: 30 });
  await sleep(600);
  yes(hits.length === before, '打字過程 0 個 API 請求（不做 autocomplete，按鈕才查）');

  // ② 候選清單
  await page.click('.fs-bar button');
  await page.waitForSelector('.fs-results .fs-row', { timeout: 15000 });
  const rows = await page.evaluate(() => [...document.querySelectorAll('.fs-results .fs-row')].map((r) => ({
    name: r.querySelector('.fs-name').textContent,
    meta: r.querySelector('.fs-meta').textContent,
  })));
  yes(rows.length >= 2 && rows.length <= 6, `候選清單 ${rows.length} 筆`);
  yes(rows[0].name.includes('林場肉羹'), `第一筆：${rows[0].name}`);
  yes(rows[0].meta.includes('餐廳') && rows[0].meta.includes('羅東'), `帶類別與地區：${rows[0].meta}`);
  yes(rows[0].meta.includes('離行程約'), '帶「離行程距離」（有既有座標當中心）');

  // ③ 加入：第 2 天、12:30、停留 1 小時
  await page.evaluate(() => document.querySelector('.fs-results .fs-row .fs-add').click());
  await page.waitForSelector('.fs-results .fs-panel');
  const dayVal = await page.evaluate(() => document.querySelector('.fs-results .fs-panel select').value);
  yes(dayVal === '2', '「哪一天」預選了網址帶的第 2 天');

  // 版面（v1.51.4 改「哪一天/停留多久」兩欄＋「幾點到」整列）：
  // 用「實際渲染的框」量三個欄位的左右邊界 —— 互不重疊、不超出容器
  const gridCheck = () => page.evaluate(() => {
    const panel = document.querySelector('.fs-results .fs-panel').getBoundingClientRect();
    const r = (el) => { const b = el.getBoundingClientRect(); return { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b2: Math.round(b.bottom), w: Math.round(b.width) }; };
    const [daySel, staySel] = [...document.querySelectorAll('.fs-results .fs-grid2 .field')].map(r);
    // v1.103.6：「幾點到」是原生時間框＋「清除」鈕（2026-12-10 12:16 定案 2）；沿用 hourSel／minSel 兩個名字＝時間框、清除鈕
    const [hourSel, minSel] = [...document.querySelectorAll('.fs-results .fs-hm > *')].map(r);
    const hourEl = document.querySelector('.fs-results .fs-hm input[type=time]');
    return {
      daySel, staySel, hourSel, minSel,
      panel: { l: Math.round(panel.left), r: Math.round(panel.right) },
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      hourDefault: hourEl ? (hourEl.value === '' ? '空白' : hourEl.value) : '沒有時間框' };
  });
  const checkGeom = (g, label) => {
    yes(g.daySel.r <= g.staySel.l - 2, `${label}：哪一天(${g.daySel.l}–${g.daySel.r}) 與 停留多久(${g.staySel.l}–${g.staySel.r}) 不重疊`);
    yes(g.hourSel.r <= g.minSel.l - 2, `${label}：時間框(${g.hourSel.l}–${g.hourSel.r}) 與 清除(${g.minSel.l}–${g.minSel.r}) 不重疊`);
    yes(g.hourSel.t >= g.daySel.b2 - 1, `${label}：幾點到那一列在兩欄下方`);
    yes(g.daySel.l >= g.panel.l - 1 && g.staySel.r <= g.panel.r + 1 && g.minSel.r <= g.panel.r + 1,
      `${label}：所有欄位都在容器內（容器 ${g.panel.l}–${g.panel.r}）`);
    const rEq = M.within(Math.abs(g.daySel.w - g.staySel.w), '<=', 2, 'px', `${label}兩欄的寬度差`);
    yes(rEq.ok, `${label}：兩欄等寬（${g.daySel.w}/${g.staySel.w}px）${rEq.tail}`);
    yes(!g.overflow, `${label}：頁面不橫向溢出`);
  };
  let g = await gridCheck();
  checkGeom(g, '390px');
  yes(g.hourDefault === '空白', `幾點到預設是空白（${g.hourDefault}）——沒動就存 null，不會把當下時間存進去（下面「完全沒動」那條驗資料面）`);
  // 2026-11-12 特大拿掉，使用者選得到的最大字級是「大」
  for (const [w, fs, label] of [[360, 'l', '360px＋大字級'], [320, 'l', '320px＋大字級']]) {
    await page.setViewport({ width: w, height: 780 });
    await page.evaluate(async (v) => (await import('./js/prefs.js')).setPref('fs', v), fs);
    await sleep(500);
    g = await gridCheck();
    checkGeom(g, label);
  }
  await page.evaluate(async () => (await import('./js/prefs.js')).setPref('fs', 'm'));
  await page.setViewport({ width: 390, height: 844 });
  await sleep(400);
  // v1.103.6（2026-12-10 12:16 定案 2）：「幾點到」從時／分雙下拉改成原生時間框（iOS 滾輪）
  const tIn = await page.evaluate(() => {
    const t = document.querySelector('.fs-results .fs-panel input[type=time]');
    if (!t) return null;
    t.value = '12:30'; t.dispatchEvent(new Event('input', { bubbles: true }));
    return { selects: document.querySelectorAll('.fs-results .fs-panel select').length };
  });
  yes(tIn && tIn.selects === 2, '「幾點到」是原生時間框（面板裡只剩「哪一天」「停留多久」兩個下拉）', JSON.stringify(tIn));
  await page.evaluate(() => document.querySelector('.fs-results .fs-panel .btn-block').click());
  await sleep(600);
  const added = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const sp = s.spotsOf(tid).find((x) => x.name.includes('林場肉羹'));
    return sp && { day: sp.day, lat: sp.lat, lng: sp.lng, startMin: sp.startMin, stayMin: sp.stayMin,
      quests: s.questsOf(sp.id).length, order: sp.order };
  }, tid);
  yes(!!added, '景點已建立');
  // 座標來源可以是候選（osm）或策展資料庫（db，林場肉羹在庫裡）—— 重點是「當下就有」
  yes(added.lat != null && Math.abs(added.lat - 24.68) < 0.02 && Math.abs(added.lng - 121.77) < 0.02,
    `座標當下就寫進去（${added.lat}, ${added.lng}），不用事後再查`);
  yes(added.day === 2 && added.startMin === 750 && added.stayMin === 60, `第 2 天、12:30、停留 60 分（day=${added.day} start=${added.startMin} stay=${added.stayMin}）`);
  // v1.74：「林場肉羹」是小吃店，不在策展資料庫裡（宜蘭庫裡只有礁溪溫泉、羅東夜市、太平山、
  // 頭城老街．蘭陽博物館、龜山島、三星蔥）→ 一個任務都不產生，由使用者自己新增。
  // 舊斷言「自動產生了 N 個拍照任務」正是 Yolin 回報的問題被測試背書的地方。
  yes(added.quests === 0, `不在策展資料庫的小吃店：0 個任務（${added.quests}），留給使用者自己新增`);
  const marked = await page.evaluate(() => document.querySelector('.fs-results .fs-row .fs-add').textContent);
  yes(marked.includes('已加入'), `列上標示：${marked.trim()}`);

  // 資料面（使用者點名要驗）：完全沒動「幾點到」的加入，startMin 必須是 null，
  // 不能把當下時間存進去
  await page.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '粉鳥林'; });
  await page.click('.fs-bar button');
  await page.waitForFunction(() => [...document.querySelectorAll('.fs-results .fs-row')].some((r) => r.textContent.includes('粉鳥林')), { timeout: 15000 });
  await page.evaluate(() => [...document.querySelectorAll('.fs-results .fs-row')]
    .find((r) => r.textContent.includes('粉鳥林')).querySelector('.fs-add').click());
  await page.waitForSelector('.fs-results .fs-panel');
  await page.evaluate(() => document.querySelector('.fs-results .fs-panel .btn-block').click());
  await sleep(700);
  const untouched = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const sp = s.spotsOf(tid).find((x) => x.name.includes('粉鳥林'));
    return sp && { startMin: sp.startMin ?? null, stayMin: sp.stayMin };
  }, tid);
  yes(untouched && untouched.startMin === null, `沒動「幾點到」→ 存進去是空的（startMin=${untouched && untouched.startMin}），不是當下時間`);

  // 日期自動延長到第 2 天之後？（原本 10/01–10/02，加到第 2 天不用延；驗不變壞即可）
  // ④ 快取：同關鍵字再搜一次 → 0 新請求
  // v1.56.2 起搜尋會帶行程中心（viewbox 偏好）：剛加了第一個有座標的景點，行程中心從「無」
  // 變「有」，重查一次是刻意的（結果會不一樣）；之後同關鍵字再搜就要吃快取
  await page.click('.fs-bar button');
  await sleep(800);
  const before2 = hits.length;
  await page.click('.fs-bar button');
  await sleep(800);
  yes(hits.length === before2, '同關鍵字（同行程中心）第二次搜尋 0 個 API 請求（快取）');

  // 策展庫優先：搜「羅東夜市」第一列是景點庫那筆（2026-12-11 起那一列不再寫「📖 景點資料庫」，改看列的 fs-crow）
  await page.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '羅東夜市'; });
  await page.click('.fs-bar button');
  await page.waitForFunction(() => document.querySelectorAll('.fs-results .fs-row').length > 0, { timeout: 15000 });
  const curated = await page.evaluate(() => [...document.querySelectorAll('.fs-results .fs-row')].map((r) => r.classList.contains('fs-crow')));
  yes(curated.length > 0 && curated[0] === true, '策展資料庫的結果排在前面（本機、零請求、有介紹）');

  // 完成在右上角、一直看得到（2026-12-24；原本在整串結果最底下）；「改用手動輸入」已合併移除
  const bottom = await page.evaluate(() => ({
    done: [...document.querySelectorAll('button')].filter((b) => b.textContent.includes('完成')).map((b) => b.id || b.className),
    see: (() => { const r = document.getElementById('topActionBtn').getBoundingClientRect(); return r.width >= 44 && r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight; })(),
    legacy: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('改用手動輸入') || b.textContent.includes('完成，去調整行程')),
    manual: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('手動輸入地點')),
  }));
  yes(bottom.done.join() === 'topActionBtn' && bottom.see && !bottom.legacy, `「完成」只有一顆、在右上角一直看得到（${bottom.done.join('、')}）`);
  yes(bottom.manual, '手動輸入入口常駐在搜尋頁');

  // 查無結果 → 明確引導「手動輸入『查詢字』」；手動路徑能設天/時間/停留
  await page.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '完全查無此店xyz'; });
  await page.click('.fs-bar button');
  await page.waitForFunction(() => !document.querySelector('.fs-results').textContent.includes('搜尋中'), { timeout: 15000 });
  const noHit = await page.evaluate(() => document.querySelector('.fs-results button')?.textContent || '');
  yes(noHit.includes('手動輸入「完全查無此店xyz」'), `查無結果時引導：「${noHit.trim()}」`);
  await page.evaluate(() => document.querySelector('.fs-results button').click());
  await page.waitForSelector('.modal-card .fs-manual', { timeout: 8000 });
  const manualState = await page.evaluate(() => ({
    title: document.querySelector('.modal-title')?.textContent || '',
    hasX: !!document.querySelector('.modal-x'),
    hasCancel: [...document.querySelectorAll('.modal-actions .btn')].some((b) => b.textContent.includes('取消')),
    name: document.querySelector('.modal-card input[type=text]').value,
    dayOpts: document.querySelectorAll('.modal-card select')[0].options.length,
    hourDefault: document.querySelector('.modal-card .fs-hm input[type=time]').value,   // v1.103.6 原生時間框
  }));
  yes(manualState.title.includes('手動輸入') && manualState.hasX && manualState.hasCancel,
    '手動輸入是彈窗：有標題、右上 ✕、底部取消');
  yes(manualState.name === '完全查無此店xyz' && manualState.dayOpts >= 2 && manualState.hourDefault === '',
    `彈窗帶入查詢字、可設天（${manualState.dayOpts} 選項）、時間預設未設定`);
  // 先用 ✕ 關掉：頁面要回到原狀、不留殘影
  await page.evaluate(() => document.querySelector('.modal-x').click());
  await sleep(300);
  const afterX = await page.evaluate(() => ({
    modal: !!document.querySelector('.modal-card'),
    input: document.querySelector('.fs-bar input').value,
  }));
  yes(!afterX.modal && afterX.input === '完全查無此店xyz', '✕ 關閉後回到搜尋頁原狀，不留殘影');
  // 再開一次、真的加入（第 2 天、不動時間）→ 彈窗自動收起
  await page.evaluate(() => document.querySelector('.fs-results button').click());
  await page.waitForSelector('.modal-card .fs-manual');
  await page.evaluate(() => { document.querySelectorAll('.modal-card select')[0].value = '2'; });
  await page.evaluate(() => document.querySelector('.modal-card .btn-block').click());
  await sleep(700);
  const modalGone = await page.evaluate(() => !document.querySelector('.modal-card'));
  yes(modalGone, '加入成功後彈窗自動收起');
  const manualSpot = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const sp = s.spotsOf(tid).find((x) => x.name.includes('完全查無此店'));
    return sp && { day: sp.day, lat: sp.lat ?? null, quests: s.questsOf(sp.id).length };
  }, tid);
  // v1.74：手動打進來的店名（「完全查無此店」）當然對不上策展資料庫 → 0 個任務。
  // 地點本身照樣建起來，照片與任務由使用者自己加（行程頁的「＋ 新增任務」／加照片）。
  yes(manualSpot && manualSpot.day === 2 && manualSpot.lat === null && manualSpot.quests === 0,
    `手動加入成功：第 ${manualSpot && manualSpot.day} 天、無座標（之後可自動補）、0 個任務（${manualSpot && manualSpot.quests}）`);
  const manualTime = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const sp = s.spotsOf(tid).find((x) => x.name.includes('完全查無此店'));
    return sp.startMin ?? null;
  }, tid);
  yes(manualTime === null, '手動加入沒動時間 → startMin 也是空的');

  // ⑤ 離線
  await page.evaluate(async (u) => (await import('./js/geocode.js')).setGeoEndpoint(u), `http://localhost:${GEO}/fail`);
  await page.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '不存在的神祕店'; });
  await page.click('.fs-bar button');
  await page.waitForFunction(() => !document.querySelector('.fs-results').textContent.includes('搜尋中'), { timeout: 15000 });
  const offlineMsg = await page.evaluate(() => document.querySelector('.fs-results').textContent);
  yes(offlineMsg.includes('沒有網路') && offlineMsg.includes('手動輸入'),
    `連不上時明講並給手動退路：「${offlineMsg.replace(/\s+/g, ' ').slice(0, 34)}…」`);

  // ---------- ⑥ 匯出 round-trip ----------
  console.log('\n— 純文字匯出 round-trip —');
  const rt = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    // 加一個沒有時間的景點，驗證無時間也能 round-trip
    await s.put({ id: uuid(), type: 'spot', tripId: tid, name: '梅花湖', emoji: '📍', day: 2, order: 5 });
    const { exportItineraryText } = await import('./js/itinexport.js');
    const { parseItinerary } = await import('./js/itinerary.js');
    const text = exportItineraryText(tid);
    const parsed = parseItinerary(text);
    const orig = s.spotsOf(tid).map((x) => ({
      name: x.name, day: x.day || 1,
      startMin: Number.isFinite(x.startMin) ? x.startMin : null,
      stayMin: Number.isFinite(x.stayMin) ? x.stayMin : null,
    }));
    const got = parsed.items.map((x) => ({
      name: x.name, day: x.day || 1,
      startMin: Number.isFinite(x.startMin) ? x.startMin : null,
      stayMin: Number.isFinite(x.stayMin) && x.stayMin > 0 ? x.stayMin : null,
    }));
    return { text, title: parsed.title, orig, got };
  }, tid);
  yes(rt.title === '宜蘭規劃測試', `行程名稱 round-trip：「${rt.title}」`);
  yes(rt.orig.length === rt.got.length, `筆數一致（${rt.orig.length}）`);
  let mismatch = null;
  for (let i = 0; i < rt.orig.length; i++) {
    const a = rt.orig[i], b = rt.got.find((x) => x.name === a.name);
    if (!b || b.day !== a.day || b.startMin !== a.startMin || b.stayMin !== a.stayMin) {
      mismatch = JSON.stringify({ a, b });
      break;
    }
  }
  yes(!mismatch, '每一筆的 天/名稱/時間/停留 都 round-trip 相等', mismatch);
  console.log('  匯出樣本：\n' + rt.text.split('\n').slice(0, 6).map((l) => '    ' + l).join('\n'));

  // ---------- 完整真實流程（實機回報的死路，逐步釘住） ----------
  console.log('\n— 完整流程：新建 →「建立旅程」→ 加第一個景點 → 每頁都有下一步 —');
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/new`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.page');
  // ① 沒填名稱：要聚焦到欄位＋明確提示，不是只捲動
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('建立旅程')).click());
  await sleep(400);
  const guard = await page.evaluate(() => ({
    toast: document.getElementById('toast')?.textContent || '',
    focused: document.activeElement?.placeholder || '',
    attn: !!document.querySelector('.field-attn'),
  }));
  yes(guard.toast.includes('取個名字'), `未填名稱有明確提示：「${guard.toast}」`);
  yes(guard.focused.includes('京都'), '而且直接聚焦到名稱欄位');
  yes(guard.attn, '欄位有視覺強調（不是只捲動）');
  // ② 填名稱（不填日期 —— 實機就是這樣觸發 NaN 天的）→ 建立 → 應落在搜尋頁
  await page.type('input[placeholder*="京都"]', '流程驗證');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('建立旅程')).click());
  // 2026-12-10 建好之後先問「先設定航班與住宿／直接找景點」（pickertest C05 驗那一頁）；這裡走直接找景點
  // v1.103.6 起建好直接進設定精靈：航班、住宿都按「下一步」→ 找景點
  for (const w of ['/flights', '/stays']) {
    await page.waitForFunction((x) => location.hash.includes(x) && !!document.querySelector('.setup-next'), { timeout: 20000 }, w);
    await page.evaluate(() => document.querySelector('.setup-next').click());
  }
  await page.waitForSelector('.fs-bar input', { timeout: 20000 });
  ok('建立成功，直接落在搜尋頁');
  const tid2 = await page.evaluate(() => location.hash.match(/trip\/([^/]+)\//)[1]);
  // ③ 搜尋並加入第一個景點：沒有日期時「哪一天」也要有選項
  await page.evaluate(() => { document.querySelector('.fs-bar input').value = '粉鳥林'; });
  await page.click('.fs-bar button');
  await page.waitForSelector('.fs-results .fs-row', { timeout: 15000 });
  await page.evaluate(() => document.querySelector('.fs-results .fs-row .fs-add').click());
  await page.waitForSelector('.fs-results .fs-panel');
  const dayOpts = await page.evaluate(() => [...document.querySelectorAll('.fs-results .fs-panel select')[0].options].length);
  yes(dayOpts >= 2, `沒有日期的行程「哪一天」仍有 ${dayOpts} 個選項（NaN 天已防呆）`);
  await page.evaluate(() => document.querySelector('.fs-results .fs-panel .btn-block').click());
  await sleep(700);
  const flowSpot = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const sp = s.spotsOf(tid)[0];
    return sp && { day: sp.day, finite: Number.isFinite(sp.day), lat: sp.lat };
  }, tid2);
  yes(flowSpot && flowSpot.finite && flowSpot.day >= 1, `加入的景點 day=${flowSpot && flowSpot.day}（不是 NaN）`);
  // ④ 回到各頁：零/一個景點的每一頁都要有可用的下一步
  for (const [name, path] of [
    ['行程頁', ''], ['主頁', '/home'], ['調整行程', '/plan'], ['照片', '/people'],
    ['分帳', '/expenses'], ['回顧', '/memories'],
  ]) {
    await page.goto('about:blank');
    await page.goto(`http://localhost:${WEB}/#/trip/${tid2}${path}`, { waitUntil: 'networkidle0' });
    await sleep(600);
    const info = await page.evaluate(() => ({
      btns: [...document.querySelectorAll('#view button')].filter((b) => b.offsetParent && b.textContent.trim()).length,
    }));
    yes(info.btns >= 1, `「${name}」有 ${info.btns} 顆可按的按鈕（不是死路）`);
  }
  // ⑤ 行程頁看得到剛加的景點
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${tid2}`, { waitUntil: 'networkidle0' });
  await sleep(700);
  const tripTxt = await page.evaluate(() => document.getElementById('view').innerText);
  yes(tripTxt.includes('粉鳥林'), '行程頁看得到剛剛加入的景點');

  console.log('\n' + M.summary());
  console.log('\n規劃第 1 批測試結束');
} catch (e) {
  fail('例外：' + (e && e.stack || e));
} finally {
  await browser.close();
  web.kill(); geoSrv.close();
}
console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
