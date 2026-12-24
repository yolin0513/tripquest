// v1.138.0 守夜檢測第一批修正的測試（npm run fixes138test；在 test:chain 裡）。
// 涵蓋的程式：js/nearby.js js/aicontent.js js/ai.js js/enrich.js js/badges.js js/views/weather.js js/weather.js js/views/trip.js js/views/album.js
//   js/memory.js js/trailer.js css/style.css
// FX1 急救查詢逾時不說「沒有」；FX2 重新產生文案：失敗時舊的留著；FX3 照片字幕只問新的；FX4 匯入太長被截斷要講、要入帳；
// FX5 圖沒下載成不清記錄（404 才清）；FX6 徽章日期照手機當地；FX7 預報範圍外不標第幾天、不提醒；FX8 錄影可以取消；
// FX9 還沒做好就連按播放只會有一個播放器；FX10 320 寬：「任務」鈕不被切、徽章統計不折行、提示字看得到；FX11 加一站只問新的那站；FX12 讀不了的照片講原因；FX13 320 寬折行時最後一行不會只剩一個字；FX14 一次選多張，幾張沒加進來、為什麼講一次講清楚。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let pass = 0, fail = 0;
const J = (x) => JSON.stringify(x);
const yes = (c, m, x) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (x === undefined ? '' : '｜' + (typeof x === 'string' ? x : J(x)))); } };

const PORT = 5839, BASE = `http://localhost:${PORT}`;
const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });

// 外站全部由這裡回；沒列到的一律 503
const net = { overpass: null, ai: null, img: null, wx: null, aiReq: [], overpassN: 0 };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const aiReply = (text, stop = 'end_turn') => ({ status: 200, contentType: 'application/json', headers: cors,
  body: J({ content: [{ type: 'text', text }], stop_reason: stop, usage: { input_tokens: 100, output_tokens: 100 } }) });
async function open(width = 390) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.emulateTimezone('Asia/Taipei');
  await page.setBypassServiceWorker(true);
  page.on('pageerror', (e) => { fail++; console.log('✗ pageerror ' + e.message); });
  await page.setRequestInterception(true);
  page.on('request', async (r) => {
    const u = r.url();
    if (u.startsWith(BASE) || /^(data|blob):/.test(u)) return r.continue().catch(() => {});
    if (r.method() === 'OPTIONS') return r.respond({ status: 204, headers: { ...cors, 'access-control-allow-methods': '*' } }).catch(() => {});
    let a = null;
    if (/interpreter/.test(u)) { net.overpassN++; a = net.overpassFn ? await net.overpassFn(u) : net.overpass; }
    else if (u.includes('api.anthropic.com')) { const b = JSON.parse(r.postData() || '{}'); net.aiReq.push(b); a = net.ai && net.ai(b); }
    else if (u.includes('img.example')) a = net.img;
    else if (u.includes('api.open-meteo.com/v1/forecast')) a = net.wx;
    return r.respond(a || { status: 503, headers: cors, body: '' }).catch(() => {});
  });
  await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await page.evaluate(async () => { (await import('./js/sync.js')).setConfig({ mode: 'local', url: '' }); });
  return { ctx, page };
}
// 合成旅程：n 個任務各一張照片
const mkTrip = (page, o = {}) => page.evaluate(async (o) => {
  const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js'), { myDeviceId } = await import('./js/identity.js'), db = await import('./js/db.js');
  const g = uuid(), t = uuid(), m = uuid(), sp = uuid();
  await s.put({ id: g, type: 'group', name: '範例' });
  await s.put({ id: m, type: 'member', groupId: g, displayName: '甲' });
  await s.put({ id: t, type: 'trip', groupId: g, title: '範例小旅行', region: '範例', allowWiki: false, aiEnabled: !!o.ai, createdByDevice: myDeviceId(),
    startDate: o.start || '2024-03-01', endDate: o.end || '2024-03-02' });
  await s.put({ id: sp, type: 'spot', tripId: t, name: '甲・車站', emoji: '📍', day: 1, order: 0, lat: 25.04, lng: 121.5 });
  const qs = [];
  for (let i = 0; i < (o.photos || 0); i++) {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240;
    const x = c.getContext('2d'); x.fillStyle = `hsl(${i * 70},60%,60%)`; x.fillRect(0, 0, 320, 240);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
    await db.putBlob({ hash: 'ph' + i, blob, w: 320, h: 240, bytes: blob.size, kind: 'photo' });
  }
  for (let i = 0; i < (o.photos || 1); i++) {
    const q = uuid(); qs.push(q);
    await s.put({ id: q, type: 'quest', tripId: t, spotId: sp, title: '拍下站牌 ' + i, kind: 'thing', order: i });
    if (i < (o.subs ?? (o.photos || 0))) await s.put({ id: uuid(), type: 'submission', tripId: t, questId: q, memberId: m, photoHash: 'ph' + i, thumbHash: 'ph' + i, createdAt: Date.UTC(2024, 2, 1, 3) + i * 60000 });
  }
  if (o.ai) await (await import('./js/aikeys.js')).setTripKey(t, { key: 'sk-ant-' + 'FAKE'.repeat(8) });
  return { g, t, m, sp, qs };
}, o);

