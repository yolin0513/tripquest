// 同一天景點順序（order）的號碼不連續或相同時，排序與移動要照畫面上的順序（npm run ordertest）
//
// 起因（2026-12-10 簡化排行程投票，代理 2、3 實測讀程式）：
//   · 兩台手機各自加景點，會出現同一天兩站 order 相同；刪過景點會留下空號。
//   · 調整行程的 ▲▼ 原本只把這兩站改成 i、j，其他站的舊號比它們大或相同時，移完順序不是使用者按的那樣。
//   · 行程檢查「把這兩站的順序對調」原本是互換兩站的 order —— 兩站同號時互換等於沒動。
//   · 找景點加入時 order 用「那天有幾筆」，有空號時會跟最後一站同號。
// 全部從真實入口進去（調整行程頁的 ▲、檢查的「這樣改」、找景點的手動輸入），斷言看存進去的資料。

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5799;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1400);

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
let pass = 0;
const ok = (m) => { pass++; console.log('✓ ' + m); };
const fail = (m, x) => { console.error('✗ ' + m + (x ? '\n   ' + x : '')); process.exitCode = 1; };
const yes = (c, m, x) => (c ? ok(m) : fail(m, x));

const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
page.on('pageerror', (e) => { console.log('  [pageerror]', e.message); process.exitCode = 1; });
// 不打真網路（OSRM、Nominatim）：對調順序後檢查會重算車程，打真的 OSRM 時快慢不定（曾經等超過 20 秒）。
// 擋掉之後 App 走自己的退路（直線估算），本測試只驗順序、不驗車程。
const outside = [];
await page.setRequestInterception(true);
page.on('request', (r) => {
  const u = new URL(r.url());
  if (u.hostname === 'localhost') r.continue(); else { outside.push(u.hostname); r.abort(); }
});

const namesOfDay = (tid, d) => page.evaluate(async (tid, d) => {
  const s = await import('./js/store.js');
  return s.spotsOf(tid).filter((x) => (x.day || 1) === d).map((x) => x.name);
}, tid, d);

