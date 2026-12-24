// 調整每天的行程 ＋ 景點設定頁（npm run plantest）
// ⏱ 受機器狀態影響（2026-10-29 標）：拖曳停在下緣、靠自動捲動排進第 3 天的前置有 15 秒上限——機器忙時可能誤紅；紅在這一條先看當時負載。
//
// 兩件事一起測，因為它們互為前提：
//   · 「換天」按鈕拿掉了 → 跨天拖曳必須真的做得到，包含**目標在畫面外**的情況。
//     實測（改版前）：32 個景點的宜蘭行程，第 3 天的標題在第 1 天下方 6313px，
//     螢幕只有 844px，而且沒有邊緣自動捲動 —— 跨天拖曳根本不可能完成。
//     所以先補了自動捲動，才拿掉「換天」。
//   · 景點設定頁只剩改名／時間／停留／刪除 → 被拿掉的功能必須在別處到得了，
//     尤其「加任務／改任務」要確認「調整每天的行程」真的做得到，不能變成死路。
// 2026-12-24 調整行程改版：上面一排日期、清單壓扁（每一站的「任務」「設定」「📌」收進點一站開的面板 js/stopsheet.js）、
//   ▲▼ 連按移同一站、從「更多設定」回來停在原位。面板與日期列在 7、8 兩節驗（排到哪一位的規則由 nextstoptest 的 P 驗）。

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import puppeteer from 'puppeteer';
import { clickText, userClick } from './userclick.mjs';
import { makeMargin } from './margin.mjs';   // 2026-11-12：門檻斷言印「實際／門檻／餘裕」（見 margin.mjs 檔頭）
const M = makeMargin();

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5401;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1400);

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };
const fail = (m, x) => { console.error('✗ ' + m + (x ? '\n   ' + x : '')); process.exitCode = 1; };
const eq = (g, w, m) => (g === w ? ok(m) : fail(m, `got=${JSON.stringify(g)} want=${JSON.stringify(w)}`));
const yes = (c, m, x) => (c ? ok(m) : fail(m, x));

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
page.on('pageerror', (e) => { console.log('  [pageerror]', e.message); process.exitCode = 1; });
const cdp = await page.createCDPSession();
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
  type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
});