try {
  // ---------- 純函式與模組 ----------
  {
    const { ctx, page } = await open();
    // FX1
    net.overpass = { status: 200, contentType: 'application/json', headers: cors, body: J({ elements: [], remark: 'runtime error: Query timed out in "query" at line 1 after 11 seconds.' }) };
    const ask = () => page.evaluate(async () => { const r = await (await import('./js/nearby.js')).nearbyFacilities(25.04, 121.5); return { failed: !!r.failed, n: r.results.length }; });
    net.overpassN = 0;
    const a1 = await ask(), n1 = net.overpassN;
    yes(a1.failed && n1 >= 2, `FX1 急救查詢逾時（200＋runtime error）：換下一個鏡像，都不行就說查詢失敗、不說「附近沒有」（問了 ${n1} 個）`, a1);
    net.overpass = { status: 200, contentType: 'application/json', headers: cors, body: J({ elements: [] }) };
    const e1 = await ask();
    net.overpass = { status: 200, contentType: 'application/json', headers: cors, body: J({ elements: [{ type: 'node', id: 1, lat: 25.041, lon: 121.501, tags: { amenity: 'pharmacy', name: '合成藥局' } }] }) };
    const a2 = await ask();
    yes(!e1.failed && e1.n === 0 && a2.n === 1, 'FX1b 空的結果不存：下一次再問就看得到', { e1, a2 });
    // FX1c（v1.144.0）主站很慢（6 秒）：等 hedgeMs 就再問下一個鏡像，用先回來的那一份、不必等主站
    const okBody = { status: 200, contentType: 'application/json', headers: cors, body: J({ elements: [{ type: 'node', id: 2, lat: 35.011, lon: 135.761, tags: { amenity: 'hospital', name: '合成醫院' } }] }) };
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    net.overpassFn = async (u) => { if (u.includes('overpass-api.de')) await wait(6000); return okBody; };
    net.overpassN = 0;
    const timed = (opt, lat) => page.evaluate(async (o, la) => { const t0 = performance.now(); const r = await (await import('./js/nearby.js')).nearbyFacilities(la, 135.76, o); return { failed: !!r.failed, n: r.results.length, ms: Math.round(performance.now() - t0) }; }, opt, lat);
    const c1 = await timed({ hedgeMs: 400, totalMs: 20000 }, 35.01);
    yes(!c1.failed && c1.n === 1 && c1.ms >= 350 && c1.ms < 4000 && net.overpassN === 2, `FX1c 主站慢：${c1.ms}ms 就拿到第二個鏡像的（問了 ${net.overpassN} 個），不等主站的 6 秒`, c1);
    // FX1d 全部都不回：到整體上限（1.5 秒）就說查詢失敗，不會一直等
    net.overpassFn = async () => { await wait(6000); return okBody; };
    const d1 = await timed({ hedgeMs: 300, totalMs: 1500 }, 36.01);
    yes(d1.failed && d1.ms >= 1300 && d1.ms < 4000, `FX1d 鏡像都不回：${d1.ms}ms 到整體上限就說查詢失敗`, d1);
    // FX1e 預設值：整體最久等 45 秒（Yolin 12-18 要拉長）；單一鏡像慢 13 秒（以前 12 秒就放棄）現在等得到
    const W = await page.evaluate(async () => (await import('./js/nearby.js')).SOS_WAIT_MS);
    yes(W === 45000, 'FX1e 整體上限是 45 秒', W);
    net.overpassFn = null;

    // BZ1（v1.145.0）忙碌小圖八種：每一張檔案都在、都在離線清單裡；沒這一種就用看地圖那張
    const bzs = await page.evaluate(async () => {
      const u = await import('./js/ui.js');
      const sw = await (await fetch('./sw.js')).text();
      const out = [];
      for (const k of u.BUSY_KINDS) {
        const el = u.busyIco(k, 40);
        const im = new Image(); im.src = el.getAttribute('src');
        await new Promise((r) => { im.onload = r; im.onerror = r; });
        out.push({ k, kind: el.dataset.kind, w: im.naturalWidth, off: sw.includes(`'./media/busy/${k}.png'`), size: el.width, cls: el.className });
      }
      return { out, bad: u.busyIco('nope').dataset.kind };
    });
    yes(bzs.out.length === 8 && bzs.out.every((x) => x.kind === x.k && x.w >= 200 && x.off && x.size === 40 && x.cls === 'busy-ico') && bzs.bad === 'map',
      'BZ1 忙碌小圖八種：檔案都在、都在離線清單、照指定的大小；沒這一種就用看地圖那張', bzs);

    // FX6：台灣 3/1 早上 7 點＝UTC 2/29 23 點
    const d = await page.evaluate(async () => (await import('./js/badges.js')).localDay(Date.UTC(2024, 1, 29, 23)));
    const T6 = await mkTrip(page, { photos: 1, subs: 0 });
    const bird = await page.evaluate(async (T) => {
      const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
      await s.put({ id: uuid(), type: 'submission', tripId: T.t, questId: T.qs[0], memberId: T.m, photoHash: 'ph0', thumbHash: 'ph0', createdAt: Date.UTC(2024, 1, 29, 23) });
      return (await import('./js/badges.js')).statsFor(T.t, T.m);
    }, T6);
    yes(d === '2024-03-01' && bird.earlyBird === true && bird.doneCount === 1, 'FX6 第一天早上 7 點（台灣）拍的算第一天，拿得到早鳥', { d, bird });

    // FX7 純函式
    const w = await page.evaluate(async () => {
      const { tripForecastDays: f, outOfForecast: o } = await import('./js/views/weather.js');
      const days = Array.from({ length: 16 }, (_, i) => ({ date: `2024-05-${String(i + 1).padStart(2, '0')}` }));
      const t = (a, b) => ({ startDate: a, endDate: b });
      const c = [t('2024-06-01', '2024-06-03'), t('2024-04-01', '2024-04-03'), t('2024-04-30', '2024-05-02'), t('2024-05-16', '2024-05-20'), {}];
      return c.map((x) => [o(x, days), f(x, days).map((d) => d._tripDay ?? '-').join('')]);
    });
    yes(J(w) === J([['early', '-----'], ['past', '-----'], [null, '23'], [null, '1'], [null, '-----']]), 'FX7 預報範圍：還早／結束了不標第幾天，跨在邊上的照標', w);

    // FX5
    const r5 = async (status) => {
      net.img = status === 200 ? { status: 200, contentType: 'image/png', headers: cors, body: PNG } : { status, headers: cors, body: '' };
      return page.evaluate(async (status) => {
        const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
        const g = uuid(), t = uuid(), sp = uuid(), q = uuid();
        await s.put({ id: g, type: 'group', name: 'x' });
        await s.put({ id: t, type: 'trip', groupId: g, title: 'x', region: 'x', allowWiki: true, startDate: '2024-03-01', endDate: '2024-03-01' });
        const E = await import('./js/enrich.js');
        const V = E.ENRICH_VERSION || 99;
        await s.put({ id: sp, type: 'spot', tripId: t, name: 'x', day: 1, order: 0, lat: 25, lng: 121, heroHash: 'gone', heroUrl: 'https://img.example/' + status + '.jpg', _enrichV: V });
        await s.put({ id: q, type: 'quest', tripId: t, spotId: sp, title: 'x', kind: 'food', order: 0, refHash: 'gone2', refUrl: 'https://img.example/q' + status + '.jpg', _enrichV: V });
        const orig = window.fetch; let tried = 0;
        window.fetch = (u, o) => { if (String(u).includes('img.example')) tried++; return orig(u, o); };
        await E.enrichTrip(t).catch(() => {});
        window.fetch = orig;
        return { tried, hero: s.getRaw(sp).heroHash, ref: s.getRaw(q).refHash };
      }, status);
    };
    const f5 = await r5(503), g5 = await r5(404);
    yes(f5.tried >= 2 && f5.hero === 'gone' && f5.ref === 'gone2', 'FX5 圖暫時下載不到（503）：記錄不動，不會同步出去害旅伴的圖也不見', f5);
    yes(g5.tried >= 2 && g5.hero !== 'gone' && g5.ref !== 'gone2', 'FX5b 網址真的不在了（404）：才重新找', g5);

    // FX4
    const read = () => page.evaluate(async () => {
      const k = await import('./js/aikeys.js'), A = await import('./js/ai.js');
      await k.setTripKey(k.DEVICE_KEY_ID, { key: 'sk-ant-' + 'FAKE'.repeat(8) });
      const before = (await k.getDeviceKey()).usedMicroUsd || 0;
      const r = await A.aiReadItinerary({ text: '第一天 車站' });
      return { r, spent: ((await k.getDeviceKey()).usedMicroUsd || 0) - before };
    });
    net.aiReq.length = 0;
    net.ai = () => aiReply('[{"day":1,"name":"車站"},{"day":1,"na', 'max_tokens');
    const c4 = await read(); const body4 = net.aiReq[0] || {};
    net.ai = () => aiReply('[{"day":1,"name":"車站"}]');
    const ok4 = await read();
    yes(c4.r.error === 'cut' && c4.spent > 0 && (body4.thinking || {}).type === 'disabled' && ok4.r.rows && ok4.r.rows.length === 1,
      'FX4 匯入的行程太長被截斷：明講、花掉的錢有入帳；思考關掉，額度都用在答案上', { c4, t: body4.thinking, ok4 });
    await ctx.close();
  }

  // ---------- FX2／FX3 AI 文案 ----------
  {
    const { ctx, page } = await open();
    const T = await mkTrip(page, { ai: true, photos: 3, subs: 2 });
    const caps = () => page.evaluate(async (t) => { const c = await import('./js/aicontent.js'); await c.ensurePhotoCaptions(t); return c.aiPayload(t, 'photoCaptions'); }, T.t);
    let n = 0;
    net.ai = (b) => { const k = (J(b.messages).match(/\\n\d+\. 第|：\\n1\. 第/g) || []).length; n++; return aiReply(J(Array.from({ length: Math.max(k, 1) }, (_, i) => `第${n}輪字幕${i}`))); };
    net.aiReq.length = 0;
    const p1 = await caps(); const n1 = net.aiReq.length;
    await page.evaluate(async (T) => { const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
      await s.put({ id: uuid(), type: 'submission', tripId: T.t, questId: T.qs[2], memberId: T.m, photoHash: 'ph2', thumbHash: 'ph2', createdAt: Date.UTC(2024, 2, 1, 5) }); }, T);
    const p2 = await caps(); const ask2 = J((net.aiReq[n1] || {}).messages || '');
    const n2 = net.aiReq.length;
    await caps();
    yes(n1 === 1 && Object.keys(p1 || {}).length === 2 && n2 === 2 && Object.keys(p2 || {}).length === 3 && p2.ph0 === p1.ph0 && p2.ph1 === p1.ph1 && !ask2.includes('拍下站牌 0') && ask2.includes('拍下站牌 2'),
      'FX3 多拍一張：只問新的那張，已經看過的字幕不變、不重付', { n1, n2, p1, p2 });
    yes(n2 === 2 && net.aiReq.length === 2, 'FX3b 照片沒變：不再問', net.aiReq.length);

    // FX3c：重新產生時 AI 漏了一張
    const keepAi = net.ai;
    await page.evaluate(async (t) => { const s = await import('./js/store.js'); const r = s.exportRecords().find((x) => x.type === 'aiText' && x.tripId === t && x.key === 'photoCaptions'); await s.patch(r.id, { sig: 'redo' }); }, T.t);
    net.ai = () => aiReply(J(['重寫過的字幕甲', '重寫過的字幕乙', '']));
    const p3 = await caps(); net.ai = keepAi;
    const kept = Object.keys(p2).filter((k) => p3[k] === p2[k]).length;
    yes(Object.keys(p3).length === 3 && kept === 1, 'FX3c 重新產生時沒寫到的那張：舊字幕留著', { p2, p3 });

    // FX11：景點介紹，加一站只問那一站
    const blurb = () => page.evaluate(async (t) => { const c = await import('./js/aicontent.js'); await c.ensureSpotBlurbs(t); return (await import('./js/store.js')).spotsOf(t).map((s) => [s.name, s.blurb]); }, T.t);
    net.ai = (b) => { const u = J(b.messages); const k = (u.match(/\\n\d+\. /g) || []).length; n++; return aiReply(J(Array.from({ length: Math.max(k, 1) }, (_, i) => `第${n}輪寫的景點介紹第${i}句`))); };
    const k0 = net.aiReq.length; const b1 = await blurb(); const k1 = net.aiReq.length;
    await page.evaluate(async (T) => { const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js'); await s.put({ id: uuid(), type: 'spot', tripId: T.t, name: '丁・新加的', day: 1, order: 5 }); }, T);
    const b2 = await blurb(); const k2 = net.aiReq.length; const askB = J((net.aiReq[k1] || {}).messages || '').split('地點清單')[1] || '';
    await page.evaluate(async (T) => { await (await import('./js/store.js')).patch(T.sp, { name: '甲・改名了' }); }, T);
    const b3 = await blurb(); const askC = J((net.aiReq[k2] || {}).messages || '').split('地點清單')[1] || '';
    yes(k1 - k0 === 1 && k2 - k1 === 1 && b2[0][1] === b1[0][1] && b2.length === 2 && /寫的景點介紹/.test(b2[1][1]) && askB.includes('丁・新加的') && !askB.includes('甲・'), 'FX11 加一站：只問新的那一站，其他站不重問、不重付', { b1, b2, askB });
    yes(askC.includes('甲・改名了') && !askC.includes('丁・') && b3[0][1] !== b2[0][1] && b3[1][1] === b2[1][1], 'FX11b 改了名字的那一站：重新問', { b3, askC });

    // FX12：讀不了的照片
    const bad = await page.evaluate(async (T) => { try { await (await import('./js/photos.js')).importPhoto(new File([new Uint8Array(300)], 'a.heic', { type: 'image/heic' }), { tripId: T.t, questId: T.qs[0] }); return 'OK'; } catch (e) { return String(e && e.message); } }, T);
    yes(/讀不了這張照片/.test(bad), 'FX12 壞掉或不支援的照片：講得出原因，不是 undefined', bad);

    // FX14：任務 0 已經有照片，選一張好的＋兩張壞的
    const many = await page.evaluate(async (T) => {
      const S = await import('./js/store.js'); S.setActiveMember(T.t, T.m);
      const box = (await import('./js/addphoto.js')).addPhotoButtons(T.t, T.qs[0], {});
      document.querySelector('.page').append(box);
      const c = document.createElement('canvas'); c.width = c.height = 40; c.getContext('2d').fillRect(0, 0, 20, 20);
      const good = await new Promise((r) => c.toBlob(r, 'image/png'));
      const bad = () => new File([new Uint8Array(300)], 'b.heic', { type: 'image/heic' });
      const n0 = S.submissionsOf ? S.submissionsOf(T.qs[0]).length : -1;
      const dt = new DataTransfer(); dt.items.add(new File([good], 'a.png', { type: 'image/png' })); dt.items.add(bad()); dt.items.add(bad());
      const inp = box.querySelectorAll('input[type=file]')[1] || document.querySelectorAll('.page input[type=file]')[1];
      inp.files = dt.files; inp.dispatchEvent(new Event('change'));
      const el = document.getElementById('toast');
      for (let i = 0; i < 80 && !/沒加進來/.test(el.textContent); i++) await new Promise((r) => setTimeout(r, 100));
      return { t: el.textContent, n0 };
    }, T);
    yes(/已加入 1 張/.test(many.t) && /2 張沒加進來：這支手機讀不了/.test(many.t), 'FX14 選三張壞兩張：一則講完加了幾張、幾張沒加進來、為什麼', many);

    // FX2：有舊文案，按「重新產生」時供應商掛掉
    await page.evaluate(async (T) => { const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
      await s.put({ id: uuid(), type: 'aiText', tripId: T.t, groupId: T.g, key: 'tripText', sig: 'X', payload: { subtitle: '舊的那一句' } }); }, T);
    net.ai = () => ({ status: 503, headers: cors, contentType: 'application/json', body: J({ error: { message: 'overloaded' } }) });
    const redo = () => page.evaluate(async (t) => { const c = await import('./js/aicontent.js');
      await c.clearTripText(t); const mid = c.aiPayload(t, 'tripText'); await c.warmTripContent(t);
      return { mid: mid && mid.subtitle, after: (c.aiPayload(t, 'tripText') || {}).subtitle, caps: Object.keys(c.aiPayload(t, 'photoCaptions') || {}).length, pending: c.redoPending(t), why: c.redoFailWhy(t) }; }, T.t);
    const x1 = await redo();
    yes(x1.mid === '舊的那一句' && x1.after === '舊的那一句' && x1.caps === 3 && x1.pending && !!x1.why, 'FX2 重新產生時 AI 那邊掛掉：舊文案還在，也講得出沒產成', x1);
    await ctx.close();
  }

  // ---------- FX7 畫面、FX10 版面 ----------
  {
    const { ctx, page } = await open(320);
    const iso = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' });
    const dl = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_sum: [], precipitation_probability_max: [], snowfall_sum: [], wind_speed_10m_max: [] };
    for (let i = 0; i < 16; i++) { dl.time.push(iso(i)); dl.weather_code.push(65); dl.temperature_2m_max.push(8); dl.temperature_2m_min.push(i === 15 ? null : 2); dl.precipitation_sum.push(30); dl.precipitation_probability_max.push(95); dl.snowfall_sum.push(0); dl.wind_speed_10m_max.push(10); }
    net.wx = { status: 200, contentType: 'application/json', headers: cors, body: J({ elevation: 10, timezone: 'Asia/Taipei', daily: dl, current: { temperature_2m: 5, weather_code: 65 } }) };
    const look = async (o) => {
      const T = await mkTrip(page, o);
      await page.evaluate((h) => { location.hash = h; }, `#/trip/${T.t}/weather`);
      await page.waitForFunction(() => /Open-Meteo/.test(document.querySelector('.page')?.textContent || ''), { timeout: 15000 }).catch(() => {});
      const wx = await page.evaluate(() => ({ off: !!document.querySelector('.wx-off'), advice: !!document.querySelector('.wx-advice'), d1: /第 ?1 ?天|D1/.test(document.querySelector('.page').textContent), src: /Open-Meteo/.test(document.querySelector('.page').textContent) }));
      await page.evaluate((h) => { location.hash = h; }, `#/trip/${T.t}/home`);
      await page.waitForSelector('.wx-strip', { timeout: 6000 }).catch(() => {});
      const strip = await page.evaluate(() => document.querySelector('.wx-strip')?.textContent || '');
      return { T, wx, strip };
    };
    const now = await look({ start: iso(0), end: iso(2) }), early = await look({ start: iso(60), end: iso(62) }), past = await look({ start: iso(-9), end: iso(-7) });
    yes(now.wx.src && !now.wx.off && now.wx.advice && now.wx.d1 && /D1/.test(now.strip), 'FX7b 旅程中：照樣標第幾天、有出門提醒（對照）', now);
    yes(early.wx.src && early.wx.off && !early.wx.advice && !early.wx.d1 && /出發日還早/.test(early.strip) && !/D1/.test(early.strip), 'FX7c 出發日還早：說明清楚、不標第幾天、不叫人帶東西', early);
    yes(past.wx.src && past.wx.off && !past.wx.advice && past.strip === '', 'FX7d 旅程結束了：主頁不放天氣條、天氣頁不提醒', past);
    const nd = await page.evaluate(async () => (await (await import('./js/weather.js')).forecast(25.04, 121.5)).days.length);
    yes(nd === 15, `FX7e 預報缺溫度的那一天不列，不會變成 0 度（16 天剩 ${nd} 天）`, nd);

    const go = async (h, sel) => { await page.evaluate((x) => { location.hash = x; }, h); return page.waitForSelector(sel, { timeout: 12000 }).then(() => true, () => false); };
    await go(`#/trip/${now.T.t}/plan`, '.plan-main');
    await page.evaluate(() => document.querySelector('.plan-main').click());
    await page.waitForSelector('.stop-acts', { timeout: 6000 }).catch(() => {});
    const four = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => { const t = e.querySelector('.th-q-t'), r = document.createRange(); r.selectNodeContents(t); return [t.textContent, e.scrollWidth - e.clientWidth, new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size]; }), sel);
    const pm = await four('.stop-acts .th-q');
    yes(pm.length === 4 && pm.every(([, d, n]) => d <= 0 && n === 1), `FX10 320 寬，點一站的面板那四顆：字沒被切、都在一行（${pm.map((x) => x[0]).join('、')}）`, pm);
    await page.evaluate(() => document.querySelector('.stop-sheet .fs-sheet-x')?.click());
    await go(`#/trip/${now.T.t}/itinerary`, '.itin-quick .th-q');
    const iq = await four('.itin-quick .th-q');
    yes(iq.length === 4 && iq.every(([, d, n]) => d <= 0 && n === 1), `FX10e 320 寬，行程分頁上面那四顆也一樣（${iq.map((x) => x[0]).join('、')}）`, iq);
    await go(`#/trip/${now.T.t}/badges`, '.badge-stat span');
    const bs = await page.evaluate(() => [...document.querySelectorAll('.badge-stat span')].map((e) => { const r = document.createRange(); r.selectNodeContents(e); return [e.textContent, new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size]; }));
    const op = await page.evaluate(() => { const c = document.querySelector('.badge-card:not(.got)'); return c ? getComputedStyle(c).opacity : 'none'; });
    yes(bs.length === 4 && bs.every(([, n]) => n === 1), 'FX10b 320 寬，徽章頁四個統計的字都在一行', bs);
    yes(op === '1', 'FX10c 還沒拿到的徽章：條件的字不調淡（看得清楚怎麼拿）', op);
    await go(`#/trip/${now.T.t}/buy`, '.page input');
    const ph = await page.evaluate(() => { const i = document.querySelector('.page input'); const t = document.createElement('i'); t.style.color = 'var(--muted)'; i.parentElement.append(t); const r = [getComputedStyle(i, '::placeholder').color, getComputedStyle(t).color]; t.remove(); return r; });
    yes(ph[0] === ph[1], 'FX10d 輸入框提示字跟著主題的次要文字色（不是瀏覽器固定的灰）', ph);
    // FX13：量每一行的寬度；要真的折成兩行以上才算數
    const lines = (sel, has) => page.evaluate((sel, has) => {
      const e = [...document.querySelectorAll(sel)].find((x) => x.textContent.includes(has)); if (!e) return null;
      const t = [...e.childNodes].find((n) => n.nodeType === 3); const rows = new Map();
      for (let i = 0; i < t.length; i++) { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); const b = r.getBoundingClientRect(); const k = Math.round(b.top); rows.set(k, (rows.get(k) || 0) + b.width); }
      return [...rows.values()].map(Math.round);
    }, sel, has);
    await page.evaluate(() => { document.documentElement.style.fontSize = ''; });
    await go(`#/trip/${now.T.t}/expenses`, '.empty p.muted');
    const l1 = await lines('.empty p', '自動算誰還誰');
    await go('#/', '.btn');
    await page.evaluate(() => { const b = document.createElement('button'); b.className = 'btn btn-block'; b.id = 'fx13'; b.style.width = '170px'; b.textContent = '用邀請連結加入旅伴的旅程'; document.querySelector('.page').append(b); });
    const l2 = [];                                             // 好幾種寬度都量：只量一種，字剛好平均時分不出來
    for (let w = 120; w <= 240; w += 10) { await page.evaluate((w) => { document.getElementById('fx13').style.width = w + 'px'; }, w); const l = await lines('#fx13', '邀請連結'); if (l && l.length >= 2) l2.push(l); }
    const even = (l) => !!l && l.length >= 2 && l[l.length - 1] >= l[0] * 0.5;
    yes(even(l1), 'FX13 320 寬，空狀態的說明折行後最後一行不會只剩一個字', l1);
    yes(l2.length >= 4 && l2.every(even), 'FX13b 按鈕上的字折行也一樣', l2);
    await ctx.close();
  }

  // ---------- FX8 取消錄影、FX9 播放器 ----------
  {
    const { ctx, page } = await open();
    await page.evaluateOnNewDocument(() => {
      // 數開了幾個、關了幾個錄影機與播放中的聲音環境
      window.__rec = []; const R = window.MediaRecorder;
      if (R) window.MediaRecorder = class extends R { constructor(...a) { super(...a); window.__rec.push(this); } };
    });
    const T = await mkTrip(page, { photos: 3 });
    await page.reload({ waitUntil: 'networkidle0' });
    await page.evaluate((h) => { location.hash = h; }, `#/trip/${T.t}/album`);
    const clickBtn = (re) => page.evaluate((re) => { const b = [...document.querySelectorAll('button')].find((x) => new RegExp(re).test(x.textContent) && x.offsetParent); if (b) b.click(); return !!b; }, re);
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => /播放預覽/.test(x.textContent)), { timeout: 15000 });
    const st = await page.evaluate(() => [...document.querySelectorAll('button')].map((x) => x.textContent.trim()).filter((x) => /影片|錄|存|分享|播放/.test(x)));
    const begin = async () => { const hit = await clickBtn('存成影片|存影片|存到手機|錄成影片|下載影片'); await page.waitForSelector('.record-overlay', { timeout: 8000 }).catch(() => {}); return hit; };
    const hit = await begin();
    await page.waitForFunction(() => window.__rec.length && window.__rec[0].state === 'recording', { timeout: 20000 }).catch(() => {});
    const was = await page.evaluate(() => ({ n: window.__rec.length, s: window.__rec[0]?.state, btn: !!document.querySelector('.record-overlay .rec-cancel') }));
    await page.evaluate(() => document.querySelector('.rec-cancel')?.click());
    await sleep(900);
    const c1 = await page.evaluate(() => ({ s: window.__rec[0]?.state, ov: !!document.querySelector('.record-overlay'), toast: document.body.textContent.includes('已取消錄影') }));
    yes(hit && was.s === 'recording' && was.btn && c1.s === 'inactive' && !c1.ov && c1.toast, 'FX8 錄影中按取消：真的停下來、遮罩收掉', { hit, was, c1, st });
    await begin();
    await page.waitForFunction(() => window.__rec.length > 1 && window.__rec[1].state === 'recording', { timeout: 20000 }).catch(() => {});
    const was2 = await page.evaluate(() => window.__rec[1]?.state);
    await page.evaluate((h) => { location.hash = h; }, `#/trip/${T.t}/home`);
    await sleep(1200);
    const c2 = await page.evaluate(() => ({ s: window.__rec[1]?.state, ov: !!document.querySelector('.record-overlay') }));
    yes(was2 === 'recording' && c2.s === 'inactive' && !c2.ov, 'FX8b 錄影中離開這一頁：也停下來，遮罩不留在別頁', { was2, c2 });
    await ctx.close();
  }
  {
    const { ctx, page } = await open();
    await page.evaluateOnNewDocument(() => {
      // 數做了幾個播放器：每做一個就會把頁面上那張預覽畫布的寬度設一次
      window.__made = 0; const d = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
      Object.defineProperty(HTMLCanvasElement.prototype, 'width', { ...d, set(v) { if (this.isConnected && this.closest('.page')) window.__made++; d.set.call(this, v); } });
    });
    const T = await mkTrip(page, { photos: 3 });
    await page.reload({ waitUntil: 'networkidle0' });
    // 讀照片慢一點：讓「還沒做好就按下去」真的發生
    await page.evaluate(async () => { const I = window.createImageBitmap; window.createImageBitmap = async (...a) => { await new Promise((r) => setTimeout(r, 400)); return I(...a); };
      const D = HTMLImageElement.prototype.decode; HTMLImageElement.prototype.decode = async function () { await new Promise((r) => setTimeout(r, 400)); return D.call(this); }; });
    await page.evaluate((h) => { location.hash = h; }, `#/trip/${T.t}/album`);
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => /播放預覽/.test(x.textContent)), { timeout: 15000 });
    await page.evaluate(() => { [...document.querySelectorAll('button')].find((x) => /播放預覽/.test(x.textContent)).click(); });
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some((x) => /暫停/.test(x.textContent)), { timeout: 20000 }).catch(() => {});
    await sleep(600);
    const r1 = await page.evaluate(() => window.__made);
    await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /暫停/.test(x.textContent)); if (b) b.click(); });
    await sleep(900);
    const t1 = await page.evaluate(() => [...document.querySelectorAll('button')].some((x) => /播放預覽|繼續|▶/.test(x.textContent)));
    yes(r1 === 1 && t1, 'FX9 還沒做好就按播放：只做一個播放器（配樂不會疊在一起），按暫停就停', { r1, t1 });
    await ctx.close();
  }
} catch (e) { fail++; console.log('✗ 測試中斷 ' + (e && e.stack || e)); } finally {
  await browser.close(); web.kill();
}
console.log(`\n${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exit(fail ? 1 : 0);
