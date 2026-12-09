// 2026-12-09 Yolin 實機回報的 #3 #4 #5 #6：從使用者真的會按的地方進去（npm run pickertest）
//
//   #4 建行程頁：北海道只有札幌（景點庫只收了札幌——照實講，不編景點）；下方輸入框打「定山溪」搜不到
//      → 打字只搜景點庫、0 個對外請求；按「用免費地圖找」才問 Nominatim（合成的），挑到的加進行程時座標就寫好、不出題。
//   #5 已選的框：選多了收成一行；展開時沒有一列標籤被切掉半截（框內的線不見就是這樣來的）。
//   #6 剛建好行程：補圖寫回景點不整頁重畫——選的天、展開的那一站、捲動位置都不變；改了真的內容（名稱）照樣重畫（對照）。
//   #3 調整行程 →「📖 從景點清單挑」：同一套階層選法，加進現有行程的某一天，既有的景點與任務一筆不動。
//
// 對外請求：Nominatim 換成本機合成伺服器（__TQ_GEO_ENDPOINT）；Wikimedia、圖磚、其他一律擋（補圖改成直接呼叫
// store.patch 寫 enrich.js 會寫的那幾個欄位——要驗的是「寫回之後畫面怎麼反應」，不是補圖本身）。
// 會開瀏覽器＝重負載。輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（P01…）給突變的 expect 當錨點。

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5681, GEO = 5682;
const ORIGIN = `http://localhost:${WEB}`;
let pass = 0, fail = 0;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};
const J = (x) => JSON.stringify(x);

// ---------- 合成 Nominatim ----------
const geoHits = [];
const geoSrv = createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
  geoHits.push(q);
  const body = q.includes('定山溪')
    ? [{ lat: '42.9681', lon: '141.1677', display_name: '定山渓, 南区, 札幌市, 北海道, 日本', category: 'boundary', type: 'administrative',
      address: { country: '日本', state: '北海道', city: '札幌市' } }]
    : [];
  res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(body));
}).listen(GEO);

const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1500);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844 });
page.on('pageerror', (e) => { fail++; console.log('✗ [pageerror] ' + e.message); });
await page.evaluateOnNewDocument((g, t) => { window.__TQ_GEO_ENDPOINT = g; window.__TQ_TILE_URL = t; },
  `http://localhost:${GEO}/search`, `${ORIGIN}/__no_tiles__/{z}/{x}/{y}.png`);
await page.setRequestInterception(true);
const blocked = [];
page.on('request', (req) => {
  const u = req.url();
  if (u.startsWith(ORIGIN) || u.startsWith(`http://localhost:${GEO}/`)) return req.continue();
  blocked.push(u.slice(0, 60));
  return req.abort();
});

const clickText = (sel, txt) => page.evaluate((s, t) => {
  const b = [...document.querySelectorAll(s)].find((x) => x.textContent.includes(t));
  if (b) b.click();
  return !!b;
}, sel, txt);
// 已選的框：量標籤有沒有被切到（每個標籤要嘛整個在可見範圍裡、要嘛整個在外面——只露一截就是「線不見」）
const barState = () => page.evaluate(() => {
  const bar = document.querySelector('.picked-bar');
  if (!bar || bar.hidden) return { shown: false };
  const br = bar.getBoundingClientRect();
  const chips = bar.querySelector('.pb-chips');
  const out = { shown: true, h: Math.round(br.height), vh: innerHeight, open: !!chips, count: bar.querySelector('.pb-count')?.textContent || '' };
  if (chips) {
    const cr = chips.getBoundingClientRect();
    const kids = [...chips.children].map((k) => k.getBoundingClientRect());
    out.n = kids.length;
    out.partial = kids.filter((k) => k.bottom > cr.top + 1 && k.top < cr.bottom - 1 && (k.top < cr.top - 0.5 || k.bottom > cr.bottom + 0.5)).length;
    out.visible = kids.filter((k) => k.top >= cr.top - 0.5 && k.bottom <= cr.bottom + 0.5).length;
  }
  return out;
});

