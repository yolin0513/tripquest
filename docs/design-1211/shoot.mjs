// design-1211 的截圖腳本（給人看的；不是測試、沒有斷言）
//   node docs/design-1211/shoot.mjs <before|after|任一資料夾名> [port] [要伺服的程式資料夾]
// iPhone 390×844、deviceScaleFactor 2。資料全是合成的（名字、行程都造的），在頁面裡用 js/store.js 塞。
// 對外請求一律擋掉（回 503）；本機 python -m http.server 起在 5800～5899（預設 5811），跑完關掉。
// 每次都是新的瀏覽器設定檔，而且繞過 Service Worker，才不會拿到舊的 CSS。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const HERE = fileURLToPath(new URL('../..', import.meta.url));
// 第 3 個參數（選填）：要伺服的另一份程式（例如 git archive 出來的舊版），截圖仍存在這個 worktree
const ROOT = process.argv[4] ? path.resolve(process.argv[4]) : HERE;
const OUT = path.join(HERE, 'docs', 'design-1211', process.argv[2] || 'before');
const PORT = Number(process.argv[3] || 5811);
if (PORT < 5800 || PORT > 5899) throw new Error('port 要在 5800～5899');
const ORIGIN = `http://localhost:${PORT}`;
fs.mkdirSync(OUT, { recursive: true });

const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
const blocked = [];
let browser;
try {
  await sleep(1500);
  browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setBypassServiceWorker(true);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith(ORIGIN) || /^(data|blob):/.test(u)) return req.continue().catch(() => {});
    blocked.push(u.slice(0, 80));
    return req.respond({ status: 503, contentType: 'text/plain', body: '' }).catch(() => {});
  });

  const go = async (hash, wait = 1200) => {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await sleep(wait);
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(200);
  };
  const shot = async (name, { full = false } = {}) => {
    await page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: full });
    console.log('  存了', name);
  };

  // 空狀態：還沒有任何旅程的「我的旅程」
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await sleep(1200);
  await shot('09-empty-mytrips');

  // 建行程
  await go('#/new');
  await shot('01-create');
  await shot('01-create-full', { full: true });

  // 合成資料
  const S = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const { generateForTrip } = await import('./js/quests/generate.js');
    const day = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString('en-CA');
    const g = uuid(), t = uuid(), e = uuid();
    await s.put({ id: g, type: 'group', name: 'g' });
    let ct = 1;
    for (const nm of ['小美', '阿明', '小華']) await s.put({ id: uuid(), type: 'member', groupId: g, displayName: nm, createdAt: ct++ });
    await s.put({ id: t, type: 'trip', groupId: g, title: '合成的台北三日', region: '台北', allowWiki: false, startDate: day(0), endDate: day(2) });
    await s.put({ id: e, type: 'trip', groupId: g, title: '合成的空行程', region: '台北', allowWiki: false, startDate: day(10), endDate: day(11) });
    const items = [[1, '士林夜市'], [1, '巷口麵店'], [1, '饒河街觀光夜市'], [2, '九份老街'], [3, '寧夏夜市']].map(([d, name]) => ({ name, day: d, region: '台北' }));
    const { spots, quests } = await generateForTrip({ tripId: t, region: '台北', items });
    const shilin = spots.find((x) => x.day === 1 && x.placeId === 'taipei-shilin-nm');
    const alley = spots.find((x) => x.name === '巷口麵店');
    if (shilin) { shilin.startMin = 600; shilin.stayMin = 90; }
    if (alley && shilin) { alley.legFrom = shilin.id; alley.legMode = 'car'; }
    for (const x of spots) await s.put(x);
    for (const x of quests) await s.put(x);
    return { t, e, spot: (shilin || spots[0]).id };
  });

  await go(`#/trip/${S.t}/flights?setup=1`);
  await shot('02-setup-flights');
  await go(`#/trip/${S.t}/stays?setup=1`);
  await shot('03-setup-stays');
  await go(`#/trip/${S.t}/findspot?setup=1`, 1800);
  await shot('04-setup-findspot');
  await go(`#/trip/${S.t}/home`, 1800);
  await shot('05-home');
  await shot('05-home-full', { full: true });
  await go(`#/trip/${S.t}`, 1500);
  await shot('06-quests');
  await go(`#/trip/${S.t}/itinerary`, 1800);
  await page.evaluate(() => { const b = [...document.querySelectorAll('.itin-seg button')].find((x) => x.textContent.includes('行程')); if (b) b.click(); });
  await sleep(1200);
  await shot('07-itinerary');
  await shot('07-itinerary-full', { full: true });
  await go(`#/trip/${S.t}/spot/${S.spot}`, 1500);
  await shot('08-spot');
  await go(`#/trip/${S.t}/settings`, 1500);
  await shot('10-trip-settings');
  await shot('10-trip-settings-full', { full: true });
  await go(`#/trip/${S.t}/itinposter`, 1000);
  await page.waitForFunction(() => { const c = document.querySelector('.poster-canvas'); return !!c && c.width > 0; }, { timeout: 20000 }).catch(() => console.log('  海報沒畫出來'));
  await sleep(1500);
  await shot('11-itinposter');
  await shot('11-itinposter-full', { full: true });
  // 海報本體另存一張原尺寸（canvas 內容）
  const url = await page.evaluate(() => { const c = document.querySelector('.poster-canvas'); return c && c.width ? c.toDataURL('image/png') : ''; });
  if (url) { fs.writeFileSync(path.join(OUT, '11-itinposter-canvas.png'), Buffer.from(url.split(',')[1], 'base64')); console.log('  存了 11-itinposter-canvas'); }
  // 另外兩種：分天色帶（全部一張）、路線圖每天一張的第 1 張
  const pickSeg = (txt) => page.evaluate((t) => { const b = [...document.querySelectorAll('.ip-seg button')].find((x) => x.textContent.includes(t)); if (b) b.click(); return !!b; }, txt);
  const saveCanvas = async (name) => {
    await sleep(2500);
    const u = await page.evaluate(() => { const c = document.querySelector('.poster-canvas'); return c && c.width ? c.toDataURL('image/png') : ''; });
    if (u) { fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(u.split(',')[1], 'base64')); console.log('  存了', name); }
  };
  if (await pickSeg('分天色帶')) await saveCanvas('11b-itinposter-band-canvas');
  if (await pickSeg('路線圖') && await pickSeg('每天一張')) { await saveCanvas('11c-itinposter-perday-canvas'); await page.evaluate(() => window.scrollTo(0, 0)); await shot('11c-itinposter-perday'); }
  await pickSeg('全部一張');
  // 空狀態：沒有景點的旅程主頁、行程分頁
  await go(`#/trip/${S.e}/home`, 1500);
  await shot('12-empty-home');
  await go(`#/trip/${S.e}/itinerary`, 1500);
  await shot('13-empty-itinerary');
  await go(`#/`, 1200);
  await shot('14-mytrips');
  console.log('擋掉的對外請求', blocked.length, '筆');
} finally {
  if (browser) await browser.close().catch(() => {});
  web.kill();
}
