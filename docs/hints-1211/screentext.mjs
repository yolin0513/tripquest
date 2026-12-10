// 2026-12-11 提示字精簡用（給人看的；不是測試、沒有斷言）：每一頁「畫面上看得到的說明類文字」抽出來，寫成 <out>/screentext.tsv。
//   node docs/hints-1211/screentext.mjs <before|after> [port]
// 「說明類」＝看得到的文字節點，但不算：按鈕、連結、表單欄位、標題（h1～h4）、分頁列、景點名／行程名這類資料。
// 用法跟 docs/design-1211/shoot.mjs 一樣：iPhone 390×844、合成資料、對外請求一律擋、繞過 Service Worker。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const OUT = path.join(ROOT, 'docs', 'hints-1211', process.argv[2] || 'before');
const PORT = Number(process.argv[3] || 5813);
if (PORT < 5800 || PORT > 5899) throw new Error('port 要在 5800～5899');
const ORIGIN = `http://localhost:${PORT}`;
fs.mkdirSync(OUT, { recursive: true });

const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
let browser;
const rows = [];
try {
  await sleep(1500);
  browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setBypassServiceWorker(true);
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  page.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith(ORIGIN) || /^(data|blob):/.test(u)) return req.continue().catch(() => {});
    return req.respond({ status: 503, contentType: 'text/plain', body: '' }).catch(() => {});
  });
  const go = async (hash, wait = 1500) => {
    await page.evaluate((h) => { location.hash = h; }, hash);
    await sleep(wait);
  };
  const dump = async (screen) => {
    const items = await page.evaluate(() => {
      const SKIP = 'button, a, input, select, textarea, label.chip, h1, h2, h3, h4, .tabbar, nav, .poster-canvas, script, style, svg';
      const out = [];
      const seen = new Set();
      const root = document.querySelector('#app') || document.body;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let n;
      while ((n = walker.nextNode())) {
        const t = n.textContent.replace(/\s+/g, ' ').trim();
        if (!t || !/[一-鿿]/.test(t)) continue;
        const el = n.parentElement;
        if (!el || el.closest(SKIP)) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || el.getClientRects().length === 0) continue;
        if (el.closest('[hidden], details:not([open]) > :not(summary)')) continue;
        // 以最近的區塊元素為單位合併
        const blk = el.closest('p, div, li, span.form-hint, small, summary, figcaption, td, dd') || el;
        if (seen.has(blk)) continue;
        seen.add(blk);
        const bt = (blk.innerText || '').replace(/\s+/g, ' ').trim();
        if (!bt || bt.length < 4) continue;
        out.push({ cls: (blk.className && typeof blk.className === 'string' ? blk.className : blk.tagName.toLowerCase()).slice(0, 40), text: bt.slice(0, 300) });
      }
      // 只留最小單位：外層包住內層的，留內層
      return out.filter((a, i) => !out.some((b, j) => j !== i && b.text.length < a.text.length && a.text.includes(b.text) && a.text.length > b.text.length * 1.5));
    });
    for (const it of items) rows.push({ screen, ...it });
    console.log(`  ${screen}：${items.length} 段、${items.reduce((a, x) => a + x.text.length, 0)} 字`);
  };

  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await sleep(1200);
  await dump('我的旅程（空）');
  await go('#/new');
  await dump('建行程');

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
    if (shilin) { shilin.startMin = 600; shilin.stayMin = 90; }
    for (const x of spots) await s.put(x);
    for (const x of quests) await s.put(x);
    return { t, e, spot: (shilin || spots[0]).id, quest: quests[0] && quests[0].id };
  });

  const screens = [
    ['設定精靈：航班', `#/trip/${S.t}/flights?setup=1`],
    ['設定精靈：住宿', `#/trip/${S.t}/stays?setup=1`],
    ['找景點', `#/trip/${S.t}/findspot?setup=1`],
    ['旅程主頁', `#/trip/${S.t}/home`],
    ['任務', `#/trip/${S.t}`],
    ['行程分頁', `#/trip/${S.t}/itinerary`],
    ['景點', `#/trip/${S.t}/spot/${S.spot}`],
    ['任務詳情', `#/quest/${S.quest}`],
    ['排行程', `#/trip/${S.t}/plan`],
    ['航班', `#/trip/${S.t}/flights`],
    ['住宿', `#/trip/${S.t}/stays`],
    ['旅程設定', `#/trip/${S.t}/settings`],
    ['旅伴', `#/trip/${S.t}/people`],
    ['相簿', `#/trip/${S.t}/album`],
    ['記帳', `#/trip/${S.t}/expenses`],
    ['緊急求助', `#/trip/${S.t}/sos`],
    ['附近', `#/trip/${S.t}/nearby`],
    ['買什麼', `#/trip/${S.t}/buy`],
    ['天氣', `#/trip/${S.t}/weather`],
    ['徽章', `#/trip/${S.t}/badges`],
    ['回顧', `#/trip/${S.t}/recap`],
    ['行程海報', `#/trip/${S.t}/itinposter`],
    ['任務海報', `#/trip/${S.t}/poster`],
    ['空旅程主頁', `#/trip/${S.e}/home`],
    ['空行程分頁', `#/trip/${S.e}/itinerary`],
    ['全域設定', `#/settings`],
    ['我的旅程', `#/`],
  ];
  for (const [name, hash] of screens) { await go(hash); await dump(name); }
  // 有收合的區塊打開再抽一次（設定頁的 details、ⓘ）
  for (const [name, hash] of [['旅程設定（全展開）', `#/trip/${S.t}/settings`], ['全域設定（全展開）', '#/settings'], ['找景點（全展開）', `#/trip/${S.t}/findspot`], ['排行程（全展開）', `#/trip/${S.t}/plan`]]) {
    await go(hash);
    await page.evaluate(() => { document.querySelectorAll('details').forEach((d) => { d.open = true; }); document.querySelectorAll('.hint-i').forEach((b) => b.click()); });
    await sleep(500);
    await dump(name);
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  web.kill();
}
const head = 'screen\tclass\tlen\ttext\n';
fs.writeFileSync(path.join(OUT, 'screentext.tsv'), head + rows.map((r) => [r.screen, r.cls, r.text.length, r.text.replace(/\t/g, ' ')].join('\t')).join('\n') + '\n');
const chars = rows.reduce((a, r) => a + r.text.length, 0);
console.log(`共 ${rows.length} 段、${chars} 字 → ${path.relative(ROOT, OUT)}/screentext.tsv`);
if (!rows.length) { console.log('✗ 一段都沒抽到'); process.exit(1); }
