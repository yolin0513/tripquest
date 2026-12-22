// v1.146.0 流暢度與介面小修的測試（npm run smoothtest；在 test:chain 裡）。
// 涵蓋的程式：js/store.js js/router.js js/weather.js js/glyphs.js js/ui.js js/views/trip.js js/views/weather.js js/views/import.js
//   js/views/findspot.js js/views/recap.js js/views/memories.js js/views/plan.js js/views/stays.js js/poster/index.js css/style.css index.html
//
//   SM01～SM03 紀錄的索引（store.js）：每一種寫入之後，跟「每次把全部紀錄掃一遍」的對照寫法逐項比；查很多次時真的比較快
//   SM10～SM17 換頁：新的一頁好了才捲，還沒換掉的舊頁不會先跳一下；按返回回到原本的位置；
//     要等定位的頁（求助頁、附近）再打開：一打開就在上次看到的地方，定位回來、清單出來都不會自己跳走
//   SM20～SM22 剛匯入、正在補圖：只換圖、不整頁重畫；順便補到的位置補完一次畫；旅伴改了行程照樣重畫（對照）
//   SM30～SM35 主頁天氣條、天氣頁：不等手機定位；沒查過的先佔好位置，查到了下面不會被往下推；查不到就收掉
//   SM40～SM41 打開 App 不去拿 Google 字型；畫海報時才去拿，拿不到照樣畫得出來
//   SM50～SM53 匯入的兩個視窗：手指碰到外面不關、東西不會不見；沒貼、一個都沒勾時講一聲、不關
//   SM60～SM69 介面：站卡、住宿與航班、旅程設定、回顧、找景點預設的城市、調整行程那一句
// 突變見 tools/mutations/smooth1222.json。
//
// 不打真網路：外站請求一律由這支回（維基、天氣是假的，其餘 503）。定位換成假的：叫它回才回（__answer）。
// 每一條斷言不管前面成不成都會印（等不到就記成 ✗、不丟例外）：突變執行器要項數跟原樣一樣才算跑滿。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { clickText } from './userclick.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = 5889, BASE = `http://localhost:${PORT}`;
let pass = 0, fail = 0;
const J = (x) => JSON.stringify(x);
const yes = (c, m, x) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m + (x === undefined ? '' : '｜' + (typeof x === 'string' ? x : J(x)))); } };
const soft = (p, dflt = null) => p.then((v) => v, () => dflt);
const iso = (n) => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// 補圖用的假照片：真的解得開的 BMP（enrich.js 不收 1500 bytes 以下的）
function bmp(hue) {
  const n = 40, b = Buffer.alloc(54 + n * n * 3, hue);
  b.write('BM', 0); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(0, 6); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(n, 18); b.writeInt32LE(n, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.fill(0, 30, 54);
  return b;
}
const net = { wiki: null, gate: null, wx: 'ok', wxMs: 0, hold: null, osm: null, osmMs: 0, out: [] };
const LO = 12, HI = 18, HERE = 28;                    // 目的地 12～18 度、手機這裡 28 度
const forecastReply = (u) => {
  const here = Math.round(+u.searchParams.get('latitude')) === 25;
  const n = 16, f = (v) => Array(n).fill(v);
  return { elevation: 20, timezone: 'Asia/Tokyo', current: { temperature_2m: here ? HERE : 15, weather_code: 1 },
    daily: { time: [...Array(n)].map((_, i) => iso(i)), weather_code: f(1), temperature_2m_max: f(HI), temperature_2m_min: f(LO), precipitation_sum: f(0), precipitation_probability_max: f(0), snowfall_sum: f(0), wind_speed_10m_max: f(5) } };
};
const wikiReply = (withPos) => (u) => {
  const q = u.searchParams, t = q.get('titles') || '';
  if (/wikipedia/.test(u.hostname) && t && /pageimages/.test(q.get('prop') || '')) {
    const k = Number((t.match(/\d+/) || [0])[0]);
    return { query: { pages: [{ title: t, pageimage: `${t}.jpg`, extract: `${t}的介紹。`, ...(withPos ? { coordinates: [{ lat: 43 + k / 100, lon: 141 + k / 100 }] } : {}) }] } };
  }
  if (/commons/.test(u.hostname) && t.startsWith('File:')) {
    return { query: { pages: [{ title: t, imageinfo: [{ thumburl: `https://upload.wikimedia.org/${encodeURIComponent(t.slice(5))}`, mime: 'image/jpeg', width: 1200, height: 800, extmetadata: {} }] }] } };
  }
  return { batchcomplete: true, query: { pages: [] } };
};

const web = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1200);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

async function open(W = 390, H = 780, theme = 'washi') {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: W, height: H, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  page.on('pageerror', (e) => { fail++; console.log('✗ pageerror ' + e.message); });
  await page.setRequestInterception(true);
  page.on('request', async (r) => {
    const u = r.url();
    try {
      if (u.startsWith(BASE) || /^(data|blob):/.test(u)) { const ms = net.hold ? net.hold(u) : 0; if (ms) await sleep(ms); return await r.continue(); }
      if (r.method() === 'OPTIONS') return await r.respond({ status: 204, headers: cors });
      net.out.push(u);
      const json = (o) => r.respond({ status: 200, headers: cors, contentType: 'application/json', body: J(o) });
      if (/open-meteo\.com/.test(u) && net.wx === 'ok') { if (net.wxMs) await sleep(net.wxMs); return await json(forecastReply(new URL(u))); }
      if (/overpass/.test(u) && net.osm) { const elements = net.osm; await sleep(net.osmMs); return await json({ elements }); }
      if (/\/w\/api\.php/.test(u) && net.wiki) { if (net.gate) await net.gate; return await json(net.wiki(new URL(u))); }
      if (/upload\.wikimedia\.org/.test(u) && net.wiki) return await r.respond({ status: 200, headers: cors, contentType: 'image/bmp', body: bmp(60 + (u.length * 7) % 180) });
      return await r.respond({ status: 503, headers: cors, body: '' });
    } catch { /* 頁面關了 */ }
  });
  await page.evaluateOnNewDocument((theme) => {
    try { if (!localStorage.getItem('tripquest.prefs')) localStorage.setItem('tripquest.prefs', JSON.stringify({ theme })); } catch { /* noop */ }
    // 假的定位：問了不回，叫 __answer 才回
    window.__geo = [];
    const g = { getCurrentPosition: (ok) => { window.__geo.push(ok); }, watchPosition: () => 0, clearWatch() {} };
    Object.defineProperty(navigator, 'geolocation', { configurable: true, get: () => g });
    window.__answer = (latitude, longitude) => { for (const ok of window.__geo.splice(0)) ok({ coords: { latitude, longitude, accuracy: 20 }, timestamp: Date.now() }); };
    // 每換一次頁（#view 掛上新的 .page）記一筆：那一刻天氣條在不在、下一站卡在哪
    window.__sw = []; window.__frames = []; window.__rec = false; window.__old = null;
    window.__cardTop = () => { const c = document.querySelector('.trip-home .today-card'); return c ? Math.round(c.getBoundingClientRect().top + scrollY) : -1; };
    addEventListener('DOMContentLoaded', () => {
      new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList.contains('page')) window.__sw.push({ strip: !!n.querySelector('.wx-strip'), wait: !!n.querySelector('.wx-wait'), top: window.__cardTop() }); })
        .observe(document.getElementById('view'), { childList: true });
      const tick = () => { if (window.__rec) window.__frames.push([document.querySelector('#view > *') === window.__old ? 'old' : 'new', Math.round(scrollY)]); requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
  }, theme);
  await page.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await page.evaluate(async () => { (await import('./js/sync.js')).setConfig({ mode: 'local', url: '' }); });
  return { ctx, page };
}
const go = async (page, hash, sel, wait = 300) => { await page.evaluate((h) => { location.hash = h; }, hash); const ok = await soft(page.waitForSelector(sel, { timeout: 8000 }).then(() => true), false); await sleep(wait); return ok; };
const clear = (page) => page.evaluate(() => { window.__sw.length = 0; });
const swaps = (page) => page.evaluate(() => window.__sw.length);
const wait = (page, fn, ms = 8000, ...a) => soft(page.waitForFunction(fn, { timeout: ms, polling: 50 }, ...a).then(() => true), false);

