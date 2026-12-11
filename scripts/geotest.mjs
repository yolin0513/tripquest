// 景點定位：照片 GPS 中位數、地名查詢（節流/快取/防呆）、手動貼座標（npm run geotest）
//
// 地名查詢打的是假的 Nominatim（本機起一個），才能驗三件真正要緊的事而不騷擾
// 真服務：①每秒最多一次、②查過必快取（第二輪零請求）、③離整趟太遠的結果要丟掉。

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5497, GEO = 5498;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });

// ---- 假的 Nominatim ----
const hits = [];   // {q, at}
// v1.103 起查詢不加行程的城市字尾（2026-12-10 Yolin：行程會跨縣市甚至跨國），鍵就是清理後的店名；舊版是「店名 宜蘭」
const FIX = {
  '林場肉羹': [24.678, 121.771], '北門綠豆沙牛乳大王-羅東店': [24.679, 121.766],
  '山風民宿hillstay': [24.672, 121.769], '中興文化創意園區': [24.665, 121.752],
  '石頭鄉燜烤玉米-羅東總店': [24.677, 121.770],
  // 陷阱：同名的店在冰島（離中心 9000 公里）——防呆要把它丟掉
  '同名很遠的店': [64.14, -21.94],
  // G02（2026-12-11 北海道神宮被標到旭川美術館）：第三個值＝回的名字。用 Google 加的「合成神宮」，免費地圖回的是附近的「合成美術館」
  '合成神宮': [24.680, 121.770, '合成美術館, 合成市'],
  '合成溫泉館': [24.676, 121.768, '合成溫泉館, 合成市'],
};
// v1.74 的 R9 用：改成回真正的 `format=jsonv2` 形狀（欄位是 category 不是 class）
let geoMode = 'plain';
const JSONV2 = {
  '單筆類別': [{ lat: '24.75', lon: '121.75', display_name: '宜蘭火車站, 宜蘭縣', category: 'railway', type: 'train_station' }],
  '舊格式類別': [{ lat: '24.75', lon: '121.75', display_name: '某景點, 宜蘭縣', class: 'tourism', type: 'attraction' }],
  // 兩筆的 category 都是 railway（cls 的加分一樣），只差 type —— 這樣才驗得到
  // 「train_station 有沒有被當成車站」。若兩筆的 cls 不同，勝負會被 cls 的加分先決定，
  // 那條斷言就是被別條規則順便擋掉的假斷言（2026-09-21 突變實測踩過）。
  // 排序是穩定的，所以把「不是車站」的那筆放前面：沒有 type 加分就會維持在第一名。
  '同名車站': [
    { lat: '45.80', lon: '126.53', display_name: '同名車站, 黑龍江', category: 'railway', type: 'rail' },
    { lat: '24.75', lon: '121.75', display_name: '同名車站, 宜蘭縣', category: 'railway', type: 'train_station' },
  ],
};
const geoSrv = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const q = u.searchParams.get('q') || '';
  hits.push({ q, at: Date.now() });
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  if (geoMode === 'jsonv2') { res.end(JSON.stringify(JSONV2[q] || [])); return; }
  const hit = FIX[q];
  res.end(JSON.stringify(hit ? [{ lat: String(hit[0]), lon: String(hit[1]), display_name: hit[2] || q }] : []));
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
  await page.goto(`http://localhost:${WEB}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');
  await page.evaluate(async (geoUrl) => {
    (await import('./js/geocode.js')).setGeoEndpoint(geoUrl);
  }, `http://localhost:${GEO}/search`);

  // 行程：2 個有座標（羅東夜市、粉鳥林）＋ 6 個沒有（其中一個是「家」、一個是遠方陷阱）
  const ids = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '宜蘭遊', region: '宜蘭', allowWiki: false });
    const mk = async (name, extra = {}) => {
      const id = uuid();
      await s.put({ id, type: 'spot', tripId: tid, name, emoji: '📍', day: 1, order: 0, ...extra });
      return id;
    };
    const withCoord = [await mk('羅東觀光夜市', { lat: 24.6779, lng: 121.7674 }), await mk('粉鳥林', { lat: 24.4736, lng: 121.8355 })];
    const noCoord = {
      food: await mk('林場肉羹'),
      drink: await mk('北門綠豆沙牛乳大王-羅東店'),
      stay: await mk('山風民宿hillstay（好評）'),
      home: await mk('家'),
      far: await mk('同名很遠的店'),
      none: await mk('查不到的神祕小店'),
      gWrong: await mk('合成神宮', { googlePlaceId: 'ChIJgeoTest0001' }),
      gRight: await mk('合成溫泉館', { googlePlaceId: 'ChIJgeoTest0002' }),
    };
    return { tid, withCoord, noCoord };
  });

  // ---------- parseCoordInput ----------
  console.log('— 貼座標 —');
  const parses = await page.evaluate(async () => {
    const { parseCoordInput } = await import('./js/geocode.js');
    return {
      raw: parseCoordInput('24.677, 121.767'),
      gmapAt: parseCoordInput('https://www.google.com/maps/@24.6779,121.7674,15z'),
      gmapPin: parseCoordInput('https://maps.google.com/maps?x=1!3d24.6779!4d121.7674!z'),
      junk: parseCoordInput('羅東夜市超好吃'),
      outOfRange: parseCoordInput('124.677, 921.767'),
    };
  });
  yes(parses.raw?.lat === 24.677, '「24.677, 121.767」解析成功');
  yes(parses.gmapAt?.lng === 121.7674, 'Google 地圖 @lat,lng 網址解析成功');
  yes(parses.gmapPin?.lat === 24.6779, 'Google 地圖 !3d!4d 網址解析成功');
  yes(parses.junk === null && parses.outOfRange === null, '亂貼的字與超出範圍的數字都拒絕');

  // ---------- 照片 GPS 中位數 ----------
  console.log('\n— 照片 GPS —');
  const med = await page.evaluate(async (ids) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const geo = await import('./js/geocode.js');
    // 「查不到的神祕小店」有三張照片：兩張在店裡、一張在車上拍的離群值
    const qid = uuid();
    await s.put({ id: qid, type: 'quest', tripId: ids.tid, spotId: ids.noCoord.none, title: 't', kind: 'thing', order: 0 });
    const mkSub = (gps) => s.addSubmission({ tripId: ids.tid, questId: qid, memberId: null,
      photoHash: uuid().replace(/-/g, ''), thumbHash: null, gps, takenAt: Date.now(), caption: '' });
    await mkSub({ lat: 24.701, lng: 121.801 });
    await mkSub({ lat: 24.702, lng: 121.802 });
    await mkSub({ lat: 24.950, lng: 122.100 });     // 離群值
    return geo.photoCoordsForSpot(ids.noCoord.none);
  }, ids);
  yes(med && med.lat === 24.702 && med.lng === 121.802, `取中位數，不被離群值拖走（${med.lat}, ${med.lng}）`, JSON.stringify(med));

  // ---------- 整趟補齊 ----------
  console.log('\n— 整趟補齊（假 Nominatim）—');
  const r1 = await page.evaluate(async (tid) => (await import('./js/geocode.js')).fillTripCoords(tid), ids.tid);
  const after = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    return Object.fromEntries(s.spotsOf(tid).map((x) => [x.name, { lat: x.lat, src: x.geoSrc || null }]));
  }, ids.tid);
  console.log('  結果：', JSON.stringify(r1));
  yes(r1.found >= 4, `補上了 ${r1.found} 個位置`);
  yes(after['林場肉羹'].src === 'osm' && Math.abs(after['林場肉羹'].lat - 24.678) < 0.01, '「林場肉羹」用地名查到（不帶城市字尾，靠行程中心點）');
  // 行程存著 region＝宜蘭（舊行程）：送出去的每一個查詢都不准帶「宜蘭」（v1.103）。母體：補齊這一輪的請求
  yes(hits.length >= 4 && hits.every((h) => !h.q.includes('宜蘭')), `G01 補齊位置的查詢都不加城市字尾（${hits.length} 個請求）`, JSON.stringify(hits.map((h) => h.q)));
  yes(after['山風民宿hillstay（好評）'].src === 'osm', '括號註記清掉後照樣查得到民宿');
  yes(after['查不到的神祕小店'].src === 'photo' && after['查不到的神祕小店'].lat === 24.702, '有照片 GPS 的優先用照片（中位數）');
  yes(after['家'].lat == null, '「家」這種名字不拿去查（清理後太短）');
  yes(after['同名很遠的店'].lat == null, '查到的座標離整趟 9000 公里 → 當查錯丟掉，不亂猜');
  // G02：用 Google 加的景點，免費地圖回的名字對不上（附近的美術館）→ 不補；對得上的照補（對照，證明不是一律不補）
  yes(after['合成神宮'].lat == null && after['合成溫泉館'].src === 'osm' && hits.some((h) => h.q === '合成神宮'),
    'G02 用 Google 加的景點：免費地圖回的名字對不上（「合成神宮」回「合成美術館」）就不補；對得上的照補', JSON.stringify({ w: after['合成神宮'], r: after['合成溫泉館'] }));

  // 節流：相鄰請求至少隔 1 秒
  let minGap = Infinity;
  for (let i = 1; i < hits.length; i++) minGap = Math.min(minGap, hits[i].at - hits[i - 1].at);
  yes(hits.length >= 4 && minGap >= 1000, `每秒最多一次（${hits.length} 個請求，最小間隔 ${minGap}ms）`);

  // 快取：再跑一輪，不可以有任何新請求（查到的存進景點了、查不到的有負面快取）
  const before = hits.length;
  const r2 = await page.evaluate(async (tid) => (await import('./js/geocode.js')).fillTripCoords(tid), ids.tid);
  yes(hits.length === before, `第二輪零請求（快取生效；這輪只剩 ${r2.tried} 個沒座標的再確認）`);

  // ---------- UI：plan 的按鈕、景點設定的位置區 ----------
  console.log('\n— UI —');
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-list');
  // v1.114（第 6 點）：這趟有兩站帶 Google 地點＝有開 Google 的行程 → 不出現「📍 自動找出景點位置」；把那兩站的 place ID 拿掉（變成沒開 Google 的行程）→ 照舊出現
  const findBtn = () => page.evaluate(() => [...document.querySelectorAll('button')].map((b) => b.textContent).find((x) => x.includes('自動找出景點位置')));
  const planBtnG = await findBtn();
  yes(!planBtnG, '有開 Google 的行程：調整行程頁沒有「自動找出景點位置」', String(planBtnG));
  await page.evaluate(async (ids) => { const s = await import('./js/store.js'); for (const id of [ids.noCoord.gWrong, ids.noCoord.gRight]) await s.patch(id, { googlePlaceId: null }); }, ids);
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-list');
  const planBtn = await findBtn();
  yes(!!planBtn, `調整行程頁有入口：「${planBtn?.trim()}」`);

  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/spot/${ids.noCoord.home}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.page.form');
  const spotUI = await page.evaluate(() => ({
    line: [...document.querySelectorAll('.form-hint')].map((x) => x.textContent).find((x) => x.includes('位置')),
    btns: [...document.querySelectorAll('button')].map((b) => b.textContent.trim()).filter((x) => /查位置|貼座標|清除位置/.test(x)),
  }));
  yes(spotUI.line?.includes('還沒有位置'), `景點設定顯示狀態：「${spotUI.line}」`);
  yes(spotUI.btns.length === 3, `有 查位置 / 貼座標 / 清除位置 三顆（${spotUI.btns.join('、')}）`);

  // 貼座標 → 清除，走完整流程
  await page.evaluate(async (sid) => {
    const s = await import('./js/store.js');
    const { parseCoordInput } = await import('./js/geocode.js');
    const c = parseCoordInput('24.66, 121.75');
    await s.patch(sid, { lat: c.lat, lng: c.lng, geoSrc: 'manual' });
  }, ids.noCoord.home);
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/spot/${ids.noCoord.home}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.page.form');
  const manual = await page.evaluate(() => [...document.querySelectorAll('.form-hint')].map((x) => x.textContent).find((x) => x.includes('位置')));
  yes(manual?.includes('手動'), `手動設定後顯示來源：「${manual}」`);

  // ---------- v1.74：jsonv2 的欄位名與火車站排序（R9） ----------
  // 兩個現行 bug：(1) `format=jsonv2` 回的是 `category` 不是 `class`，所以 `cls` 永遠空字串
  //     —— rankHits 給景點類的 +1 從來沒加過；(2) 只認 `type === 'station'`，而 OSM 的
  //     火車站多半是 `train_station`，「宜蘭火車站」因此排到黑龍江的車站後面。
  geoMode = 'jsonv2';
  // 端點要重設：前面每一次 `page.goto` 都會把模組狀態砍掉重來，BASE 會回到真的
  // Nominatim（第一次寫這段時就是這樣打到真網路的 —— 打真網路的測試不進 npm test）。
  const r9 = await page.evaluate(async (geoUrl) => {
    const g = await import('./js/geocode.js');
    g.setGeoEndpoint(geoUrl);
    const one = await g.geocodeSearch('單筆類別', { limit: 3 });
    const two = await g.geocodeSearch('同名車站', { limit: 5 });
    const old = await g.geocodeSearch('舊格式類別', { limit: 3 });
    return { cls: one[0] && one[0].cls, order: two.map((x) => x.type), oldCls: old[0] && old[0].cls, n: two.length };
  }, `http://localhost:${GEO}/search`);
  yes(r9.cls === 'railway', `jsonv2 的 category 讀得到（cls=${r9.cls}；修正前永遠是空字串）`);
  yes(r9.oldCls === 'tourism', `對照組：舊形狀的 class 仍然讀得到（cls=${r9.oldCls}）`);
  yes(r9.n === 2, `前置：同名車站有兩筆（${r9.n}）`);
  yes(r9.order[0] === 'train_station', `火車站排在同類別的鐵軌之前（${r9.order.join('→')}）`);

  console.log('\n定位測試結束');
} catch (e) {
  fail('例外：' + (e && e.stack || e));
} finally {
  await browser.close();
  web.kill(); geoSrv.close();
}
console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