try {
  // ================= #4 #5 建行程頁 =================
  await page.goto(ORIGIN + '/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');
  await page.goto(ORIGIN + '/#/new', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.pick-big');
  await page.type('.form-field input', '合成北海道行程');
  await page.click('.date-range-btn');
  await page.waitForSelector('.cal-cell:not(.cal-blank)');
  await page.evaluate(() => { const c = [...document.querySelectorAll('.cal-cell:not(.cal-blank)')]; c[c.length - 6].click(); });
  await page.evaluate(() => { const c = [...document.querySelectorAll('.cal-cell:not(.cal-blank)')]; c[c.length - 4].click(); });
  await clickText('.cal-card button', '完成');
  await sleep(200);
  await clickText('.pick-big', '日本'); await sleep(150);
  await clickText('.pick-big', '北海道'); await sleep(150);
  const hk = await page.evaluate(() => ({
    cities: [...document.querySelectorAll('.picker .pick-big')].map((b) => b.textContent.trim()),
    few: document.querySelector('.picker .pk-few')?.textContent || '',
  }));
  yes(hk.cities.length === 1 && hk.cities[0].includes('札幌') && hk.few.includes('只收了札幌') && hk.few.includes('免費地圖'),
    'P01 北海道底下只有札幌（景點庫只收了它）：畫面照實講、指向免費地圖搜尋，不編景點', J(hk));
  await clickText('.pick-big', '札幌');
  await page.waitForSelector('.picker .place-card');

  // P02 打字只搜景點庫：0 個 Nominatim 請求；出現「用免費地圖找」
  const g0 = geoHits.length;
  await page.type('.form input[type=search]', '定山溪', { delay: 40 });
  // 等搜尋畫完（打字後 220ms 才搜）；機器忙時固定等 700ms 不夠——突變整批跑時一次只看到打字一半的結果
  await page.waitForFunction(() => document.querySelector('.form input[type=search]')?.value === '定山溪' && (document.querySelector('.pk-osm-btn') || document.body.textContent.includes('景點庫裡沒有「定山溪」')), { timeout: 5000 }).catch(() => {});
  await sleep(300);
  const s1 = await page.evaluate(() => ({
    btn: [...document.querySelectorAll('.pk-osm-btn')].map((b) => b.textContent),
    none: document.body.textContent.includes('景點庫裡沒有「定山溪」'),
  }));
  yes(geoHits.length === g0 && s1.none && s1.btn.length === 1 && s1.btn[0].includes('定山溪'),
    'P02 打「定山溪」：景點庫沒有、打字過程 0 個免費地圖請求、出現「用免費地圖找「定山溪」」', J({ s1, geo: geoHits.length - g0 }));
  // 鈕不在時不丟例外：讓斷言去紅（突變「打字就查」時鈕本來就不見，例外會讓後面整段沒跑）
  if (await page.$('.pk-osm-btn')) await page.click('.pk-osm-btn');
  await page.waitForSelector('.pk-osm-card', { timeout: 10000 }).catch(() => {});
  const s2 = await page.evaluate(() => [...document.querySelectorAll('.pk-osm-card .pc-name')].map((x) => x.textContent));
  yes(geoHits.length === g0 + 1 && geoHits[geoHits.length - 1].includes('北海道') && s2.includes('定山渓'),
    'P02 按了才問一次免費地圖、查詢帶地區（北海道）、列出候選', J({ q: geoHits.slice(g0), s2 }));
  await page.click('.pk-osm-card');
  await sleep(200);
  const b1 = await barState();
  yes(b1.shown && b1.open && b1.count.includes('1'), 'P03 選 1 個：已選的框展開著（選得少不收）', J(b1));

  // P03 選全部 6 個景點庫景點（共 7 個）：預設收成一行、不擋畫面
  await page.evaluate(() => { document.querySelector('.form input[type=search]').value = ''; document.querySelector('.form input[type=search]').dispatchEvent(new Event('input')); });
  await sleep(400);
  await page.evaluate(() => { for (const c of document.querySelectorAll('.picker .place-card')) c.click(); });
  await sleep(300);
  const b7 = await barState();
  yes(b7.shown && !b7.open && b7.h <= 64 && b7.count.includes('7'),
    'P03 選 7 個：已選的框收成一行（高度 ≤ 64px）', J(b7));
  await page.click('.pb-toggle');
  await sleep(300);
  const b7o = await barState();
  yes(b7o.open && b7o.n === 7 && b7o.partial === 0 && b7o.visible >= 2 && b7o.h <= b7o.vh * 0.3 + 4,
    'P03 展開：沒有一個標籤被切掉半截、框高不超過畫面三成', J(b7o));
  await page.setViewport({ width: 360, height: 640 });
  await page.click('.pb-toggle'); await sleep(150); await page.click('.pb-toggle');
  await sleep(300);
  const b7s = await barState();
  yes(b7s.open && b7s.partial === 0 && b7s.h <= b7s.vh * 0.3 + 4, 'P03 小螢幕 360×640 展開：一樣不切半截、不超過三成', J(b7s));
  await page.setViewport({ width: 390, height: 844 });

  // ================= #6 建好之後 =================
  await clickText('button', '產生拍照任務');
  await page.waitForSelector('.qcollapse', { timeout: 15000 });
  await sleep(800);
  const tid = await page.evaluate(() => location.hash.split('/')[2]);
  const made = await page.evaluate(async (t) => {
    const s = await import('./js/store.js');
    const sp = s.spotsOf(t);
    const osm = sp.find((x) => x.name === '定山渓');
    return { n: sp.length, days: [...new Set(sp.map((x) => x.day))].sort(), osm: osm ? { lat: osm.lat, lng: osm.lng, src: osm.source, q: s.questsOf(osm.id).length } : null };
  }, tid);
  yes(made.n === 7 && made.osm && made.osm.lat === 42.9681 && made.osm.src === 'auto' && made.osm.q === 0,
    'P04 免費地圖挑的「定山渓」建進行程：座標當下就寫好、不出題（不在景點庫）', J(made));

  // 使用者：選第 2 天、展開第 2 天一個沒展開的站、捲一點
  // 用手機的矮畫面（360×640），頁面才捲得動——不然「捲動位置不變」量到的是 0 對 0，什麼都沒證明
  await page.setViewport({ width: 360, height: 640 });
  await page.evaluate(() => { [...document.querySelectorAll('.ds-day')].find((b) => /第\s*2\s*天/.test(b.textContent))?.click(); });
  await sleep(500);
  const target = await page.evaluate(() => {
    const sec = [...document.querySelectorAll('.daycollapse.open .qcollapse:not(.open)')][0];
    if (!sec) return null;
    sec.querySelector('.qc-toggle').click();
    return sec.dataset.spot;
  });
  await page.evaluate(() => window.scrollTo(0, 260));
  await sleep(400);
  const before = await page.evaluate(() => {
    window.__mounts = 0;
    new MutationObserver((ms) => { for (const m of ms) if (m.addedNodes.length) window.__mounts++; })
      .observe(document.getElementById('view'), { childList: true });
    return { y: Math.round(scrollY), day: document.querySelector('.ds-day.on, .ds-day[aria-selected=true], .ds-day.sel')?.textContent || '' };
  });
  // 補圖寫回：enrich.js 的 store.patch 會寫的欄位（景點：heroHash…；任務：refHash…）
  await page.evaluate(async (t) => {
    const s = await import('./js/store.js');
    for (const sp of s.spotsOf(t)) {
      await s.patch(sp.id, { heroHash: 'synthhash' + sp.id.slice(0, 6), heroAttr: { author: '合成' }, heroUrl: '', heroSource: 'commons:geo', heroPool: [], _noHero: false, _enrichV: 3 });
      await new Promise((r) => setTimeout(r, 60));
    }
    for (const q of s.questsOfTrip(t).slice(0, 3)) await s.patch(q.id, { refHash: 'synthref', refAttr: {}, refUrl: '', refGeneric: true, _enrichV: 3 });
  }, tid);
  await sleep(1200);
  const after = await page.evaluate((sid) => ({
    mounts: window.__mounts, y: Math.round(scrollY),
    day: document.querySelector('.ds-day.on, .ds-day[aria-selected=true], .ds-day.sel')?.textContent || '',
    open: !!document.querySelector(`.qcollapse.open[data-spot="${sid}"]`),
  }), target);
  yes(target && before.day.includes('2') && before.y > 100 && after.mounts === 0 && after.open && after.day === before.day && Math.abs(after.y - before.y) <= 2,
    'P05 補圖寫回 7 個景點與 3 個任務：整頁不重畫、還在第 2 天、剛展開的那一站還開著、捲動位置不變', J({ target, before, after }));
  // 圖從別的路進來（旅伴同步過來、不是這支手機的 startEnrich 寫的）：簽章不變、不整頁重畫，但那一站的圖要當場換上
  // （扣掉補圖欄位之後，若沒有這一道，同步進來的圖要離開再進來才看得到）
  const synced = await page.evaluate(async (sid) => {
    const db = await import('./js/db.js');
    const s = await import('./js/store.js');
    const c = document.createElement('canvas'); c.width = 4; c.height = 4;
    c.getContext('2d').fillRect(0, 0, 4, 4);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    await db.putBlob({ hash: 'synthsynced01', blob, w: 4, h: 4, bytes: blob.size, kind: 'ref' });
    const qids = s.questsOf(sid).map((q) => q.id);
    const bgOf = () => qids.flatMap((id) => [...document.querySelectorAll(`.qref[data-q="${CSS.escape(id)}"]`)]).map((el) => el.style.backgroundImage);
    const before = bgOf();
    await s.patch(sid, { heroHash: 'synthsynced01', heroPool: [] });
    await new Promise((r) => setTimeout(r, 1200));
    const after = bgOf();
    return { n: before.length, beforeBlob: before.filter((b) => b.includes('blob:')).length, afterBlob: after.filter((b) => b.includes('blob:')).length, mounts: window.__mounts };
  }, target);
  yes(synced.n > 0 && synced.afterBlob === synced.n && synced.beforeBlob < synced.n && synced.mounts === 0,
    'P05 圖從同步進來（不是這支手機補的）：不整頁重畫、那一站的圖當場換上', J(synced));
  // 對照：真的內容改了（旅伴改了站名）照樣重畫——不然上面的 0 次可能只是訂閱整個壞了
  await page.evaluate(async (t) => { const s = await import('./js/store.js'); const sp = s.spotsOf(t)[0]; await s.patch(sp.id, { name: sp.name + '（改）' }); }, tid);
  await sleep(800);
  const ctl = await page.evaluate(() => ({ mounts: window.__mounts, renamed: document.body.textContent.includes('（改）') }));
  yes(ctl.mounts >= 1 && ctl.renamed, 'P05 對照：改了站名（真的內容）照樣重畫、畫面看得到新名字', J(ctl));
  await page.setViewport({ width: 390, height: 844 });

  // ================= #3 調整行程 →「從景點清單挑」 =================
  const snap = await page.evaluate(async (t) => {
    const s = await import('./js/store.js');
    return { spots: s.spotsOf(t).map((x) => [x.id, x.day, x.order, x.name].join('|')).sort(), quests: s.questsOfTrip(t).map((q) => q.id).sort() };
  }, tid);
  await page.evaluate((t) => { location.hash = `#/trip/${t}/plan`; }, tid);
  await page.waitForSelector('.plan-list', { timeout: 10000 });
  const hasBtn = await clickText('.plan-pickspot', '從景點清單挑');
  await page.waitForSelector('.picker', { timeout: 10000 }).catch(() => {});
  await sleep(500);
  const pk = await page.evaluate(() => ({
    hash: location.hash,
    crumb: [...document.querySelectorAll('.crumb-btn')].map((b) => b.textContent.trim()),
    inTrip: document.querySelectorAll('.picker .place-card.in-trip').length,
    cards: document.querySelectorAll('.picker .place-card').length,
  }));
  yes(hasBtn && pk.hash.includes('/pickspot') && pk.crumb.some((c) => c.includes('札幌')) && pk.cards === 6 && pk.inTrip === 6,
    'P06 調整行程有「📖 從景點清單挑」：直接打開這趟的城市（札幌），已經在行程裡的 6 個標「已在行程」', J({ hasBtn, pk }));
  // 再用免費地圖加一個（定山溪已在；合成伺服器對別的字回空——這裡挑「定山溪」再加一次也行，驗的是加進第 2 天）
  await page.type('.form input[type=search]', '定山溪');
  await sleep(500);
  // 鈕不在時不丟例外：讓斷言去紅（突變「打字就查」時鈕本來就不見，例外會讓後面整段沒跑）
  if (await page.$('.pk-osm-btn')) await page.click('.pk-osm-btn');
  await page.waitForSelector('.pk-osm-card', { timeout: 10000 }).catch(() => {});
  await page.click('.pk-osm-card');
  await page.select('.form-field select', '2');
  await sleep(200);
  const lbl = await page.evaluate(() => document.querySelector('.btn-big')?.textContent || '');
  await clickText('.btn-big', '加入第');
  await page.waitForSelector('.plan-list', { timeout: 10000 }).catch(() => {});
  await sleep(500);
  const res = await page.evaluate(async (t, before) => {
    const s = await import('./js/store.js');
    const now = s.spotsOf(t);
    const kept = before.spots.every((k) => now.some((x) => [x.id, x.day, x.order, x.name].join('|') === k));
    const added = now.filter((x) => !before.spots.some((k) => k.startsWith(x.id + '|')));
    const day2 = now.filter((x) => x.day === 2);
    const quests = s.questsOfTrip(t).map((q) => q.id);
    return { hash: location.hash, kept, added: added.map((x) => ({ name: x.name, day: x.day, order: x.order, lat: x.lat })),
      maxOrderBefore: Math.max(...day2.filter((x) => !added.includes(x)).map((x) => x.order)),
      questsKept: before.quests.every((q) => quests.includes(q)), questsN: quests.length, questsBefore: before.quests.length };
  }, tid, snap);
  yes(lbl.includes('第 2 天') && res.hash.endsWith('/plan') && res.added.length === 1 && res.added[0].day === 2 && res.added[0].order > res.maxOrderBefore && res.added[0].lat === 42.9681,
    'P07 選第 2 天按「加入」：回到調整行程、新景點在第 2 天最後面、座標寫好', J({ lbl, res }));
  yes(res.kept && res.questsKept && res.questsN === res.questsBefore,
    'P07 既有的景點（天、順序、名字）與任務一筆不動，沒有重建行程', J(res));

  // P08 加到「最後一天的下一天」：行程日期順延一天，行程本身其他欄位一個都不動
  const tBefore = await page.evaluate(async (t) => { const s = await import('./js/store.js'); const r = s.get(t); return { ...r }; }, tid);
  await clickText('.plan-pickspot', '從景點清單挑');
  await page.waitForSelector('.picker', { timeout: 10000 }).catch(() => {});
  await sleep(400);
  const lastOpt = await page.evaluate(() => { const o = [...document.querySelectorAll('.form-field select option')]; return o.length ? o[o.length - 1].value : ''; });
  await page.select('.form-field select', lastOpt);
  await page.type('.form input[type=search]', '定山溪');
  await sleep(500);
  if (await page.$('.pk-osm-btn')) await page.click('.pk-osm-btn');
  await page.waitForSelector('.pk-osm-card', { timeout: 10000 }).catch(() => {});
  // 先捲到畫面中間再點（底部分頁列會蓋住畫面下緣的卡片；使用者也是看得到才點），印出捲前正中間被誰蓋住
  const cov8 = await page.evaluate(() => {
    const el = document.querySelector('.pk-osm-card');
    if (!el) return null;
    const at = () => { const r = el.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t === el || el.contains(t) ? '本身' : (t ? t.className || t.tagName : '畫面外'); };
    const b = at(); el.scrollIntoView({ block: 'center', behavior: 'instant' }); return { before: b, after: at() };
  });
  console.log('  說明：P08 免費地圖卡片正中間 ' + J(cov8));
  await page.click('.pk-osm-card');
  await sleep(200);
  const dbg8 = await page.evaluate(() => ({ hash: location.hash, btn: document.querySelector('.btn-big')?.textContent || '', cards: document.querySelectorAll('.pk-osm-card').length, sel: document.querySelector('.form-field select')?.value, picked: document.querySelector('.pb-count')?.textContent || '' }));
  console.log('  說明：P08 按加入前 ' + J(dbg8));
  await clickText('.btn-big', '加入第');
  await page.waitForSelector('.plan-list', { timeout: 10000 }).catch(() => {});
  await sleep(500);
  const ext = await page.evaluate(async (t, d) => {
    const s = await import('./js/store.js');
    const r = s.get(t);
    const onDay = s.spotsOf(t).filter((x) => x.day === Number(d)).length;
    return { start: r.startDate, end: r.endDate, onDay, r: { ...r } };
  }, tid, lastOpt);
  const span = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000) + 1;
  const IGN = new Set(['endDate', 'updatedAt', 'deviceId', '_f']);
  const changed = [...new Set([...Object.keys(tBefore), ...Object.keys(ext.r)])].filter((k) => !IGN.has(k) && JSON.stringify(tBefore[k]) !== JSON.stringify(ext.r[k]));
  // _f 是欄位級合併的時間戳（merge.js 的欄位組）：只准「日期那一組」變（列出變了的組，說明用）
  const f0 = tBefore._f || {}, f1 = ext.r._f || {};
  const fChanged = [...new Set([...Object.keys(f0), ...Object.keys(f1)])].filter((k) => JSON.stringify(f0[k]) !== JSON.stringify(f1[k]));
  console.log('  說明：P08 行程的 _f 變了的欄位組 ' + J(fChanged));
  yes(Number(lastOpt) === span(tBefore.startDate, tBefore.endDate) + 1 && ext.onDay === 1 && span(ext.start, ext.end) === Number(lastOpt) && changed.length === 0,
    'P08 加到最後一天的下一天：行程結束日順延到那天、行程其他欄位一個都沒動', J({ lastOpt, before: [tBefore.startDate, tBefore.endDate], after: [ext.start, ext.end], onDay: ext.onDay, changed }));
} catch (e) {
  fail++; console.log('✗ 例外：' + (e && e.stack || e));
} finally {
  await browser.close().catch(() => {});
  web.kill(); geoSrv.close();
}
console.log(`說明：擋下的對外請求 ${blocked.length} 個（Wikimedia、反查地址等，這支不驗）；免費地圖請求 ${geoHits.length} 個`);
console.log(`${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exitCode = fail ? 1 : 0;
