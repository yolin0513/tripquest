// 線上正式站的匯入流程驗證（node scripts/livecheck-import.mjs）
// 本機全過不代表線上正確 —— SW 快取、CSP、檔案有沒有真的上去都只在這裡才看得到。
// 什麼時候跑：**手動**，改了匯入行程表的流程、推上去之後跑一次（sweep 不涵蓋這條流程）。打正式站，不進 npm test。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer';
import { clickText as mustClickText } from './userclick.mjs';   // 導覽步驟用：點不到就丟例外、點名是哪顆（不接回傳值的地方一律用這支）

const BASE = 'https://yolin0513.github.io/tripquest/';
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };
const fail = (m, e) => { console.error('✗ ' + m + (e ? '\n   ' + e : '')); process.exitCode = 1; };
const yes = (c, m, e) => (c ? ok(m) : fail(m, e));

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844 });
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
const notFound = [];   // 回 404 的網址（主控台的 404 訊息不帶網址，要從這裡對）
page.on('response', (r) => { if (r.status() === 404) notFound.push(r.url().split('?')[0]); });
const outbound = [];
page.on('request', (r) => { const u = r.url(); if (!u.startsWith(BASE) && !u.startsWith('data:')) outbound.push(u); });

const clickText = (sel, t) => page.evaluate((s, x) => {
  const el = [...document.querySelectorAll(s)].find((e) => (e.textContent || '').includes(x));
  if (el) el.click();
  return !!el;
}, sel, t);