// 一趟行程。spots：[{ name, day, startMin, stayMin, quests, lat, lng, … }]
const mkTrip = (page, o) => page.evaluate(async (o) => {
  const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js');
  const g = uuid(), t = uuid(), m = uuid(), m2 = uuid();
  await s.put({ id: g, type: 'group', name: '範例' });
  await s.put({ id: m, type: 'member', groupId: g, displayName: '甲' });
  await s.put({ id: m2, type: 'member', groupId: g, displayName: '乙' });
  await s.put({ id: t, type: 'trip', groupId: g, title: o.title || '範例小旅行', region: '範例', country: o.country || '', allowWiki: !!o.wiki, startDate: o.start, endDate: o.end });
  const ids = [], qs = [];
  for (let i = 0; i < o.spots.length; i++) {
    const { quests = 0, ...x } = o.spots[i]; const id = uuid(); ids.push(id);
    await s.put({ id, type: 'spot', tripId: t, emoji: '📍', order: i, day: 1, ...x });
    for (let k = 0; k < quests; k++) { const q = uuid(); qs.push(q); await s.put({ id: q, type: 'quest', tripId: t, spotId: id, title: `拍下第 ${k + 1} 樣`, kind: 'thing', order: k }); }
  }
  s.setActiveMember(t, m);
  return { g, t, m, m2, spots: ids, quests: qs };
}, o);
const near = (i) => ({ lat: 43.06 + i / 200, lng: 141.35 + i / 200 });

