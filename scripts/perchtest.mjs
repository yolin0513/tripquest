// 扣在按鈕／卡片上緣的吉祥物（點陣圖版，js/perch.js；v1.137.0）的測試（npm run perchtest；在 test:chain 裡）。
// 涵蓋的程式：js/perch.js js/views/flights.js js/views/stays.js js/views/buy.js js/views/quest.js js/views/weather.js js/views/memories.js
//   js/views/badges.js js/views/nearby.js js/views/join.js js/share.js sw.js css/style.css
// PC0 表、檔案、離線清單三邊一致（合成樣本當對照）；PC1～PC8 每一頁真的走到、牠在宿主上緣、圖載得到、不壓字不出界；
// PC9 同步重畫清單時牠不會被重掛；PC10 打開表單時跟著按鈕藏起來；PC11 圖載不到就整個拿掉；PC12 壞掉的邀請不露英文；PC13 回顧頁的分隔線是直的；PC14 牠整隻都在宿主的左右邊界裡（不懸空）。
// peektest 只數 svg.gl-peek，看不到這幾張（img）——所以另外寫這一支。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let pass = 0, fail = 0;
const yes = (c, m, x) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (x ? '｜' + x : '')); } };

// ---------- PC0 表 ↔ 檔案 ↔ 離線清單 ----------
// 少列一張，離線就少一隻；多列一張不存在的，Service Worker 預快取整個失敗、新版裝不起來；比例不對牠會被拉扁
const pngSize = (b) => (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null);
function perchCheck(table, shell, read) {
  const P = [];
  const want = Object.values(table).map((x) => x.src);
  if (new Set(want).size !== want.length) P.push('兩筆用同一張圖');
  for (const u of want) if (!shell.includes(u)) P.push(`${u} 不在離線清單`);
  for (const u of shell) if (!want.includes(u)) P.push(`離線清單多了 ${u}`);
  for (const [k, x] of Object.entries(table)) {
    let b = null;
    try { b = read(x.src); } catch { b = null; }
    const s = b && pngSize(b);
    if (!s) { P.push(`${k} 讀不到 PNG`); continue; }
    if (b.length > 40 * 1024) P.push(`${k} 超過 40 KB`);
    if (Math.abs(s.w / s.h - x.w / x.h) > 0.02) P.push(`${k} 比例不符`);
    if (s.w < x.w * 2) P.push(`${k} 解析度不到兩倍`);
  }
  return P;
}
const perchSrc = fs.readFileSync(path.join(ROOT, 'js/perch.js'), 'utf8');
const PERCH = {};
for (const m of perchSrc.matchAll(/^ {2}(\w+): \{ src: '([^']+)', w: (\d+), h: (\d+), sink: (\d+) \}/gm)) PERCH[m[1]] = { src: m[2], w: +m[3], h: +m[4], sink: +m[5] };
{
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const shell = [...sw.matchAll(/^ {2}'(\.\/media\/perch\/[^']+)',/gm)].map((m) => m[1]);
  const P = perchCheck(PERCH, shell, (u) => fs.readFileSync(path.join(ROOT, u)));
  yes(Object.keys(PERCH).length === 8 && shell.length === 8 && !P.length, `PC0 表 ${Object.keys(PERCH).length} 張、離線清單 ${shell.length} 張，檔案都在、比例相符`, P.join('；'));
  const png = (w, h, n = 60) => { const b = Buffer.alloc(n); b.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  const T = { a: { src: './media/perch/a.png', w: 10, h: 10 } }, S = ['./media/perch/a.png'];
  const ctl = [
    ['原樣', perchCheck(T, S, () => png(20, 20)), ''],
    ['離線清單少一張', perchCheck(T, [], () => png(20, 20)), '不在離線清單'],
    ['離線清單多一張', perchCheck(T, [...S, './media/perch/b.png'], () => png(20, 20)), '離線清單多了'],
    ['檔案不在', perchCheck(T, S, () => { throw new Error('x'); }), '讀不到 PNG'],
    ['不是 PNG', perchCheck(T, S, () => Buffer.alloc(60)), '讀不到 PNG'],
    ['太大', perchCheck(T, S, () => png(20, 20, 41 * 1024)), '超過 40 KB'],
    ['拉扁', perchCheck(T, S, () => png(20, 30)), '比例不符'],
    ['太糊', perchCheck(T, S, () => png(10, 10)), '解析度不到兩倍'],
    ['兩筆同圖', perchCheck({ a: T.a, b: T.a }, S, () => png(20, 20)), '兩筆用同一張圖'],
  ];
  const bad = ctl.filter(([, got, exp]) => (exp ? !(got.length === 1 && got[0].includes(exp)) : got.length !== 0));
  yes(!bad.length, `PC0 對照組：${ctl.length} 種合成樣本各自只報自己那一種`, bad.map(([n, g]) => `${n}→${g.join('、') || '沒報'}`).join('；'));
}

// ---------- 畫面 ----------
const PORT = 5837, BASE = `http://localhost:${PORT}`;
const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
try {
  const open = async (width = 390, blockArt = false) => {
    const ctx = await browser.createBrowserContext();
    const page = await ctx.newPage();
    await page.setViewport({ width, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await page.setBypassServiceWorker(true);
    page.on('pageerror', (e) => { fail++; console.log('✗ pageerror ' + e.message); });
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const u = r.url();
      if (blockArt && u.includes('/media/perch/')) return r.respond({ status: 404, body: '' }).catch(() => {});
      return (u.startsWith(BASE) || /^(data|blob):/.test(u) ? r.continue() : r.respond({ status: 503, body: '' })).catch(() => {});
    });
    await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
    // 合成資料：一趟已經結束、有一個任務的旅程
    const S = await page.evaluate(async () => {
      (await import('./js/sync.js')).setConfig({ mode: 'local', url: '' });
      const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
      const g = uuid(), t = uuid(), sp = uuid(), q = uuid(), m = uuid(), m2 = uuid();
      await s.put({ id: g, type: 'group', name: '範例' });
      await s.put({ id: m, type: 'member', groupId: g, displayName: '甲' });
      await s.put({ id: m2, type: 'member', groupId: g, displayName: '乙' });
      await s.put({ id: t, type: 'trip', groupId: g, title: '範例小旅行', region: '範例', startDate: '2024-03-01', endDate: '2024-03-02' });
      await s.put({ id: sp, type: 'spot', tripId: t, name: '甲・車站', emoji: '📍', day: 1, order: 0, lat: 25.04, lng: 121.5 });
      await s.put({ id: q, type: 'quest', tripId: t, spotId: sp, title: '拍下站牌', kind: 'thing', order: 0 });
      return { t, q };
    });
    return { ctx, page, S };
  };
  const at = async (page, hash, sel) => {
    await page.evaluate((h) => { location.hash = h; }, hash);
    return page.waitForSelector(sel, { timeout: 15000 }).then(() => true, () => false);
  };
  // 量一隻：腳（手掌垂下的那幾 px 以上）對在宿主上緣、左右不出畫面、上面不壓到任何有字的東西、不壓到頁首
  const probe = (page, name) => page.evaluate(async (name) => {
    const el = document.querySelector(`.page .perch[data-perch="${name}"]`);
    if (!el) return null;
    if (!el.complete) await new Promise((r) => { el.onload = el.onerror = r; setTimeout(r, 4000); });
    const host = el.parentElement;
    host.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const sink = parseFloat(el.style.getPropertyValue('--pk-sink'));
    const hit = [];
    const w = document.createTreeWalker(document.querySelector('.page'), NodeFilter.SHOW_TEXT);
    let n, seen = 0;
    while ((n = w.nextNode())) {
      if (!n.textContent.trim()) continue;
      const g = document.createRange(); g.selectNodeContents(n);
      for (const b of g.getClientRects()) {
        if (b.width < 1 || b.height < 1) continue;
        seen++;
        if (b.left < r.right - 2 && b.right > r.left + 2 && b.top < r.bottom - 2 && b.bottom > r.top + 2) hit.push(n.textContent.trim().slice(0, 12));
      }
    }
    return { natural: el.naturalWidth, shown: r.width > 0, gap: +(r.bottom - hr.top - sink).toFixed(1), left: r.left, right: innerWidth - r.right, inL: +(r.left - hr.left).toFixed(1), inR: +(hr.right - r.right).toFixed(1), seen, hit,
      count: document.querySelectorAll('.page .gl-peek').length, alt: el.alt, aria: el.getAttribute('aria-hidden'),
      over: document.documentElement.scrollWidth - innerWidth };
  }, name);
  const good = (r) => !!r && r.natural > 0 && r.shown && Math.abs(r.gap) <= 3 && r.left >= 0 && r.right >= 0 && r.seen > 0 && !r.hit.length && r.count === 1 && r.alt === '' && r.aria === 'true' && r.over <= 0;

  for (const width of [390, 320]) {
    const { ctx, page, S } = await open(width);
    const T = `#/trip/${S.t}`;
    const PAGES = [
      ['PC1', '航班', 'ticket', `${T}/flights`], ['PC2', '住宿', 'key', `${T}/stays`], ['PC3', '待買清單', 'basket', `${T}/buy`],
      ['PC4', '任務詳情', 'camera', `#/quest/${S.q}`], ['PC5', '天氣查不到', 'umbrella', `${T}/weather`], ['PC6', '回顧與成就', 'clapper', `${T}/memories`],
      ['PC7', '成就徽章', 'medal', `${T}/badges`], ['PC8', '找附近查不到', 'lens', `${T}/nearby`],
    ];
    for (const [id, name, kind, hash] of PAGES) {
      // 找附近：先等清單畫出來；無頭瀏覽器沒有定位，選這一站當中心才會真的去查（外站 503 → 查不到那一頁）
      if (kind === 'lens') {
        await at(page, hash, '.page select');
        await page.evaluate(() => { const s = document.querySelector('.page select'); const o = [...s.options].find((x) => x.textContent.includes('車站')); if (o) { s.value = o.value; s.dispatchEvent(new Event('change', { bubbles: true })); } });
      }
      const ok = kind === 'lens' ? await page.waitForSelector(`.perch[data-perch="${kind}"]`, { timeout: 40000 }).then(() => true, () => false) : await at(page, hash, `.perch[data-perch="${kind}"]`);
      await sleep(300);
      const r = ok ? await probe(page, kind) : null;
      // 兩個「位置量起來都對、看起來卻不對」的情形，各自多量一件事
      if (kind === 'basket') {
        const y = await page.evaluate(() => [document.querySelector('.buy-input'), document.querySelector('.buy-add')].map((e) => Math.round(e.getBoundingClientRect().top)));
        yes(Math.abs(y[0] - y[1]) <= 1, `PC3b 待買（${width} 寬）：輸入框跟按鈕上緣齊（沒有只推按鈕）`, y.join('、'));
      }
      if (kind === 'camera') {
        const see = await page.evaluate(() => { const e = document.querySelector('.perch[data-perch="camera"]'), b = e.getBoundingClientRect(); return document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === e; });
        yes(see, `PC4b 任務詳情（${width} 寬）：牠的中心點真的看得到（沒被大圖裁掉）`);
      }
      if (kind === 'clapper') {
        const rad = await page.$$eval('.info-block .people-row', (l) => l.map((e) => getComputedStyle(e).borderTopLeftRadius));
        yes(rad.length === 2 && rad.every((x) => x === '0px'), `PC13 回顧頁「大家的表現」（${width} 寬）：兩列、分隔線是直的`, rad.join('、'));
      }
      yes(!!r && r.inL >= 4 && r.inR >= 4, `PC14 ${name}（${width} 寬）：牠左右都在按鈕／卡片裡、沒有懸空`, r ? `左 ${r.inL}、右 ${r.inR}` : '沒出現');
      yes(good(r), `${id} ${name}（${width} 寬）：牠扣在上緣、圖載得到、不壓字、不出界、整頁一隻`, JSON.stringify(r));
    }
    if (width === 390) {
      await at(page, `${T}/flights`, '.fl-addbtn .perch');
      const same = await page.evaluate(async (t) => {
        const a = document.querySelector('.fl-addbtn .perch');
        if (!a) return null;
        const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
        const before = document.querySelectorAll('.fl-card').length;
        await s.put({ id: uuid(), type: 'flight', tripId: t, flightNo: 'ZZ1', depDate: '2024-03-01', depTime: '09:00' });
        for (let i = 0; i < 40 && document.querySelectorAll('.fl-card').length === before; i++) await new Promise((r) => setTimeout(r, 50));
        const all = document.querySelectorAll('.perch');
        return { before, after: document.querySelectorAll('.fl-card').length, same: all[0] === a && a.isConnected, n: all.length };
      }, S.t);
      yes(!!same && same.before === 0 && same.after === 1 && same.same && same.n === 1, 'PC9 清單因同步重畫：牠還是同一張、沒有重掛也沒有變兩隻', JSON.stringify(same));
      const vis = () => page.evaluate(() => !!document.querySelector('.perch')?.getClientRects().length);
      const v0 = await vis();
      await page.click('.fl-addbtn'); await page.waitForSelector('.fl-form');
      const v1 = await vis();
      yes(v0 && !v1, 'PC10 打開航班表單：按鈕藏起來、牠跟著藏', `${v0}→${v1}`);
      const ok = await at(page, '#/join?j=not-an-invite', '.page .empty .btn');
      const txt = ok ? await page.$eval('.page .empty', (e) => e.innerText) : '';
      yes(ok && txt.includes('重新分享') && !/[A-Za-z]{4,}/.test(txt), 'PC12 壞掉的邀請連結：只有中文說明、不露程式的英文錯誤', txt.replace(/\s+/g, ' '));
      const kept = await page.evaluate(async () => (await import('./js/share.js')).inviteErrorText(new Error('邀請格式不符')));
      yes(kept === '邀請格式不符', 'PC12 App 自己寫的中文原因照原樣顯示', kept);
    }
    await ctx.close();
  }
  {
    const { ctx, page, S } = await open(390, true);
    await at(page, `#/trip/${S.t}/flights`, '.fl-addbtn');
    await sleep(800);
    const r = await page.evaluate(() => { const b = document.querySelector('.fl-addbtn'); return { imgs: document.querySelectorAll('.perch').length, cls: b.className, rise: b.style.getPropertyValue('--pk-rise') }; });
    yes(r.imgs === 0 && !/has-peek|pose-host/.test(r.cls) && !r.rise, 'PC11 圖載不到：整張拿掉、按鈕上面不留空', JSON.stringify(r));
    await ctx.close();
  }
} finally { await browser.close(); web.kill(); }
console.log(`\n${fail ? '✗' : '✓'} perchtest：過 ${pass}、沒過 ${fail}`);
process.exit(fail ? 1 : 0);