try {
  await page.goto(BASE + '#/new', { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForSelector('.page.form', { timeout: 30000 });
  const ver = await page.evaluate(() => fetch('./sw.js', { cache: 'reload' }).then((r) => r.text()).then((t) => (t.match(/tripquest-v[\d.]+/) || [''])[0]));
  // 比的是「線上＝本機這一版」，不寫死版號（原本寫死 v1.36.0，升版之後永遠紅，等於沒人在跑——2026-09-24 盤點）
  const local = (fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8').match(/const VERSION = '(tripquest-v[\d.]+)'/) || [])[1];
  yes(!!local && ver === local, `線上版本 ${ver || '（讀不到）'} ＝ 本機 sw.js 的 ${local || '（讀不到）'}`);

  yes(await clickText('button.cr-import', '匯入現有行程表'), '線上：建行程頁有匯入小連結，按得下去');
  await page.waitForSelector('.imp-src', { timeout: 15000 });
  ok('線上：來源選單開得起來（新模組真的部署上去了）');
  // 來源的登記＋孤兒檢查（2026-09-24：原本只驗「直接打字」，線上其實有 3 種）：線上出現的每一種來源都要在
  // SOURCES 裡、而且下面真的有驗；多出一種沒登記的就紅（以後新增來源不會默默沒人驗）
  const SOURCES = ['直接打字', '拍照片', '選 PDF'];
  const onPage = await page.evaluate(() => [...document.querySelectorAll('.imp-src .imp-src-t')].map((e) => e.textContent.trim()));
  const unregistered = onPage.filter((t) => !SOURCES.some((s) => t.includes(s)));
  const missing = SOURCES.filter((s) => !onPage.some((t) => t.includes(s)));
  yes(onPage.length > 0 && !unregistered.length && !missing.length,
    `線上：匯入來源 ${onPage.length} 種都登記、都有驗（${onPage.join('、')}）`,
    `沒登記的：${unregistered.join('、') || '無'}；登記了但線上沒有的：${missing.join('、') || '無'}`);

  yes(await clickText('.imp-src', '直接打字'), '線上：選「直接打字」');
  await page.waitForSelector('textarea.mono', { timeout: 15000 });
  await page.evaluate(() => {
    const ta = [...document.querySelectorAll('textarea')].pop();
    ta.value = '【第1天】台北\n09:00 台北101 停留2小時\n12:00 午餐：鼎泰豐\n14:00 - 16:30 士林夜市\n【第2天】\n09:00 九份老街（搭公車 約40分鐘）\n13:00 十分瀑布';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await mustClickText(page, '.modal-actions .btn', '讀讀看');
  await page.waitForSelector('.imp-row', { timeout: 15000 });

  const rows = await page.$$eval('.imp-row', (els) => els.map((e) => ({
    n: e.querySelector('.imp-name').value, d: e.querySelector('.imp-day-sel').value,
    t: e.querySelector('.imp-time').value, s: e.querySelector('.imp-stay').value,
  })));
  yes(rows.length === 5, `線上：解析出 5 筆（實得 ${rows.length}）`, JSON.stringify(rows));
  const by = (n) => rows.find((r) => r.n === n);
  yes(by('台北101') && by('台北101').s === '120', '線上：停留2小時 → 120 分');
  yes(by('士林夜市') && by('士林夜市').s === '150', '線上：14:00-16:30 → 150 分（不在預設選項也顯示得出來）');
  yes(by('九份老街') && by('九份老街').d === '2' && by('九份老街').s === '', '線上：第2天、搭公車40分鐘不算停留');
  yes(!rows.some((r) => /^[【\[]/.test(r.n) || r.n === '台北'), '線上：天標題不會變成景點');

  // 沒有超出畫面（v1.31 那個 modal 捲不動的 bug 不能再出現）
  const geo = await page.evaluate(() => {
    const c = document.querySelector('.modal-card');
    return { top: c.getBoundingClientRect().top, h: c.getBoundingClientRect().height, vh: innerHeight };
  });
  yes(geo.top >= -1 && geo.h <= geo.vh + 1, `線上：確認視窗在畫面內（top=${Math.round(geo.top)} h=${Math.round(geo.h)} vh=${geo.vh}）`);

  await mustClickText(page, '.modal-actions .btn', '就這樣建立');
  await page.waitForFunction(() => document.querySelector('.imp-bar') && !document.querySelector('.imp-bar').hidden, { timeout: 15000 });
  await page.evaluate(() => {
    const f = document.querySelector('input.field[type=text]');
    f.value = '線上匯入驗證';
    f.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await mustClickText(page, 'button.btn-primary', '建立旅程');
  await page.waitForFunction(() => location.hash.startsWith('#/trip/'), { timeout: 40000 });
  // 網址會比畫面早一步 —— 路由處理是非同步的（載主題、讀 store）。
  // 不等實際內容就斷言，量到的還是建立頁。
  await page.waitForSelector('.qcollapse', { timeout: 30000 });
  ok('線上：建立成功並跳到行程頁');

  const data = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const tid = location.hash.split('/')[2];
    const spots = s.spotsOf(tid).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
    return { names: spots.map((x) => x.name), days: spots.map((x) => x.day), t0: spots[0] && spots[0].startMin, s0: spots[0] && spots[0].stayMin, q: s.questsOfTrip(tid).length,
      curated: spots.filter((x) => x.source === 'curated').map((x) => x.name),
      noQuest: spots.filter((x) => s.questsOf(x.id).length === 0).map((x) => x.name) };
  });
  yes(data.names.length === 5, `線上：建立了 5 個景點（${data.names.join('、')}）`);
  // v1.74：任務只在對得上策展資料庫時才產生，其餘留白
  yes(data.curated.length >= 1 && data.q >= 1, `線上：策展命中的 ${data.curated.length} 個地點出了 ${data.q} 個任務（${data.curated.join('、')}）`);
  yes(data.noQuest.length === data.names.length - data.curated.length, `線上：其餘 ${data.noQuest.length} 個地點留白（${data.noQuest.join('、')}）`);
  yes(data.t0 === 540 && data.s0 === 120, '線上：時間與停留有存進 spot');
  yes(String(data.days) === '1,1,1,2,2', `線上：天數分配正確（${data.days}）`);
  // v1.146.0：幾點到寫在卡片正上方、停留寫在卡片裡（同一站）
  const shown = await page.evaluate(() => [...document.querySelectorAll('.tl-item')].some((li) => li.querySelector('.tl-time')?.textContent === '09:00' && (li.querySelector('.qc-theme')?.textContent || '').includes('停留 2 小時')));
  yes(shown, '線上：任務頁第一站卡片上方寫「09:00」、卡片裡寫「停留 2 小時」');

  // 純文字流程不該碰到任何 AI 服務
  yes(!outbound.some((u) => /api.anthropic.com|texttospeech.googleapis.com/.test(u)), '線上：純文字流程沒有連到 AI 服務', outbound.filter((u) => /api.anthropic.com|texttospeech.googleapis.com/.test(u)).join(' '));

  // 照片、PDF 兩條路：沒有 AI 金鑰的瀏覽器裡，選了檔案之後要走到「照片需要文字辨識」的說明，而且不連 AI 服務。
  // （真正的辨識要金鑰，線上驗不到——這裡驗的是「兩個入口都接得上、沒金鑰時會講清楚、不會偷偷送出去」。）
  const TINY = {
    '拍照片': ['tq-probe.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')],
    '選 PDF': ['tq-probe.pdf', Buffer.from('%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n')],
  };
  for (const src of ['拍照片', '選 PDF']) {
    const [name, bytes] = TINY[src];
    const file = path.join(os.tmpdir(), name);
    fs.writeFileSync(file, bytes);
    await page.goto(BASE + '#/new', { waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForSelector('.page.form', { timeout: 30000 });
    await mustClickText(page, 'button.cr-import', '匯入現有行程表');
    await page.waitForSelector('.imp-src', { timeout: 15000 });
    const before = outbound.length;
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 15000 }).catch((e) => ({ err: e.message })),
      mustClickText(page, '.imp-src', src),
    ]);
    // 前置：選檔視窗真的開了（情境造出來了），才驗後面
    yes(chooser && !chooser.err, `線上：選「${src}」→ 選檔視窗真的打開了（前置）`, chooser && chooser.err);
    if (!chooser || chooser.err) continue;
    await chooser.accept([file]);
    const helped = await page.waitForFunction(() => document.body.textContent.includes('照片需要文字辨識'), { timeout: 15000 }).then(() => true, () => false);
    yes(helped, `線上：「${src}」選了檔案、這台沒有 AI 金鑰 → 出現「照片需要文字辨識」的說明`);
    yes(!outbound.slice(before).some((u) => /api\.anthropic\.com/.test(u)), `線上：「${src}」沒有把檔案送去 AI 服務`);
    fs.unlinkSync(file);
    // 使用者看完說明會按「我去複製文字」關掉它，再去做下一件事（v1.103：匯入小連結在頁面上方，說明框沒關會蓋住它；
    // 下一輪的 goto 只換 hash、不重新載入，框不會自己消失）
    if (helped) await mustClickText(page, '.modal-actions .btn', '我去複製文字');
    await page.waitForFunction(() => !document.querySelector('.modal-overlay'), { timeout: 5000 }).catch(() => {});
  }

  // 已知、而且只放行這一種：雲端 Worker 的 /pull 回 404。推論是「剛在這個瀏覽器建立的行程，群組還沒推上雲端就先拉了一次」，
  // 跑得越久越容易撞上（2026-09-24 實測：原樣跑 3 次有 1 次）。沒有證實是不是產品問題——列在 STATUS 待查。
  // 其他任何資源的 404、其他任何主控台錯誤照樣紅；放行時一定印出來，不默默吞掉。
  const pull404 = notFound.filter((u) => /\.workers\.dev\/pull$/.test(u));
  const other404 = notFound.filter((u) => !/\.workers\.dev\/pull$/.test(u));
  const is404msg = (e) => /Failed to load resource: the server responded with a status of 404/.test(e);
  const onlyPull = pull404.length > 0 && other404.length === 0;
  if (pull404.length) console.log(`  （已知、待查：雲端 /pull 回 404 共 ${pull404.length} 次${other404.length ? '；但還有別的 404，不放行' : '，這幾則主控台錯誤不算'}）`);
  const realErrs = errs.filter((e) => !/favicon|net::ERR_(INTERNET|NAME)/.test(e)).filter((e) => !(onlyPull && is404msg(e)));
  yes(realErrs.length === 0, '線上：沒有 JS 例外或主控台錯誤', realErrs.join(' | '));
} catch (e) {
  fail('線上驗證中斷：' + e.message);
} finally {
  await browser.close();
}
console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