try {
  await page.goto(`http://localhost:${WEB}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');

  // 用使用者那份真實行程（32 個景點、3 天）—— 短行程測不出跨天拖曳的難處
  const RAW = readFileSync(new URL('./fixtures/yilan.txt', import.meta.url), 'utf8');
  const ids = await page.evaluate(async (raw) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const { parseItinerary } = await import('./js/itinerary.js');
    const { generateForTrip } = await import('./js/quests/generate.js');
    const p = parseItinerary(raw);
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: uuid(), type: 'member', groupId: gid, displayName: '我' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: p.title, region: '宜蘭', allowWiki: false });
    const items = p.items.map((x) => ({ name: x.name, day: x.day, startMin: x.startMin, stayMin: x.stayMin, region: '宜蘭' }));
    const { spots, quests } = await generateForTrip({ tripId: tid, items, region: '宜蘭' });
    for (const x of spots) await s.put(x);
    for (const x of quests) await s.put(x);
    // 挑一個停留時間**不在預設選項裡**的（香草菲菲 187 分），才驗得到「不設定」那個老問題
    return { tid, sid: spots.find((x) => x.name.includes('香草菲菲')).id };
  }, RAW);
  ok('用真實行程建立（32 個景點、3 天）');

  const openPlan = async () => {
    await page.goto('about:blank');
    await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('.plan-row', { timeout: 20000 });
    await sleep(700);
  };

  // ---------- 1. 「換天」拿掉了 ----------
  console.log('\n— 調整每天的行程 —');
  await openPlan();
  const row0 = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.plan-row')], hs = rows.map((r) => Math.round(r.getBoundingClientRect().height)).sort((a, b) => a - b);
    const box = (sel) => Math.min(...[...document.querySelectorAll('.plan-row ' + sel)].map((e) => { const r = e.getBoundingClientRect(); return Math.round(Math.min(r.width, r.height)); }));
    return { n: rows.length, mid: hs[Math.floor(hs.length / 2)], max: hs[hs.length - 1], main: box('.plan-main'), arrow: box('.plan-arrow'), handle: box('.plan-handle'),
      btns: [...rows[1].querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || '點這一站') };
  });
  eq(row0.btns.join('、'), '拖曳排序、點這一站、往前移、往後移', '每一站只剩四樣：☰、這一站本身、▲、▼（「任務」「設定」「📌」收進點一站開的面板）');
  const rTall = M.within(row0.mid, '<=', 130, 'px', '調整行程一站的高度（中位數）');
  yes(row0.n === 32 && rTall.ok, `清單壓扁：${row0.n} 站、一站 ${row0.mid}px（最高 ${row0.max}px；2026-12-24 以前約 187px）${rTall.tail}`);
  yes(row0.main >= 44 && row0.arrow >= 44 && row0.handle >= 44, `每一樣都按得到（最小邊：這一站 ${row0.main}、▲▼ ${row0.arrow}、☰ ${row0.handle}px，至少 44）`);
  const arrows = await page.$$eval('.plan-row .plan-arrow', (els) => els.map((e) => e.getAttribute('aria-label')));
  yes(arrows.includes('往前移') && arrows.includes('往後移'), '同一天內的 ▲▼ 保留（不擅長拖拉的人還有路可走）');
  const tip = await page.$eval('.plan-tip', (e) => e.textContent);
  eq(tip.trim(), '點一站改時間、換天；按住 ☰ 拖曳換順序。', '提示一行講完兩種操作');

  // ---------- 2. 目標在畫面外的跨天拖曳 ----------
  console.log('\n— 跨天拖曳（目標在畫面外）—');
  const geo = await page.evaluate(() => {
    const divs = [...document.querySelectorAll('.plan-divider')];
    const rows = [...document.querySelectorAll('.plan-row')];
    return {
      day3Top: Math.round(divs[2].getBoundingClientRect().top + scrollY),
      firstTop: Math.round(rows[0].getBoundingClientRect().top + scrollY),
      vh: innerHeight,
      first: rows[0].querySelector('.plan-name').textContent.trim(),
      day3Count: rows.filter((r) => {
        const y = r.getBoundingClientRect().top + scrollY;
        return y > divs[2].getBoundingClientRect().top + scrollY;
      }).length,
    };
  });
  yes(geo.day3Top - geo.firstTop > geo.vh * 1.5,
    `第 3 天在第 1 天下方 ${geo.day3Top - geo.firstTop}px，螢幕只有 ${geo.vh}px（所以自動捲動是必要的）`);

  const startDay = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    return s.spotsOf(tid)[0].day;
  }, ids.tid);
  eq(startDay, 1, `第一個景點原本在第 ${startDay} 天`);

  // 抓住第一列的把手，把手指壓在畫面下緣讓它一路捲到第 3 天
  const h0 = await page.evaluate(() => {
    const r = document.querySelector('.plan-row .plan-handle').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  // 等待一律等「條件成立」、不等固定時間（2026-09-23：全面檢測時偶發紅一次——捲了 4600px、
  // 景點仍在第 1 天。推論是放手後 commitFromDOM 逐筆 await store.patch，被拖的那一列排在很後面，
  // 機器忙時固定的 900ms 還沒輪到它就去讀了。偶發紅會養成「紅了重跑就好」的習慣，所以改掉）。
  await touch('touchStart', h0.x, h0.y);
  await touch('touchMove', h0.x, h0.y + 30);
  const edgeY = 844 - 90;
  // 被拖的那一列（.is-dragging）在 DOM 裡已經排到第 3 天的分隔線之後＝放手就會落在第 3 天
  const inDay3 = () => page.evaluate(() => {
    const d3 = [...document.querySelectorAll('.plan-divider')][2];
    const row = document.querySelector('.plan-row.is-dragging');
    return !!(d3 && row && (d3.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  const t0 = Date.now();
  let reached = false;
  while (Date.now() - t0 < 15000) {                 // 停在下緣，讓自動捲動帶它走（上限 15 秒，只是保險）
    await touch('touchMove', h0.x, edgeY);
    if ((reached = await inDay3())) break;
    await sleep(50);
  }
  yes(reached, `前置：手指停在下緣，被拖的那一列排進了第 3 天（${Date.now() - t0}ms）`);
  await touch('touchEnd', 0, 0);
  // 放手之後等存檔真的寫到那一筆（上限 10 秒）；寫不到就照實紅
  let moved = null;
  for (const t1 = Date.now(); Date.now() - t1 < 10000;) {
    moved = await page.evaluate(async (tid) => {
      const s = await import('./js/store.js');
      const first = s.spotsOf(tid).find((x) => x.name === '家');
      return { day: first ? first.day : null, scrolled: Math.round(scrollY) };
    }, ids.tid);
    if (moved.day === 3) break;
    await sleep(100);
  }
  yes(moved.day === 3, `拖到畫面外的第 3 天成功（那個景點現在在第 ${moved.day} 天，過程中自動捲了 ${moved.scrolled}px）`,
    JSON.stringify(moved));

  // ---------- 3. ▲▼ 仍然有效 ----------
  console.log('\n— ▲▼ —');
  await openPlan();
  const beforeOrder = await page.$$eval('.plan-row .plan-name', (e) => e.slice(0, 2).map((x) => x.textContent.trim()));
  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.plan-row')];
    rows[1].querySelector('.plan-arrow[aria-label="往前移"]').click();
  });
  await sleep(700);
  const afterOrder = await page.$$eval('.plan-row .plan-name', (e) => e.slice(0, 2).map((x) => x.textContent.trim()));
  yes(JSON.stringify(beforeOrder) !== JSON.stringify(afterOrder), `▲ 有效：${beforeOrder.join('／')} → ${afterOrder.join('／')}`);

  // 連按 ▲：手指停在同一個地方按三下，是同一站往前移三格（以前第二下會按到剛換過來的那一站、等於換回去）
  await openPlan();
  const five = await page.evaluate(() => {
    const row = document.querySelectorAll('.plan-row')[5], b = row.querySelector('.plan-arrow[aria-label="往前移"]');
    b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect();
    return { id: row.dataset.id, x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  for (let k = 0; k < 3; k++) { await page.touchscreen.tap(five.x, five.y); await sleep(260); }
  await sleep(500);
  const at3 = await page.evaluate((id) => {
    const rows = [...document.querySelectorAll('.plan-row')], i = rows.findIndex((r) => r.dataset.id === id), r = rows[i].querySelector('.plan-arrow[aria-label="往前移"]').getBoundingClientRect();
    return { i, off: Math.round(r.top + r.height / 2) };
  }, five.id);
  // 手指那一點現在按到的是什麼（要還是同一站的 ▲；那一列高一點矮一點，按鈕跟著長，中心差幾 px 沒關係）
  const under = await page.evaluate(({ x, y }) => { const b = document.elementFromPoint(x, y)?.closest('.plan-arrow'); return b ? `${b.getAttribute('aria-label')}｜${b.closest('.plan-row').dataset.id}` : '沒按到 ▲▼'; }, five);
  yes(at3.i === 2, `▲ 同一個地方連按三下：第 6 站往前移到第 ${at3.i + 1} 位（要第 3 位）`);
  yes(under === `往前移｜${five.id}`, `連按的時候那一站的 ▲ 一直停在手指底下（那一點現在是「${under.split('｜')[0]}」、中心差 ${Math.round(at3.off - five.y)}px）`);

  // ---------- 4. 加任務／改任務沒有變成死路 ----------
  console.log('\n— 加任務／改任務還到得了嗎 —');
  await openPlan();
  // 找一站有任務的：點那一站 → 面板的「任務・N」
  const quested = await page.evaluate(async (tid) => { const s = await import('./js/store.js'); const x = s.spotsOf(tid).find((p) => s.questsOf(p.id).length); return x ? { id: x.id, n: s.questsOf(x.id).length } : null; }, ids.tid);
  await userClick(page, await page.$(`.plan-row[data-id="${quested.id}"] .plan-main`), '有任務的那一站');
  await page.waitForSelector('.stop-sheet', { timeout: 8000 });
  const acts = await page.evaluate(() => [...document.querySelectorAll('.stop-acts .th-q')].map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent, m: Math.round(Math.min(r.width, r.height)) }; }));
  eq(acts.map((a) => a.t.replace('📌', '')).join('、'), `看地圖、任務・${quested.n}、釘住、更多設定`, '點一站：面板最上面四顆');
  yes(acts.every((a) => a.m >= 44), `四顆都按得到（最小邊 ${acts.map((a) => a.m).join('、')}px）`);
  await clickText(page, '.stop-acts .th-q', '任務');
  await page.waitForSelector('.plan-quests .pq-row, .plan-quests .btn', { timeout: 8000 });
  yes(await page.evaluate(() => !document.querySelector('.stop-sheet')), '按了「任務」面板自己收起來，任務列在那一站下面');
  const qbox = await page.evaluate(() => ({
    rows: document.querySelectorAll('.plan-quests .pq-row').length,
    edit: [...document.querySelectorAll('.plan-quests .tag-btn')].map((e) => e.textContent.trim()),
    add: [...document.querySelectorAll('.plan-quests .btn')].map((e) => e.textContent.trim()),
  }));
  yes(qbox.rows === quested.n, `展開後列出 ${qbox.rows} 個任務（那一站有 ${quested.n} 個）`);
  yes(qbox.edit.includes('編輯') && qbox.edit.includes('刪除'), '每個任務都有「編輯」「刪除」');
  yes(qbox.add.some((t) => t.includes('新增任務')), '有「＋ 新增任務」');
  // 真的加得進去
  const addedCount = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const before = s.exportRecords().filter((r) => r.type === 'quest').length;
    return before;
  });
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.plan-quests .btn')].find((x) => x.textContent.includes('新增任務'));
    b.click();
  });
  await page.waitForSelector('.modal-card input, .modal-card textarea', { timeout: 6000 });
  await page.evaluate(() => {
    const f = document.querySelector('.modal-card input, .modal-card textarea');
    f.value = '測試新增的任務';
    f.dispatchEvent(new Event('input', { bubbles: true }));
    // v1.139.0 起名稱與提示在同一個視窗，按一次就存
    [...document.querySelectorAll('.modal-actions .btn')].find((b) => /新增/.test(b.textContent)).click();
  });
  await sleep(900);
  const after = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    return s.exportRecords().filter((r) => r.type === 'quest').length;
  });
  eq(after, addedCount + 1, '從「調整每天的行程」真的加得了新任務（不是死路）');

  // ---------- 5. 景點設定頁 ----------
  console.log('\n— 景點設定頁 —');
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/spot/${ids.sid}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.page.form', { timeout: 15000 });
  await sleep(500);
  const sv = await page.evaluate(() => ({
    labels: [...document.querySelectorAll('.form-label')].map((e) => e.textContent.trim()),
    buttons: [...document.querySelectorAll('.page button')].map((e) => e.textContent.trim()),
    hasHero: !!document.querySelector('.quest-focus-photo'),
    hasBlurb: !!document.querySelector('.spot-blurb'),
    hasMap: !!document.querySelector('a[href*="maps"]'),
    hasQuestList: !!document.querySelector('.qrow'),
    hasAddPhoto: !!document.querySelector('.addphoto-row, .addphoto-icons'),
    time: document.querySelector('.spot-time-row input[type=time]')?.value ?? 'NA',
    nativeTime: !!document.querySelector('.spot-time-row input[type=time]'),
    timeSelects: document.querySelectorAll('.spot-time select').length,
    stay: document.querySelector('.spot-stay').selectedOptions[0].textContent,
  }));
  // 完整清單、逐欄比對，不要放寬。「標籤」欄：commit 44770ab 加的，Yolin 選 A，重要／訂好位從景點卡搬過來。
  eq(sv.labels.join('／'), '景點名稱／幾點到／停留多久／標籤／地圖位置', `欄位：${sv.labels.join('、')}（v1.48 起多了地圖位置；2026-11-09 多了標籤）`);
  // 第 5 項：上方的「第幾天／幾個任務」與底下那段提示都拿掉
  const txt = await page.evaluate(() => document.querySelector('#view > .page').innerText);
  yes(!/第 \d+ 天/.test(txt), '上方不再顯示「第幾天」');
  yes(!/個任務/.test(txt), '上方不再顯示「幾個任務」');
  yes(!/調整每天的行程/.test(txt), '底下那段「任務要改要加請到…」的提示已移除');
  yes(!sv.hasHero, '示意圖已移除');
  yes(!sv.hasBlurb, '文字描述已移除');
  yes(!sv.hasMap, '「用地圖帶我去」已移除（改在景點標題列的 🗺️）');
  yes(!sv.hasQuestList, '任務清單已移除');
  yes(!sv.hasAddPhoto, '加照片按鈕已移除（在任務列上）');
  yes(sv.buttons.some((t) => t.includes('刪除這個景點')), '有「刪除這個景點」');

  // 時間與停留：非預設值不能變成「不設定」
  eq(sv.time, '11:23', `時間帶進來了（11:23 這種非標準分鐘也補成選項；實際 ${sv.time}）`);
  yes(sv.nativeTime && sv.timeSelects === 0, '2026-12-11：設定頁改回原生時間框（iPhone 滾輪），沒有時／分下拉');
  eq(sv.stay, '3.1 小時', `停留 187 分不是預設選項，但正確顯示成「${sv.stay}」（不是「不設定」）`);

  // 改名 + 改時間 → 行程頁要同步更新
  await page.evaluate(() => {
    const n = document.querySelector('.field[type=text]');
    n.value = '香草菲菲（改過）';
    n.dispatchEvent(new Event('input', { bubbles: true }));
    const tin = document.querySelector('.spot-time-row input[type=time]');
    tin.value = '18:30';
    tin.dispatchEvent(new Event('input', { bubbles: true }));
    tin.dispatchEvent(new Event('change', { bubbles: true }));
    const s = document.querySelector('.spot-stay');
    s.value = '90';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    [...document.querySelectorAll('.page button')].find((b) => b.textContent.trim() === '儲存').click();
  });
  await page.waitForFunction(() => location.hash.includes('/plan'), { timeout: 10000 });
  await sleep(1200);
  const saved = await page.evaluate(async (sid) => {
    const s = await import('./js/store.js');
    const sp = s.getRaw(sid);
    return { name: sp.name, startMin: sp.startMin, stayMin: sp.stayMin, legacy: [sp.startTime, sp.endTime] };
  }, ids.sid);
  eq(saved.name, '香草菲菲（改過）', '名字存進去了');
  eq(saved.startMin, 1110, '時間存成 18:30（1110 分）');
  eq(saved.stayMin, 90, '停留存成 90 分');
  eq(saved.legacy.join(','), ',', '舊的字串欄位清掉了（只留一套，海報與回顧才不會讀到過期值）');

  ok('儲存後回到「調整每天的行程」，不會跳去別頁');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.qcollapse', { timeout: 15000 });
  await page.evaluate(() => document.querySelectorAll('.qcollapse').forEach((x) => x.classList.add('open')));
  await sleep(600);
  // v1.146.0 起卡片裡只寫停留多久，幾點到在同一站卡片正上方那一格（.tl-time）
  const onTrip = await page.evaluate((sid) => {
    const card = document.querySelector(`.qcollapse[data-spot="${sid}"]`), li = card && card.closest('.tl-item');
    return card ? { card: card.innerText, at: li ? li.querySelector('.tl-time').textContent : '（不在時間軸裡）' } : { card: '', at: '（找不到這一站的卡片）' };
  }, ids.sid);
  yes(onTrip.card.includes('香草菲菲（改過）'), '行程頁上的名字同步更新');
  yes(onTrip.at === '18:30' && onTrip.card.includes('停留 1 小時 30 分') && !onTrip.card.includes('18:30'), `行程頁上的時間也同步更新（卡片正上方 18:30、卡片裡停留 1 小時 30 分；實際「${onTrip.at}」）`);

  // ---------- 6. 刪除要說清楚會連帶刪掉什麼 ----------
  console.log('\n— 刪除確認 —');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/spot/${ids.sid}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.page.form', { timeout: 15000 });
  await page.evaluate(() => {
    [...document.querySelectorAll('.page button')].find((b) => b.textContent.includes('刪除這個景點')).click();
  });
  await page.waitForSelector('.del-warn', { timeout: 8000 });
  const warn = await page.evaluate(() => ({
    text: document.querySelector('.modal-card').innerText.replace(/\s+/g, ' '),
    actions: [...document.querySelectorAll('.modal-actions .btn')].map((b) => b.textContent.trim()),
  }));
  // v1.74：香草菲菲是植物博物館，不在策展資料庫裡 → 0 個任務，所以這裡走的是
  // 「還沒有任務或照片」那句。兩條路都要驗，不然改壞任何一句都不會紅。
  const qCount = await page.evaluate(async (sid) => (await import('./js/store.js')).questsOf(sid).length, ids.sid);
  yes(qCount === 0, `前置：這個景點目前 0 個任務（${qCount}）`);
  yes(/還沒有任務/.test(warn.text), `0 任務時照實說：「${warn.text.slice(0, 60)}…」`);
  yes(warn.actions.some((t) => /刪掉/.test(t)), '照樣刪得掉');
  // 有任務時要講清楚會連帶刪掉幾個（自己加一個任務，走使用者的真實資料形狀）
  await page.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => /再想想|不要/.test(b.textContent)).click());
  await sleep(300);
  await page.evaluate(async (sid) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const sp = s.getRaw(sid);
    await s.put({ id: uuid(), type: 'quest', tripId: sp.tripId, spotId: sid, title: '自己加的任務', hint: '', kind: 'custom', source: 'custom', order: 0, refImage: null });
  }, ids.sid);
  // 要真的重新載入：同一個 hash 再 goto 一次不會重繪，刪除對話框用的還是第一次渲染時
  // 算好的任務數（閉包），加了任務也看不到。
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/spot/${ids.sid}`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.page.form', { timeout: 15000 });
  const q2Count = await page.evaluate(async (sid) => (await import('./js/store.js')).questsOf(sid).length, ids.sid);
  yes(q2Count === 1, `前置：現在這個景點有 1 個任務（${q2Count}）`);
  await page.evaluate(() => {
    [...document.querySelectorAll('.page button')].find((b) => b.textContent.includes('刪除這個景點')).click();
  });
  await page.waitForSelector('.del-warn', { timeout: 8000 });
  const warn2 = await page.evaluate(() => document.querySelector('.modal-card').innerText.replace(/\s+/g, ' '));
  yes(/個拍照任務/.test(warn2), `有任務時說明會連帶刪掉幾個：「${warn2.slice(0, 60)}…」`);
  yes(/救不回來/.test(warn2), '講明救不回來');
  yes(warn.actions.some((t) => /再想想|不要/.test(t)), `有明確的退出選項：${warn.actions.join(' / ')}`);
  await page.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => /再想想|不要/.test(b.textContent)).click());
  await sleep(400);
  const stillThere = await page.evaluate(async (sid) => !!(await import('./js/store.js')).getRaw(sid), ids.sid);
  yes(stillThere, '按「再想想」不會刪掉');

  // 第 1 項：真的刪掉之後要留在「調整每天的行程」
  await page.evaluate(() => {
    [...document.querySelectorAll('.page button')].find((b) => b.textContent.includes('刪除這個景點')).click();
  });
  await page.waitForSelector('.del-warn', { timeout: 8000 });
  await page.evaluate(() => [...document.querySelectorAll('.modal-actions .btn')].find((b) => /刪掉/.test(b.textContent)).click());
  await page.waitForFunction(() => !location.hash.includes('/spot/'), { timeout: 15000 });
  await sleep(900);
  const landed = await page.evaluate(() => ({ hash: location.hash, hasPlan: !!document.querySelector('.plan-row') }));
  yes(/\/plan$/.test(landed.hash) && landed.hasPlan,
    `刪除後留在「調整每天的行程」（${landed.hash}）`, JSON.stringify(landed));
  // remove() 是留墓碑（getRaw 仍讀得到），要用 get() 判斷還在不在
  const gone = await page.evaluate(async (sid) => !(await import('./js/store.js')).get(sid), ids.sid);
  yes(gone, '景點真的刪掉了');

  // ---------- 7. 點一站的面板：改時間、搬到別天、釘住、刪除（2026-12-24） ----------
  console.log('\n— 點一站的面板 —');
  await openPlan();
  const spotsNow = () => page.evaluate(async (tid) => (await import('./js/store.js')).spotsOf(tid).map((s) => ({ id: s.id, name: s.name, day: s.day || 1, startMin: s.startMin ?? null, stayMin: s.stayMin ?? null, pinned: !!s.pinned })), ids.tid);
  const openRow = async (id) => { const r = await userClick(page, await page.$(`.plan-row[data-id="${id}"] .plan-main`), '那一站'); if (!r.ok) throw new Error(r.why); await page.waitForSelector('.stop-sheet', { timeout: 8000 }); };
  const setSheet = (o) => page.evaluate((o) => { for (const [sel, v] of Object.entries(o)) { const e = document.querySelector('.stop-sheet ' + sel); e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); } }, o);
  let list = await spotsNow();
  const me = list.filter((s) => s.day === 1)[1], day2 = list.filter((s) => s.day === 2), firstTimed = day2.find((s) => s.startMin != null);
  await openRow(me.id);
  const sheet = await page.evaluate(() => ({ head: document.querySelector('.stop-sheet .fs-sheet-t').textContent, day: document.querySelector('.stop-day').value, days: document.querySelectorAll('.stop-day option').length, note: document.querySelector('.stop-note').hidden,
    bottom: Math.round(document.querySelector('.stop-save').getBoundingClientRect().bottom), vh: innerHeight }));
  yes(sheet.head.includes(me.name) && sheet.day === '1' && sheet.days === 3 && sheet.note && sheet.bottom <= sheet.vh, `前置：面板是「${sheet.head.trim()}」、哪一天選在第 ${sheet.day} 天（可以選 ${sheet.days} 天）、「儲存」看得到`);
  await setSheet({ '.stop-day': '2', '.stop-time': '00:05' });
  const say = await page.evaluate(() => document.querySelector('.stop-note').textContent);
  eq(say, `會排在第 2 天的「${firstTimed.name}」前面`, '選了第 2 天、00:05：存之前先寫會排在哪');
  yes((await spotsNow()).find((s) => s.id === me.id).day === 1, '還沒按儲存：什麼都沒寫');
  await clickText(page, '.stop-sheet .stop-save', '儲存'); await sleep(700);
  list = await spotsNow();
  const d2 = list.filter((s) => s.day === 2), iMe = d2.findIndex((s) => s.id === me.id), iNext = d2.findIndex((s) => s.id === firstTimed.id);
  yes(iMe >= 0 && iNext === iMe + 1 && d2[iMe].startMin === 5 && d2.length === day2.length + 1, `按儲存：搬到第 2 天、排在「${firstTimed.name}」正前面、時間 00:05（第 ${iMe + 1} 位，那天 ${day2.length} → ${d2.length} 站）`);
  const undone = await page.evaluate(() => ({ open: !!document.querySelector('.stop-sheet'), toast: document.querySelector('#toast')?.textContent || '' }));
  yes(!undone.open && undone.toast.includes('已搬到第 2 天'), `面板收起來、講了一聲（「${undone.toast}」）`);
  // 取消不寫；Escape、點旁邊都收得掉
  const last = list.filter((s) => s.day === 1)[2];
  await openRow(last.id); await setSheet({ '.stop-day': '3' }); await clickText(page, '.stop-sheet .fs-sheet-x', '取消');
  const c1 = await page.evaluate(() => !document.querySelector('.stop-sheet'));
  await openRow(last.id); await page.keyboard.press('Escape'); const c2 = await page.evaluate(() => !document.querySelector('.stop-sheet'));
  await openRow(last.id); await page.mouse.click(195, 90); await sleep(200); const c3 = await page.evaluate(() => !document.querySelector('.stop-sheet'));
  yes(c1 && c2 && c3 && (await spotsNow()).find((s) => s.id === last.id).day === 1, `「取消」、Escape、點面板外面都收得掉（${c1}、${c2}、${c3}），改到一半的不會寫進去`);
  // 只改停留：順序不動
  const seq = (l) => l.filter((s) => s.day === 1).map((s) => s.id).join();
  const seq0 = seq(await spotsNow());
  await openRow(last.id); await setSheet({ '.stop-stay': '120' }); await clickText(page, '.stop-sheet .stop-save', '儲存'); await sleep(600);
  await page.evaluate(() => { for (const b of document.querySelectorAll('.modal-overlay .btn')) if (/先不要|不用|取消|維持/.test(b.textContent)) { b.click(); break; } }); await sleep(300);
  const st = await spotsNow();
  yes(st.find((s) => s.id === last.id).stayMin === 120 && seq(st) === seq0, '只改停留多久：存成 120 分，那天的順序不動');
  // 釘住：面板那一顆是開關；釘住的那一站名字右邊有 📌
  await openRow(last.id); await clickText(page, '.stop-acts .th-q', '釘住'); await sleep(500);
  const pinned = await page.evaluate((id) => !!document.querySelector(`.plan-row[data-id="${id}"] .plan-pinned`), last.id);
  await openRow(last.id);
  const on = await page.evaluate(() => { const b = [...document.querySelectorAll('.stop-acts .th-q')].find((x) => x.textContent.includes('已釘住')); return b ? b.getAttribute('aria-pressed') : null; });
  yes((await spotsNow()).find((s) => s.id === last.id).pinned && pinned && on === 'true', `「釘住」按了就釘住：名字右邊出現 📌、再打開寫「已釘住」（${pinned}、${on}）`);
  // 刪除：先講清楚，按了才刪；那一站不見、頁面還在這裡
  await clickText(page, '.stop-sheet .stop-del', '刪除');
  await page.waitForSelector('.del-warn', { timeout: 8000 });
  await clickText(page, '.modal-actions .btn', '刪掉'); await sleep(900);
  const del = await page.evaluate((id) => ({ row: !!document.querySelector(`.plan-row[data-id="${id}"]`), sheet: !!document.querySelector('.stop-sheet'), plan: /\/plan$/.test(location.hash) }), last.id);
  yes(!del.row && !del.sheet && del.plan && !(await spotsNow()).some((s) => s.id === last.id), `面板裡的「刪除」：問過才刪，刪完留在調整行程（${JSON.stringify(del)}）`);

  // ---------- 8. 上面那一排日期、停在原位（2026-12-24） ----------
  console.log('\n— 日期列、停在原位 —');
  const where = () => page.evaluate(() => { const s = document.querySelector('.plan-page .daystrip'), y = s ? s.getBoundingClientRect().bottom : 0;
    const d = [...document.querySelectorAll('.plan-divider')].map((e) => ({ day: e.dataset.day, off: Math.round(e.getBoundingClientRect().top - y) }));
    return { cells: s ? s.querySelectorAll('.ds-day').length : 0, on: s?.querySelector('.ds-day.on')?.dataset.day || '', d, stick: s ? Math.round(s.getBoundingClientRect().top - document.getElementById('topbar').getBoundingClientRect().bottom) : null }; });
  await openPlan();
  let w = await where();
  yes(w.cells === 3 && w.on === '1', `上面一排三天、一打開在第 1 天（${w.cells} 格、亮第 ${w.on} 天）`);
  await clickText(page, '.plan-page .ds-day', '第 3 天'); await sleep(1300);
  w = await where();
  const off3 = w.d.find((x) => x.day === '3').off;
  yes(w.on === '3' && off3 >= -2 && off3 <= 60 && Math.abs(w.stick) <= 1, `點「第 3 天」：直接到第 3 天（標題在日期列下面 ${off3}px），日期列黏在標題列下面（差 ${w.stick}px）`);
  await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('.plan-row', { timeout: 20000 }); await sleep(900);
  w = await where();
  yes(w.on === '3', `重新打開：還停在剛剛看的第 ${w.on} 天，不回到第 1 天`);
  await page.goto('about:blank'); await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan?day=2`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-row', { timeout: 20000 }); await sleep(900);
  w = await where();
  yes(w.on === '2', `網址指定第 2 天（主頁「還沒排景點」按「去排」走的）：停在第 ${w.on} 天`);
  // 直接按在看到的位置：userClick 會先把要按的捲到畫面中間，等於把整頁推一截（使用者不會這樣），這一段量的就是捲動位置
  const tapAt = async (sel) => {
    const at = await page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await page.touchscreen.tap(at.x, at.y);
  };
  const finish = async () => {
    await tapAt('#topActionBtn');
    await page.waitForFunction(() => /\/itinerary$/.test(location.hash) && document.querySelector('.itin-page .itin-day.open'), { timeout: 15000 });
    return page.evaluate(() => document.querySelector('.itin-page .itin-day.open').dataset.day);
  };
  // 沒有捲動就按「完成」：行程分頁也停在第 2 天（2026-12-24 之前停在上次看的那天）
  const fin2 = await finish();
  yes(fin2 === '2', `從「去排」進來、沒捲動就按「✓ 完成」：行程分頁停在第 ${fin2} 天`);
  await page.goto('about:blank'); await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan?day=2`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-row', { timeout: 20000 }); await sleep(900);
  // 換到第 3 天、進「更多設定」再返回：那一站還在原來的高度、上面亮的也還是第 3 天（不是網址上的第 2 天）
  await clickText(page, '.plan-page .ds-day', '第 3 天'); await sleep(1200);
  const mid = await page.evaluate(() => { let e = document.querySelector('.plan-divider[data-day="3"]'); while (e && !e.classList.contains('plan-row')) e = e.nextElementSibling; return e.dataset.id; });
  const yOf = () => page.evaluate((id) => Math.round(document.querySelector(`.plan-row[data-id="${id}"]`)?.getBoundingClientRect().top ?? -9999), mid);
  const y0 = await yOf();
  await tapAt(`.plan-row[data-id="${mid}"] .plan-main`);
  await page.waitForSelector('.stop-sheet', { timeout: 8000 });
  await clickText(page, '.stop-acts .th-q', '更多設定');
  await page.waitForFunction(() => /\/spot\//.test(location.hash) && document.querySelector('.page.form'), { timeout: 15000 });
  const gone2 = await page.evaluate(() => !document.querySelector('.stop-sheet'));
  await userClick(page, await page.$('#backBtn'), '返回鍵');
  await page.waitForFunction(() => /\/plan/.test(location.hash) && document.querySelector('.plan-row'), { timeout: 15000 }); await sleep(1300);
  const y1 = await yOf(), on1 = (await where()).on;
  yes(gone2 && Math.abs(y1 - y0) <= 6 && on1 === '3', `「更多設定」進去再返回：剛剛那一站停在原位（${y0} → ${y1}px）、上面亮的是第 ${on1} 天，面板換頁就收起來（${gone2}）`);
  // 完成在右上角：回行程分頁、看到的是剛剛在排的那一天
  await clickText(page, '.plan-page .ds-day', '第 3 天'); await sleep(1200);
  const fin = await finish();
  yes(fin === '3', `右上角「✓ 完成」：回行程分頁、停在剛剛在排的第 ${fin} 天`);

  // ---------- 9. 右下角那一站的 ▼ 按得到（2026-12-24：SOS 鈕會蓋住它，這一頁不放） ----------
  console.log('\n— 右下角的 ▼ —');
  const fab = await page.evaluate(() => { const r = document.getElementById('sosFab').getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width }; });
  yes(fab.w >= 44 && fab.y > 422, `前置：行程分頁右下角有 SOS 鈕（${Math.round(fab.w)}px、在 y=${Math.round(fab.y)}）`);
  await openPlan();
  // 把第 2 天第 3 站的 ▼ 捲到 SOS 在別頁的那個位置，照看到的位置按下去（第 1 天前幾站在最上面，捲不到那麼低）
  const downId = (await spotsNow()).filter((s) => s.day === 2)[2].id;
  const spotAt = await page.evaluate(async (id, cy) => {
    const b = document.querySelector(`.plan-row[data-id="${id}"] .plan-arrow[aria-label="往後移"]`), r = b.getBoundingClientRect();
    window.scrollBy(0, r.top + r.height / 2 - cy);
    await new Promise((f) => setTimeout(f, 300));
    const q = b.getBoundingClientRect(), x = q.left + q.width / 2, y = q.top + q.height / 2, top = document.elementFromPoint(x, y);
    return { x, y, l: q.left, r: q.right, t: q.top, b: q.bottom, hit: b.contains(top), top: top ? top.id || top.className : '', sos: document.getElementById('sosFab').offsetWidth };
  }, downId, (fab.y + fab.b) / 2);
  yes(spotAt.r > fab.x && spotAt.l < fab.r && spotAt.b > fab.y && spotAt.t < fab.b, `前置：▼ 真的在 SOS 平常的位置（▼ ${Math.round(spotAt.l)}～${Math.round(spotAt.r)}、SOS ${Math.round(fab.x)}～${Math.round(fab.r)}）`);
  yes(spotAt.sos === 0 && spotAt.hit, `調整行程這一頁沒有 SOS 鈕，▼ 上面沒有東西蓋著（最上層是「${spotAt.top}」）`);
  const pos0 = (await spotsNow()).filter((s) => s.day === 2).findIndex((s) => s.id === downId);
  await page.touchscreen.tap(spotAt.x, spotAt.y); await sleep(700);
  const pos1 = (await spotsNow()).filter((s) => s.day === 2).findIndex((s) => s.id === downId);
  yes(pos1 === pos0 + 1 && await page.evaluate(() => /\/plan$/.test(location.hash)), `按下去：那一站往後移一位（第 ${pos0 + 1} → 第 ${pos1 + 1} 位），沒有跑去求助頁`);

  console.log('\n' + M.summary());
  console.log('\n行程調整與景點設定測試結束');
} catch (e) {
  fail('例外：' + (e && e.stack || e));
} finally {
  await browser.close();
  web.kill();
}
console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