try {
  // ================= 索引 =================
  const { page } = await open();
  const ix = await soft(page.evaluate(async () => {
    const s = await import('./js/store.js'), { uuid } = await import('./js/ids.js'), { likeSummary } = await import('./js/likes.js');
    const all = () => s.exportRecords({ all: true });                 // 直接倒出全部紀錄，不經過索引
    const live = (r) => !r.deleted;
    const num = (a, b) => (a || 0) - (b || 0), str = (a, b) => String(a.id).localeCompare(String(b.id));
    const gone = () => new Set(all().filter((r) => r.type === 'retraction').map((r) => r.submissionId));
    // 對照：每次都把全部紀錄掃一遍（v1.145.0 以前的寫法）
    const ref = {
      trips: () => all().filter((r) => r.type === 'trip' && live(r)).sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '') || b.createdAt - a.createdAt),
      membersOf: (g) => all().filter((r) => r.type === 'member' && r.groupId === g && live(r)).sort((a, b) => a.createdAt - b.createdAt),
      formerMembersOf: (g) => all().filter((r) => r.type === 'member' && r.groupId === g && r.deleted).sort((a, b) => num(a.createdAt, b.createdAt)),
      spotsOf: (t) => all().filter((r) => r.type === 'spot' && r.tripId === t && live(r)).sort((a, b) => num(a.day, b.day) || num(a.order, b.order) || a.createdAt - b.createdAt),
      questsOf: (p) => all().filter((r) => r.type === 'quest' && r.spotId === p && live(r)).sort((a, b) => num(a.order, b.order) || a.createdAt - b.createdAt),
      questsOfTrip: (t) => all().filter((r) => r.type === 'quest' && r.tripId === t && live(r)),
      submissionsOf: (q) => { const x = gone(); return all().filter((r) => r.type === 'submission' && r.questId === q && !x.has(r.id)).sort((a, b) => (a.createdAt - b.createdAt) || str(a, b)); },
      submissionsOfTrip: (t) => { const x = gone(); return all().filter((r) => r.type === 'submission' && r.tripId === t && !x.has(r.id)).sort((a, b) => ((a.takenAt || a.createdAt) - (b.takenAt || b.createdAt)) || num(a.createdAt, b.createdAt) || str(a, b)); },
      commentsOf: (x) => all().filter((r) => r.type === 'comment' && r.submissionId === x).sort((a, b) => a.createdAt - b.createdAt),
      syncedGroups: () => all().filter((r) => r.type === 'group' && r.syncSecret && !r.deleted),
    };
    const prog = (qs) => { const done = qs.filter((q) => ref.submissionsOf(q.id).length > 0).length; return { done, total: qs.length, ratio: qs.length ? done / qs.length : 0 }; };
    let n = 0, hit = 0; const bad = [], G = [uuid(), uuid()], T = [uuid(), uuid()], me = 'mem-0';
    const same = (step) => {
      const a = all(), of = (t) => a.filter((r) => r.type === t).map((r) => r.id);
      const cmp = (name, got, want) => { n++; const x = JSON.stringify(got), y = JSON.stringify(want); if (y !== '[]' && y !== 'null') hit++; if (x !== y && bad.length < 4) bad.push(`${step}／${name}：${x.slice(0, 80)} ≠ ${y.slice(0, 80)}`); };
      const L = (x) => x.map((r) => r.id);
      cmp('trips', L(s.trips()), L(ref.trips())); cmp('syncedGroups', L(s.syncedGroups()), L(ref.syncedGroups()));
      cmp('retractedIds', [...s.retractedIds()].sort(), [...gone()].sort());
      for (const g of G) for (const k of ['membersOf', 'formerMembersOf']) cmp(k, L(s[k](g)), L(ref[k](g)));
      for (const t of T) { for (const k of ['spotsOf', 'questsOfTrip', 'submissionsOfTrip']) cmp(k, L(s[k](t)), L(ref[k](t))); cmp('tripProgress', s.tripProgress(t), prog(ref.questsOfTrip(t))); }
      for (const p of of('spot')) { cmp('questsOf', L(s.questsOf(p)), L(ref.questsOf(p))); cmp('spotProgress', s.spotProgress(p), prog(ref.questsOf(p))); }
      for (const q of of('quest')) { cmp('submissionsOf', L(s.submissionsOf(q)), L(ref.submissionsOf(q))); cmp('isQuestDone', s.isQuestDone(q), ref.submissionsOf(q).length > 0); }
      for (const x of of('submission')) {
        cmp('commentsOf', L(s.commentsOf(x)), L(ref.commentsOf(x))); cmp('likesOf', s.likesOf(x, me), likeSummary(all(), x, me));
        const r = s.getRaw(x), gr = r && s.getRaw(r.tripId) && s.getRaw(s.getRaw(r.tripId).groupId);
        cmp('groupForHash', (s.groupForHash(r.photoHash) || {}).id || null, gr && gr.syncSecret ? gr.id : null);
      }
    };
    const steps = [];
    const step = async (name, fn) => { steps.push(name); await fn(); same(name); };
    const P = [], Q = [], S = [];
    await step('新增', async () => {
      for (let k = 0; k < 2; k++) {
        await s.put({ id: G[k], type: 'group', name: 'g' + k, ...(k ? {} : { syncSecret: 'ab'.repeat(16) }) });
        for (let i = 0; i < 2; i++) await s.put({ id: `mem-${k * 2 + i}`, type: 'member', groupId: G[k], displayName: '人' + i });
        await s.put({ id: T[k], type: 'trip', groupId: G[k], title: 't' + k, startDate: '2024-03-0' + (k + 1) });
        for (let i = 0; i < 4; i++) {
          const p = uuid(); P.push(p); await s.put({ id: p, type: 'spot', tripId: T[k], name: '站' + i, day: 1 + (i % 2), order: 3 - i });
          for (let j = 0; j < 3; j++) { const q = uuid(); Q.push(q); await s.put({ id: q, type: 'quest', tripId: T[k], spotId: p, title: '題' + j, order: 2 - j }); }
        }
      }
    });
    await step('加照片', async () => { for (let i = 0; i < 6; i++) { const id = uuid(); S.push(id); const q = s.getRaw(Q[i * 3]); await s.addSubmission({ id, tripId: q.tripId, questId: q.id, memberId: 'mem-0', photoHash: 'h' + i, thumbHash: 'th' + i, takenAt: 1000 - i }); } });
    await step('按讚', async () => { await s.toggleReaction(S[0], 'mem-0'); await s.toggleReaction(S[0], 'mem-1', '😂'); });
    await step('收回讚', async () => { await s.toggleReaction(S[0], 'mem-0'); });
    let c1; await step('留言', async () => { c1 = await s.addComment(S[1], 'mem-0', '好看'); await s.addComment(S[1], 'mem-1', '同意'); });
    await step('刪留言', async () => { await s.deleteComment(c1.id); });
    await step('撤回照片', async () => { await s.deleteSubmission(S[2]); });
    await step('改景點', async () => { await s.patch(P[0], { day: 3, order: 9, name: '改過' }); });
    await step('刪任務、景點、旅伴', async () => { await s.remove(Q[1]); await s.remove(P[1]); await s.remove('mem-1'); });
    await step('旅伴同步進來', async () => {
      const at = Date.now() + 5000;
      await s.importRecords([{ id: 'in-spot', type: 'spot', tripId: T[1], name: '新的', day: 1, order: 0, createdAt: at, updatedAt: at, deviceId: 'x' },
        { id: 'in-quest', type: 'quest', tripId: T[1], spotId: 'in-spot', title: '新題', order: 0, createdAt: at, updatedAt: at, deviceId: 'x' },
        { id: 'in-sub', type: 'submission', tripId: T[1], questId: 'in-quest', memberId: 'mem-2', photoHash: 'hx', createdAt: at, updatedAt: at, deviceId: 'x' },
        { ...s.getRaw(P[2]), deleted: true, updatedAt: at, _f: undefined }]);
    });
    await step('本機直接併進來', async () => { s.mergeLocal([{ id: 'loc-sub', type: 'submission', tripId: T[0], questId: Q[0], photoHash: 'hy', createdAt: 5, updatedAt: 5 }]); });
    // 拿到的清單改掉，不能動到下一次查的結果
    await step('改掉拿到的清單', async () => { s.spotsOf(T[0]).reverse().pop(); s.questsOfTrip(T[0]).length = 0; s.submissionsOf(Q[0]).push({ id: 'zz' }); s.retractedIds().clear(); s.trips().pop(); s.membersOf(G[0]).length = 0; });
    const left = s.spotsOf(T[1]).length;
    await step('移除整趟', async () => { await s.forgetGroup(G[1]); });
    const after = s.spotsOf(T[1]).length;
    // 查得快：同一批紀錄放大到三千多筆，查 1500 次的時間 vs 掃 1500 次
    await s.importRecords(Array.from({ length: 3000 }, (_, i) => ({ id: 'bulk' + i, type: 'quest', tripId: 'bulk', spotId: 'b' + (i % 500), title: 'x', order: i, createdAt: i, updatedAt: i, deviceId: 'x' })));
    s.questsOf('b0');
    const t0 = performance.now(); let k1 = 0; for (let i = 0; i < 1500; i++) k1 += s.questsOf('b' + (i % 500)).length;
    const t1 = performance.now(); let k2 = 0; for (let i = 0; i < 1500; i++) k2 += ref.questsOf('b' + (i % 500)).length;
    const t2 = performance.now();
    return { n, hit, bad, steps: steps.length, left, after, fast: Math.round((t1 - t0) * 10) / 10, slow: Math.round(t2 - t1), k1, k2 };
  }), { n: 0, bad: ['跑到一半壞了'] });
  yes(ix.n > 700 && ix.hit > 500 && !ix.bad.length && ix.steps === 13, `SM01 每一種寫入之後，查到的都跟每次全掃的一樣（${ix.steps} 種寫入、比了 ${ix.n} 項，其中 ${ix.hit} 項不是空的）`, ix.bad);
  yes(ix.left > 0 && ix.after === 0, `SM02 整趟從這支手機移除：景點從 ${ix.left} 個變 0 個，不會還查得到`, ix);
  yes(ix.k1 === ix.k2 && ix.k1 === 9000 && ix.fast * 5 < ix.slow, `SM03 三千多筆紀錄查 1500 次：${ix.fast} 毫秒，每次全掃要 ${ix.slow} 毫秒（至少快五倍）`, ix);

  // ================= 換頁時的捲動 =================
  // 先清掉上面造的，免得首頁多兩趟
  await page.evaluate(async () => { const s = await import('./js/store.js'); for (const g of new Set(s.trips().map((t) => t.groupId))) await s.forgetGroup(g); });
  const W = await mkTrip(page, { title: '範例十日', start: iso(0), end: iso(2), country: 'JP',
    spots: Array.from({ length: 9 }, (_, i) => ({ name: '示範港湖畔' + '公園市場展望台步道'.slice(i, i + 2), ...near(i), startMin: 540 + i * 60, stayMin: 60, quests: i === 0 ? 0 : 2 })) });
  await page.setViewport({ width: 390, height: 640, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await go(page, `#/trip/${W.t}`, '.qcollapse', 800);
  // 走一步：記下每一格畫面上是不是舊頁、捲到哪
  const hop = async (act, ms = 1500) => {
    await page.evaluate(() => { window.__old = document.querySelector('#view > *'); window.__frames.length = 0; window.__rec = true; });
    await act();
    await sleep(ms);
    return page.evaluate(() => { window.__rec = false; const f = window.__frames.slice(); return { old: f.filter((x) => x[0] === 'old').map((x) => x[1]), fresh: f.filter((x) => x[0] === 'new').map((x) => x[1]) }; });
  };
  const steady = (a, y) => a.length >= 8 && a.every((v) => Math.abs(v - y) <= 2);
  // 先等畫面真的更新過（瀏覽器那時才發 scroll，路由器靠它記位置），再多等一下；只等固定時間的話，機器剛好卡住就記不到
  const at = (y) => page.evaluate(async (y) => {
    scrollTo(0, y);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise((r) => setTimeout(r, 250));
    return Math.round(scrollY);
  }, y);
  const y1 = await at(600);
  net.hold = (u) => (/views\/people\.js/.test(u) ? 500 : 0);        // 照片頁的程式慢半秒才到
  const f1 = await hop(() => page.evaluate(() => [...document.querySelectorAll('#tabbar .tab')].find((b) => b.textContent.includes('照片')).click()));
  net.hold = null;
  yes(y1 >= 500 && steady(f1.old, y1), `SM10 換頁：新的一頁還沒好的這段時間（${f1.old.length} 格），舊頁停在原本的 ${y1}，沒有先跳到最上面`, f1.old.slice(0, 12));
  yes(f1.fresh.length > 5 && f1.fresh.every((v) => v === 0), 'SM11 新的一頁一出現就在最上面', f1.fresh.slice(0, 8));
  // 返回：設定頁要先問手機還剩多少空間才畫，這裡讓它慢半秒才回，這段時間看到的還是任務頁
  await page.evaluate(() => { const s = navigator.storage, real = s.estimate.bind(s); window.__slow = 0; s.estimate = async () => { await new Promise((r) => setTimeout(r, window.__slow)); return real(); }; });
  await go(page, '#/settings', '.page.form', 800);
  const y2 = await at(300);
  await go(page, `#/trip/${W.t}`, '.qcollapse', 800);
  const y3 = await at(500);
  await page.evaluate(() => { window.__slow = 500; });
  const f2 = await hop(() => page.evaluate(() => history.back()));
  await page.evaluate(() => { window.__slow = 0; });
  yes(y2 >= 250 && y3 >= 450 && steady(f2.old, y3) && f2.fresh.length > 5 && f2.fresh.every((v) => Math.abs(v - y2) <= 2),
    `SM12 按返回：還沒換掉的那一頁停在 ${y3} 不動，換上之後回到上次看到的 ${y2}`, { y2, y3, old: f2.old.slice(0, 12), fresh: f2.fresh.slice(-3) });
  // 再打開要等手機定位的頁：一打開就在上次看到的地方；之後定位回來、清單出來，都不再動到已經在看的人
  const sos = `#/trip/${W.t}/sos`, nb = `#/trip/${W.t}/nearby`;
  const noPos = () => page.evaluate(() => { localStorage.removeItem('tripquest.lastloc'); window.__geo.length = 0; });      // 手機沒有剛才的定位：要重問
  const answer = (la, lo) => page.evaluate((la, lo) => window.__answer(la, lo), la, lo);
  const nowAt = () => page.evaluate(() => ({ y: Math.round(scrollY), max: document.documentElement.scrollHeight - innerHeight, asked: window.__geo.length,
    loc: (document.querySelector('.sos-loc') || {}).textContent || '', cards: document.querySelectorAll('.nl-card').length }));
  const reopen = async (hash, sel) => { await go(page, `#/trip/${W.t}`, '.qcollapse', 800); await noPos(); await go(page, hash, sel, 700); return nowAt(); };
  await noPos(); await go(page, sos, '.sos-tel', 500);
  await at(120);                                                    // 先捲到別處：位置沒變時瀏覽器不發 scroll，路由器就沒有記到
  const y4 = await at(300);
  await go(page, `#/trip/${W.t}`, '.qcollapse', 800);
  await noPos();
  const f3 = await hop(() => page.evaluate((h) => { location.hash = h; }, sos), 1200);
  const s3 = await nowAt(), late = f3.fresh.slice(15);              // 前 15 格（約 0.25 秒）內容還在放上去
  yes(y4 >= 200 && s3.asked > 0 && late.length > 20 && late.every((v) => Math.abs(v - y4) <= 2),
    `SM13 求助頁再打開：還在等定位（問了 ${s3.asked} 次、沒回），畫面已經在上次看到的 ${y4}`, { y4, s3, each10: f3.fresh.filter((_, i) => i % 10 === 0) });
  const top = await at(0);                                          // 點手機狀態列回到最上面：這一下碰的不是網頁，網頁收不到
  await answer(25.03, 121.56); await sleep(800);
  const s4 = await nowAt();
  yes(top === 0 && s4.loc && !/正在定位/.test(s4.loc) && s4.max >= y4 && s4.y === 0, 'SM14 求助頁：自己回到最上面之後定位才回來，畫面不會又跳走', s4);
  // 上次看到最下面。再打開時還在等定位、頁面比較短，先停在最底；這時自己往上滑去看電話，定位回來不能被拉回最下面
  const finger = async () => { const t = page.touchscreen; await t.touchStart(200, 200); for (let i = 1; i <= 8; i++) { await t.touchMove(200, 200 + i * 35); await sleep(16); } await sleep(150); await t.touchEnd(); };
  const wheel = async () => { await page.mouse.move(200, 300); await page.mouse.wheel({ deltaY: -280 }); };
  const own = [];
  for (const [how, act] of [['手指', finger], ['滑鼠滾輪', wheel]]) {
    const low = await at(9999), a = await reopen(sos, '.sos-tel');
    await act(); await sleep(500);
    const b = await nowAt();
    await answer(25.03, 121.56); await sleep(800);
    const c = await nowAt();
    own.push({ how, low, waitMax: a.max, open: a.y, mine: b.y, after: c.y, ok: a.y >= a.max - 2 && a.max < low - 100 && b.y < a.y - 150 && c.max >= low - 5 && Math.abs(c.y - b.y) <= 2 });
  }
  yes(own.length === 2 && own.every((x) => x.ok), 'SM15 求助頁：等定位時自己滑過（手指、滑鼠滾輪各一次），定位回來停在自己滑到的地方', own);
  const park = (la, lo) => Array.from({ length: 14 }, (_, i) => ({ type: 'node', id: i + 1, lat: la + (i + 1) / 2000, lon: lo, tags: { amenity: 'parking', name: `示範停車場${i + 1}號`, capacity: '60', fee: 'yes' } }));
  const listed = () => wait(page, () => document.querySelectorAll('.nl-card').length > 8);
  await noPos(); net.osm = park(25.03, 121.56);
  await go(page, nb, '.nl-cats', 300); await answer(25.03, 121.56); await listed();
  const y5 = await at(500);
  net.osm = park(24.15, 120.68); net.osmMs = 400;                   // 人到了另一個地方：清單要重新上網查（慢 0.4 秒）
  const n1 = await reopen(nb, '.nl-cats');
  await answer(24.15, 120.68); await listed(); await sleep(300);
  const n2 = await nowAt();
  yes(y5 >= 450 && n1.cards === 0 && n2.cards > 8 && n2.max >= y5 && n2.y <= 4, 'SM16 附近頁再打開：清單是新查的，從頭看，不會自己捲到上次的位置', { y5, n1, n2 });
  net.osm = null; net.osmMs = 0;
  // 還沒忙完的一頁，上面又補進一塊（路由器自己的行為，用一頁合成的）：剛打開半秒內補的，照樣停在上次的位置；之後才補的，正在看的那一列不動
  const grow = await soft(page.evaluate(async () => {
    const { route } = await import('./js/router.js'), { h } = await import('./js/ui.js'), zz = (ms) => new Promise((r) => setTimeout(r, ms));
    let late = 0, row = null, was = 0;
    const seen = () => ({ y: Math.round(scrollY), row: Math.round(row.getBoundingClientRect().top) });
    route('/zz', async ({ drawPage }) => {
      // 不加 .page：那個 class 剛換頁時有 0.18 秒的淡入位移，這段時間瀏覽器不會自己把正在看的那一列頂住，兩種寫法量起來一樣
      const rows = Array.from({ length: 60 }, () => h('div', { style: 'height:50px' }, '列')), p = h('div', {}, ...rows);
      row = rows[20]; drawPage(p);
      if (late) { await zz(late); was = seen(); p.prepend(h('div', { style: 'height:90px' }, '補進來的')); await zz(150); }
    });
    location.hash = '#/zz'; await zz(400); scrollTo(0, 700); await zz(200);
    const out = [];
    for (const ms of [100, 800]) {
      late = 0; location.hash = '#/settings'; await zz(900);
      late = ms; location.hash = '#/zz'; await zz(ms + 500);
      out.push({ ms, was, now: seen() });
    }
    return out;
  }), []);
  yes(grow.length === 2 && grow.every((x) => x.was.y === 700) && grow[0].now.y === 700 && Math.abs(grow[1].now.row - grow[1].was.row) <= 2,
    'SM17 還沒忙完的一頁上面又補進一塊：半秒內補的停在上次的位置，之後補的不動到正在看的那一列', grow);
  await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

  // ================= 主頁天氣條 =================
  const forget = () => page.evaluate(() => { for (const k of ['tripquest.wx', 'tripquest.home', 'tripquest.lastloc']) localStorage.removeItem(k); window.__geo.length = 0; });
  await go(page, '#/', '.trip-card');
  await forget();
  net.wxMs = 700; await clear(page);
  await clickText(page, '.trip-card', '範例十日').catch((e) => console.log('  [點不到]', e.message));
  await wait(page, () => window.__sw.length > 0);
  const before = await page.evaluate(() => ({ ...window.__sw[0], tip: (document.querySelector('.wx-wait-tip') || {}).textContent || '' }));
  const came = await wait(page, () => !!document.querySelector('.wx-strip'), 2500);      // 天氣 0.7 秒回；定位一直沒回
  const now = await page.evaluate(() => ({ top: window.__cardTop(), tip: (document.querySelector('.wx-strip-tip') || {}).textContent || '', asked: window.__geo.length, wait: !!document.querySelector('.wx-wait') }));
  yes(before.wait === true && before.strip === false && before.tip.includes('正在查'), 'SM30 沒查過天氣：主頁一出來就先有一條「正在查」佔好位置', before);
  yes(came && now.asked > 0 && !now.wait && before.top > 0 && Math.abs(now.top - before.top) <= 40, `SM31 天氣回來就換上，不等手機定位（問了 ${now.asked} 次、還沒回）；下一站卡從第一眼到換上只動 ${now.top - before.top}px`, { before, now });
  await page.evaluate(() => window.__answer(25.03, 121.56));
  const told = await wait(page, () => /28 度低 16 度/.test((document.querySelector('.wx-strip-tip') || {}).textContent || ''), 3000);
  yes(!/28/.test(now.tip) && told, 'SM32 定位後來回了：那一行換成比這裡低幾度', { tip: now.tip });
  net.wxMs = 0;
  await go(page, '#/', '.trip-card'); await clear(page);
  await clickText(page, '.trip-card', '範例十日').catch(() => {});
  await wait(page, () => window.__sw.length > 0);
  const again = await page.evaluate(() => window.__sw[0] || {});
  yes(again.strip === true && again.wait === false, 'SM33 三小時內查過：天氣條跟整頁一起出來，不是後來才冒出來', again);
  await go(page, '#/', '.trip-card'); await forget(); await clear(page);
  net.wx = 'fail';
  await clickText(page, '.trip-card', '範例十日').catch(() => {});
  await wait(page, () => window.__sw.length > 0);
  await wait(page, () => !document.querySelector('.wx-wait'), 3000);
  const none = await page.evaluate(() => ({ first: window.__sw[0] || {}, slot: (document.querySelector('.wx-slot') || {}).childElementCount, card: !!document.querySelector('.today-card') }));
  yes(none.first.wait === true && none.slot === 0 && none.card, 'SM34 天氣查不到：「正在查」收掉，不留一條空的', none);
  net.wx = 'ok';
  await forget();
  const w0 = Date.now();
  await page.evaluate((t) => { location.hash = `#/trip/${t}/weather`; }, W.t);
  const drew = await wait(page, () => !!document.querySelector('.wx-advice'), 9000); const wms = Date.now() - w0;
  const asking = await page.evaluate(() => (document.querySelector('.wx-advice') || {}).textContent || '');
  await page.evaluate(() => window.__answer(25.03, 121.56));
  const filled = await wait(page, () => /你的位置目前約 28 度/.test((document.querySelector('.wx-advice') || {}).textContent || ''), 3000);
  const once = await page.evaluate(() => document.querySelectorAll('.wx-advice').length);
  yes(drew && wms < 2500 && !/28/.test(asking) && filled && once === 1, `SM35 天氣頁不等定位（${wms} 毫秒就畫好），回了再補上「對照基準」`, { wms, asking, filled, once });

  // ================= 補圖不整頁重畫 =================
  const five = (tag) => Array.from({ length: 5 }, (_, i) => ({ name: `合成${tag}${i + 1}號`, quests: 2 }));
  net.wiki = wikiReply(false);
  const A = await mkTrip(page, { title: '補圖甲', wiki: true, start: iso(0), end: iso(1), spots: five('甲') });
  await go(page, `#/trip/${A.t}`, '.qcollapse', 0); const a0 = await swaps(page); await clear(page);
  const done = (t) => wait(page, async (t) => { const s = await import('./js/store.js'); return s.spotsOf(t).every((x) => x._enriched && x._enrichV); }, 15000, t);
  const okA = await done(A.t); await sleep(900);
  const pa = await page.evaluate(async (t) => { const s = await import('./js/store.js'); return { swaps: window.__sw.length, hero: s.spotsOf(t).filter((x) => x.heroHash).length, shown: document.querySelectorAll('.qref.has-img').length }; }, A.t);
  yes(okA && a0 > 0 && pa.hero === 5 && pa.shown > 0 && pa.swaps === 0, `SM20 任務頁補圖：5 站的圖都補到、畫面上換了 ${pa.shown} 張，整頁一次都沒重畫`, pa);
  // 匯入完停在任務頁、補圖從那裡開始；維基先扣著不回，等人切到主頁才放行
  net.wiki = wikiReply(true);
  let release; net.gate = new Promise((r) => { release = r; });
  const B = await mkTrip(page, { title: '補圖乙', wiki: true, start: iso(0), end: iso(1), spots: five('乙') });
  await go(page, `#/trip/${B.t}`, '.qcollapse', 300);
  await go(page, `#/trip/${B.t}/home`, '.trip-home', 500); await clear(page);
  const noWx = await page.evaluate(() => !document.querySelector('.wx-slot'));
  release(); net.gate = null;
  const okB = await done(B.t); const mid = await swaps(page); await sleep(1200);
  const pb = await page.evaluate(async (t) => { const s = await import('./js/store.js'); return { swaps: window.__sw.length, pos: s.spotsOf(t).filter((x) => x.geoSrc === 'wiki').length, wx: !!document.querySelector('.wx-strip') }; }, B.t);
  yes(okB && noWx && pb.pos === 5 && pb.swaps === 1 && pb.wx, `SM21 主頁補圖順便補到 5 站的位置：全部補完才重畫一次（補完當下 ${mid} 次、之後 ${pb.swaps} 次），天氣條這時出現`, { okB, noWx, mid, ...pb });
  net.wiki = null;
  await go(page, `#/trip/${A.t}`, '.qcollapse', 600); await clear(page);
  await page.evaluate(async (A) => { const s = await import('./js/store.js'); const r = s.getRaw(A.spots[1]); await s.importRecords([{ ...r, name: '旅伴改過的名字', updatedAt: Date.now() + 9000, deviceId: 'x', _f: undefined }]); }, A);
  const seen = await wait(page, () => document.querySelector('.page')?.textContent.includes('旅伴改過的名字'), 3000); const s2 = await swaps(page);
  yes(seen && s2 === 1, 'SM22 對照：旅伴改了景點名字，任務頁照樣自己更新', { seen, s2 });

  // ================= 字型 =================
  yes(net.out.length > 5 && !net.out.some((u) => /fonts\.g/.test(u)), `SM40 打開 App、逛這幾頁，都沒有去拿 Google 字型（這段記到 ${net.out.length} 個外站請求）`, net.out.filter((u) => /fonts\.g/.test(u)));
  await go(page, `#/trip/${W.t}/poster`, '.page', 1500);
  const pv = await wait(page, () => !!document.querySelector('.page canvas, .page img[src^="blob:"], .page img[src^="data:"]'), 15000);
  yes(pv && net.out.some((u) => /fonts\.googleapis\.com/.test(u)), 'SM41 到海報頁才去拿字型；拿不到（這裡回 503）預覽照樣畫得出來', { pv });

  // ================= 匯入的兩個視窗 =================
  await go(page, '#/new', 'button.cr-import');
  const count = (sel) => page.evaluate((s) => document.querySelectorAll(s).length, sel);
  const press = async (text) => { await clickText(page, '.modal-actions .btn', text).catch(() => {}); await sleep(150); };
  const toastText = () => page.evaluate(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : ''; });
  // 每一條自己走到要測的那一步：前一條把視窗弄沒了，也不連累後面
  const toPaste = async () => {
    if (await count('textarea.mono')) return;
    await clickText(page, 'button.cr-import', '匯入').catch(() => {});
    await soft(page.waitForSelector('.imp-src', { timeout: 4000 }));
    await clickText(page, '.imp-src', '直接打字').catch(() => {});
    await soft(page.waitForSelector('textarea.mono', { timeout: 4000 })); await sleep(300);
  };
  const paste = () => page.evaluate(() => { const a = document.querySelector('textarea.mono'); if (a) { a.value = '第1天\n09:00 合成車站\n10:00 合成公園'; a.dispatchEvent(new Event('input', { bubbles: true })); } });
  const toRows = async () => {
    if (await count('.imp-row')) return;
    await toPaste(); await paste(); await press('讀讀看');
    await soft(page.waitForSelector('.imp-row', { timeout: 5000 })); await sleep(300);
  };
  const outside = async () => {              // 碰視窗外面那一塊（真的點座標；先確認那一點是遮罩、不是卡片）
    const on = await page.evaluate(() => { const e = document.elementFromPoint(195, 6); return !!e && e.classList.contains('modal-overlay'); });
    await page.mouse.click(195, 6); await sleep(350); return on;
  };
  await toPaste(); await press('讀讀看');
  const t1 = await toastText(), open1 = await count('textarea.mono');
  yes(open1 === 1 && t1.includes('還沒貼上東西'), 'SM50 還沒貼就按「讀讀看」：講一聲、視窗留著', { open1, t1 });
  await toPaste(); await paste();
  const hit1 = await outside();
  const kept = await page.evaluate(() => (document.querySelector('textarea.mono') || {}).value || '');
  yes(hit1 && kept.includes('合成公園'), 'SM51 貼好之後手指碰到視窗外面：視窗還在、貼的東西還在', { hit1, kept });
  await toRows();
  const rows0 = await count('.imp-row'), hit2 = await outside(), rows1 = await count('.imp-row');
  yes(hit2 && rows0 === 2 && rows1 === 2, 'SM52 確認那一步手指碰到視窗外面：讀出來的兩站還在', { hit2, rows0, rows1 });
  await toRows();
  await page.evaluate(() => { for (const c of document.querySelectorAll('.imp-chk')) if (c.checked) c.click(); });
  await press('就這樣建立');
  const t2 = await toastText(), rows2 = await count('.imp-row');
  yes(rows2 === 2 && t2.includes('一個景點都沒勾'), 'SM53 一個都沒勾就按「就這樣建立」：講一聲、視窗留著', { rows2, t2 });
  await page.evaluate(() => { for (const o of document.querySelectorAll('.modal-overlay')) o.remove(); });

  // ================= 介面 =================
  const widths = async (fn, ...a) => { const out = []; for (const w of [390, 320]) { await page.setViewport({ width: w, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(250); out.push({ w, ...(await soft(page.evaluate(fn, ...a), {})) }); } await page.setViewport({ width: 390, height: 780, deviceScaleFactor: 1, isMobile: true, hasTouch: true }); await sleep(200); return out; };
  await go(page, `#/trip/${W.t}`, '.qcollapse', 600);
  const card = await widths(() => {
    const li = document.querySelector('.tl-item'), th = li.querySelector('.qc-theme'), add = li.querySelector('.qline-add'), btns = [...add.querySelectorAll('.addphoto-row .btn')].map((b) => Math.round(b.getBoundingClientRect().top)), cs = getComputedStyle(add);
    return { time: li.querySelector('.tl-time').textContent, theme: th.textContent, cut: th.scrollWidth > th.clientWidth + 1, btns, pad: parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) };
  });
  yes(card.every((c) => c.time === '09:00' && c.theme === '停留 1 小時' && c.cut === false), 'SM60 任務頁站卡：幾點寫在卡片上面，卡片裡寫停留多久，390 與 320 寬都沒被截掉', card);
  yes(card.every((c) => c.btns && c.btns.length === 2 && c.pad < 30) && card[0].btns[0] === card[0].btns[1], 'SM61 沒有任務的站：拍照、從相簿選併排，上下沒有一大塊空白', card);

  await page.evaluate(async (W) => {
    const s = await import('./js/store.js');
    await s.put({ id: 'stay-1', type: 'stay', tripId: W.t, name: '合成旅館', address: '合成市示範町 1', checkIn: W.d0, checkOut: W.d1, placeId: 'ChIJsynthetic0001' });
    await s.put({ id: 'fl-1', type: 'flight', tripId: W.t, flightNo: 'ZZ101', depDate: W.d0, depTime: '09:00', depPlace: '甲', arrPlace: '乙' });
  }, { ...W, d0: iso(0), d1: iso(1) });
  await go(page, `#/trip/${W.t}/stays`, '.stay-map');
  const st = await soft(page.evaluate(() => {
    const a = document.querySelector('.stay-map'), e = document.querySelector('.stay-edit'), probe = document.createElement('i'); probe.style.color = 'var(--primary-text)'; document.body.append(probe);
    const want = getComputedStyle(probe).color; probe.remove();
    return { h: a.getBoundingClientRect().height, color: getComputedStyle(a).color, want, href: a.href, edit: e.getBoundingClientRect().height, row: a.parentElement.getBoundingClientRect().height };
  }), {});
  yes(st.h >= 44 && st.edit >= 44 && st.color === st.want && st.row < 60, `SM62 住宿：「開地圖」「修改」點得到的高度 ${st.h}／${st.edit}px，連結用這個 App 的顏色，那一行沒被撐高`, st);
  yes(/query_place_id=ChIJsynthetic0001/.test(st.href || ''), 'SM63 住宿用 Google 選過的：開地圖直接開那一間，不是拿名字再搜一次', st.href);
  await go(page, `#/trip/${W.t}/flights`, '.fl-edit');
  const fl = await soft(page.evaluate(() => document.querySelector('.fl-edit').getBoundingClientRect().height), 0);
  await go(page, `#/trip/${W.t}/settings`, '.adv-keys-sum', 700);
  const set = await soft(page.evaluate(() => {
    const sum = document.querySelector('.adv-keys-sum').getBoundingClientRect().height;
    const sw = [...document.querySelectorAll('.switch-row input[type="checkbox"]')].find((x) => !x.closest('label')) || document.querySelector('.switch-row input[type="checkbox"]');
    sw.scrollIntoView({ block: 'center' }); const b = sw.getBoundingClientRect(), x = b.left + b.width / 2;
    const hit = (y) => document.elementFromPoint(x, y) === sw;
    let n = 0; for (let y = Math.floor(b.top) - 12; y < b.bottom + 12; y++) if (hit(y)) n++;
    return { sum, drawn: b.height, tap: n };
  }), {});
  yes(fl >= 44 && set.sum >= 44 && set.tap >= 44, `SM64 航班「修改」${fl}px、設定「進階」${set.sum}px、位置分享的開關點得到 ${set.tap}px（畫出來 ${set.drawn}px）`, { fl, ...set });

  // 已結束、沒有座標（沒有公里數）的行程：大數字剛好四格
  const E = await mkTrip(page, { title: '結束的', start: iso(-5), end: iso(-4), spots: [{ name: '甲地', quests: 3 }, { name: '乙地', quests: 2 }] });
  await page.evaluate(async (E) => {
    const s = await import('./js/store.js');
    for (let i = 0; i < 4; i++) await s.addSubmission({ id: 'es' + i, tripId: E.t, questId: E.quests[i], memberId: E.m, photoHash: 'eh' + i, thumbHash: 'eh' + i, takenAt: Date.now() - 4.5 * 86400000 + i * 1000 });
    // 甲幫乙拍兩張、乙幫甲拍一張（「幫拍」「入鏡」那兩項才會出現，那一行才長到要折）
    for (const [id, by, who] of [['es0', E.m, E.m2], ['es1', E.m, E.m2], ['es2', E.m2, E.m]]) await s.setPhotoTag(id, { photographerId: by, subjectIds: [who] });
    await s.toggleReaction('es1', E.m2); await s.addComment('es1', E.m, '好');
  }, E);
  await go(page, `#/trip/${E.t}/recap`, '.recap-nums', 1200);
  const rc = await widths(() => {
    const g = document.querySelector('.recap-nums'), cells = [...g.children].filter((x) => x.tagName !== 'svg' && !x.classList.contains('gl-peek')).map((x) => x.getBoundingClientRect());
    const pk = g.querySelector('.gl-peek'), p = pk && pk.getBoundingClientRect(), mid = p ? p.left + p.width / 2 : -1;
    const under = cells.find((c) => mid > c.left + 20 && mid < c.right - 20);
    return { n: cells.length, cols: new Set(cells.map((c) => Math.round(c.left))).size, rows: new Set(cells.map((c) => Math.round(c.top))).size, onCell: !!under };
  });
  yes(rc.every((r) => r.n === 4 && r.cols === 2 && r.rows === 2 && r.onCell), 'SM65 回顧的四個數字排成兩列兩格，白熊趴在其中一格上（不是懸在兩格中間的縫）', rc);
  // 一串短項目：每一項自己不斷行、下一行不會用分隔點開頭。除了 390、320 兩種手機寬，再把那一行縮成 130～330 各種寬度
  // 逐一看（名字、數字長短不同，折在哪裡就不同；只看兩種寬度會剛好碰不到）
  const lines = (sel) => {
    const out = [];
    for (const box of document.querySelectorAll(sel)) {
      const chunks = [...box.querySelectorAll('.chunk')]; if (chunks.length < 2) continue;
      const lh = parseFloat(getComputedStyle(box).lineHeight) || 24;
      const look = () => {
        const one = document.createRange(), w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let lead = 0, rows = 1, y = null, node;
        while ((node = w.nextNode())) for (let i = 0; i < node.length; i++) {
          if (!node.data[i].trim()) continue;
          one.setStart(node, i); one.setEnd(node, i + 1);
          const top = one.getBoundingClientRect().top;
          if (y != null && top <= y + lh * 0.6) continue;
          if (y != null) { rows++; if (node.data[i] === '·') lead++; }
          y = top;
        }
        return { rows, lead, broken: chunks.filter((c) => c.getBoundingClientRect().height > lh * 1.6).length };
      };
      const now = look(), tried = { n: 0, folded: 0, bad: 0 };
      for (let px = 130; px <= 330; px += 5) { box.style.width = px + 'px'; const r = look(); tried.n++; if (r.rows > 1) tried.folded++; if (r.lead || r.broken) tried.bad++; }
      box.style.width = '';
      out.push({ text: box.textContent, ...now, tried });
    }
    return { out };
  };
  const r1 = await widths(lines, '.recap-member .muted, .page .muted.sm');
  await go(page, `#/trip/${E.t}/memories`, '.pr-count', 600);
  const r2 = await widths(lines, '.pr-count');
  const all = [...r1, ...r2].flatMap((x) => x.out || []);
  const folded = all.reduce((a, x) => a + (x.rows > 1) + x.tried.folded, 0), seenN = all.reduce((a, x) => a + 1 + x.tried.n, 0);
  yes(r1.every((x) => x.out && x.out.length) && r2.every((x) => x.out && x.out.length) && folded > 50 && all.every((x) => !x.broken && !x.lead && !x.tried.bad) && all.some((x) => /^完成 \d+ · 拍 \d+\u00a0張/.test(x.text)),
    `SM66 回顧、回憶頁每個人那一行（各種寬度看了 ${seenN} 次，其中 ${folded} 次有折）：不從一項中間折斷，下一行不用「·」開頭`, all);

  // 找景點還沒打字時：先打開離行程最近的城市
  const cities = async (spots, id) => {
    const t = await mkTrip(page, { title: '挑城市' + id, country: 'JP', start: iso(3), end: iso(4), spots });
    await go(page, `#/trip/${t.t}/findspot?day=1`, '.fs-cur-cities .chip', 500);
    return page.evaluate(() => ({ first: (document.querySelector('.fs-cur-cities .chip') || {}).textContent || '', on: (document.querySelector('.fs-cur-cities .chip.on') || {}).textContent || '', n: document.querySelectorAll('.fs-cur-cities .chip').length }));
  };
  const c0 = await cities([{ name: '沒有位置的站' }], 1);
  const cA = await cities([{ name: '北邊的站', lat: 43.19, lng: 141.0 }], 2);
  await page.evaluate(() => { localStorage.setItem('tripquest.gcoord', JSON.stringify({ ChIJsyntheticN001: [26.3, 127.8, Date.now()] })); });
  const cG = await cities([{ name: '只有 Google 代號的站', googlePlaceId: 'ChIJsyntheticN001' }], 3);
  yes(c0.n > 3 && !c0.first.includes('札幌') && cA.first.includes('札幌') && cA.on.includes('札幌') && cA.n === c0.n, `SM67 找景點：行程在北海道就先列札幌，不是照資料庫順序的「${c0.first.trim()}」（不知道位置時照舊）`, { c0, cA });
  yes(cG.first.includes('沖繩') && cG.on.includes('沖繩') && !net.out.some((u) => /places|googleapis\.com\/maps/.test(u)), 'SM68 用 Google 加的站：拿手機裡存著的位置算，不為了排順序去查', cG);

  // 調整行程：停留沒填的那一句
  const L = await mkTrip(page, { title: '調整', start: iso(3), end: iso(4), spots: [{ name: '合成運河', startMin: 540, ...near(1) }, { name: '合成市場', startMin: 700, stayMin: 60, ...near(2) }] });
  await go(page, `#/trip/${L.t}/plan`, '.plan-row', 600);
  await wait(page, () => /停留推估/.test(document.querySelector('.page')?.textContent || ''), 6000);
  const pl = await widths(() => { const c = [...document.querySelectorAll('.plan-row .chunk')].find((x) => /停留推估/.test(x.textContent)); const lh = c ? parseFloat(getComputedStyle(c).lineHeight) || 24 : 0; return { text: c ? c.textContent : '', one: !!c && c.getBoundingClientRect().height < lh * 1.6, n: document.querySelectorAll('.plan-row .chunk').length }; });
  yes(pl.every((x) => /^停留推估 /.test(x.text) && x.one && x.n === 1), 'SM69 調整行程：沒填停留的那一站寫「停留推估 …」，320 寬也是一行；填了的不寫', pl);
} catch (e) {
  fail++; console.log('✗ 例外：' + (e && e.stack || e));
} finally {
  await browser.close().catch(() => {});
  web.kill();
}
console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