try {
  await page.goto(`http://localhost:${WEB}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');

  const ids = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: uuid(), type: 'member', groupId: gid, displayName: '我' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '順序測試', region: '宜蘭',
      startDate: '2026-10-01', endDate: '2026-10-03', allowWiki: false });
    const T0 = Date.now() - 100000;
    const mk = async (name, day, order, k, extra = {}) => {
      const id = uuid();
      await s.put({ id, type: 'spot', tripId: tid, name, emoji: '📍', day, order, createdAt: T0 + k * 1000,
        lat: 24.6 + k * 0.01, lng: 121.7, ...extra });
      return id;
    };
    // 第 1 天：三站同號（兩台手機各加、或舊資料），建立順序 甲 < 乙 < 丙
    await mk('甲站', 1, 3, 1); await mk('乙站', 1, 3, 2); await mk('丙站', 1, 3, 3);
    // 第 2 天：同號、時間顛倒（先建的訂 13:00、後建的訂 10:00）→ 檢查會建議對調
    await mk('午餐店', 2, 0, 4, { startMin: 13 * 60, stayMin: 60 });
    await mk('早上景點', 2, 0, 5, { startMin: 10 * 60, stayMin: 60 });
    // 第 3 天：有空號（0、2）
    await mk('第一站', 3, 0, 6); await mk('最後一站', 3, 2, 7);
    return { tid };
  });

  // ---------- O1：▲ 在同號的一天 ----------
  console.log('\n— O1 調整行程的 ▲，三站同號 —');
  const d1 = await namesOfDay(ids.tid, 1);
  yes(d1.join('、') === '甲站、乙站、丙站', `前置：第 1 天依建立時間排成 ${d1.join('、')}（三站都是 order 3）`);
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.plan-row .plan-arrow');
  const clicked = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.plan-row')].find((r) => r.querySelector('.plan-name')?.textContent.includes('丙站'));
    const b = row && row.querySelector('.plan-arrow[aria-label="往前移"]');
    if (!b || b.disabled) return false;
    b.scrollIntoView({ block: 'center' }); b.click(); return true;
  });
  yes(clicked, '（前置）丙站那一列有一顆可以按的「往前移」');
  let after1 = [];
  for (const t = Date.now(); Date.now() - t < 5000;) { after1 = await namesOfDay(ids.tid, 1); if (after1[2] !== '丙站') break; await sleep(100); }
  yes(after1.join('、') === '甲站、丙站、乙站', `O1 丙站往前移一格 → 甲站、丙站、乙站（實得 ${after1.join('、')}）`);
  const ord1 = await page.evaluate(async (tid) => (await import('./js/store.js')).spotsOf(tid).filter((x) => x.day === 1).map((x) => x.order), ids.tid);
  yes(ord1.join(',') === '0,1,2', `O1 那天重新編成 0,1,2（實得 ${ord1.join(',')}）`);

  // ---------- O2：檢查「對調」在同號的兩站 ----------
  console.log('\n— O2 行程檢查的「把這兩站的順序對調」，兩站同號 —');
  const d2 = await namesOfDay(ids.tid, 2);
  yes(d2.join('、') === '午餐店、早上景點', `前置：第 2 天排成 ${d2.join('、')}（兩站都是 order 0、時間顛倒）`);
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/plan`, { waitUntil: 'networkidle0' });
  await page.waitForFunction(() => document.querySelector('.pd-check[data-day="2"]'), { timeout: 20000 });
  await page.evaluate(() => document.querySelector('.pd-check[data-day="2"]').click());
  await page.waitForSelector('.chk-item', { timeout: 15000 });
  const item = await page.evaluate(() => [...document.querySelectorAll('.chk-item')].map((n) => n.querySelector('.chk-a')?.textContent.trim() || ''));
  yes(item.some((a) => a.includes('對調')), `（前置）檢查列出「對調」那一條（${item.join('／')}）`);
  await page.evaluate(() => {
    const n = [...document.querySelectorAll('.chk-item')].find((x) => x.querySelector('.chk-a')?.textContent.includes('對調'));
    [...n.querySelectorAll('.btn')].find((b) => b.textContent.includes('這樣改')).click();
  });
  let after2 = [];
  for (const t = Date.now(); Date.now() - t < 5000;) { after2 = await namesOfDay(ids.tid, 2); if (after2[0] !== '午餐店') break; await sleep(100); }
  yes(after2.join('、') === '早上景點、午餐店', `O2 按「這樣改」→ 早上景點、午餐店（實得 ${after2.join('、')}）`);
  // 復原只還原這一次改到的號碼
  await page.waitForFunction(() => [...document.querySelectorAll('.chk-item.done .btn')].some((b) => b.textContent.includes("復原")), { timeout: 20000 });
  await page.evaluate(() => [...document.querySelectorAll('.chk-item.done .btn')].find((b) => b.textContent.includes('復原')).click());
  let back2 = [];
  for (const t = Date.now(); Date.now() - t < 5000;) { back2 = await namesOfDay(ids.tid, 2); if (back2[0] === '午餐店') break; await sleep(100); }
  yes(back2.join('、') === '午餐店、早上景點', `O2 按「復原」→ 回到 午餐店、早上景點（實得 ${back2.join('、')}）`);
  await page.evaluate(() => document.querySelector('.modal-actions .btn')?.click());

  // ---------- O3：找景點加入，那天有空號 ----------
  console.log('\n— O3 找景點的手動輸入，那天有空號 —');
  await page.goto('about:blank');
  await page.goto(`http://localhost:${WEB}/#/trip/${ids.tid}/findspot?day=3`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.fs-bar input');
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('手動輸入地點')).click());
  await page.waitForSelector('.fs-manual input');
  await page.type('.fs-manual input', '新加的店');
  await page.evaluate(() => [...document.querySelectorAll('.fs-manual .btn')].find((b) => b.textContent.includes('加入')).click());
  let o3 = null;
  for (const t = Date.now(); Date.now() - t < 8000;) {
    o3 = await page.evaluate(async (tid) => {
      const s = await import('./js/store.js');
      const d = s.spotsOf(tid).filter((x) => x.day === 3);
      const n = d.find((x) => x.name === '新加的店');
      return n ? { order: n.order, others: d.filter((x) => x !== n).map((x) => x.order), names: d.map((x) => x.name) } : null;
    }, ids.tid);
    if (o3) break; await sleep(150);
  }
  yes(!!o3, '（前置）手動輸入真的加進第 3 天');
  yes(o3 && o3.order === 3 && !o3.others.includes(o3.order),
    `O3 新的一站 order＝那天最大值＋1＝3，不跟別站同號（實得 ${o3 && o3.order}，其他 ${o3 && o3.others.join(',')}）`);

  // ---------- O4：分享文字的純函式，同號照建立時間 ----------
  console.log('\n— O4 digestFrom 同號照建立時間 —');
  const dg = await page.evaluate(async () => {
    const { digestFrom } = await import('./js/aicontent.js');
    const list = [
      { id: 'b', name: '後建', day: 1, order: 0, createdAt: 2000 },
      { id: 'a', name: '先建', day: 1, order: 0, createdAt: 1000 },
    ];
    return digestFrom({ title: 't' }, list).days[0].spots;
  });
  yes(dg.join('、') === '先建、後建', `O4 傳進來的順序是 後建、先建（同號）→ 輸出 先建、後建（實得 ${dg.join('、')}）`);
  // O5 邀請摘要（js/invite.js，Worker 與 LAN server 共用；v1.104 跟著 Worker 一起部署才收掉）：同號比建立時間
  const iv = await page.evaluate(async () => {
    const { inviteSummary } = await import('./js/invite.js');
    const recs = [
      { id: 'tO5', type: 'trip', title: 't' },
      { id: 'b', type: 'spot', tripId: 'tO5', name: '後建', day: 1, order: 0, createdAt: 2000 },
      { id: 'a', type: 'spot', tripId: 'tO5', name: '先建', day: 1, order: 0, createdAt: 1000 },
    ];
    return inviteSummary(recs).preview.map((x) => x.n);
  });
  yes(iv.join('、') === '先建、後建', `O5 邀請摘要：同一天同號 → 先建的排前面（實得 ${iv.join('、')}）`);
  console.log(`  （擋掉的對外請求 ${outside.length} 個：${[...new Set(outside)].join('、') || '無'}）`);
} catch (e) {
  fail('測試本身出錯', e && e.stack);
} finally {
  await browser.close();
  web.kill();
}
console.log(`\n${pass} 項通過${process.exitCode ? '（有紅）' : ''}`);
