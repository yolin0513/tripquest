// 建行程與找景點（v1.103「一個畫面」，簡化排行程 2026-12-10）：從使用者真的會按的地方進去（npm run pickertest）
//
//   C 建行程頁只剩名稱、日期、旅伴、國家（選填）、匯入小連結；按「建立旅程」直接進找景點；
//     不問城市——新行程 region 是空的（Yolin 2026-12-10：行程會跨縣市甚至跨國）。
//   S 找景點的免費地圖搜尋不加城市字尾（v1.102 以前帶 trip.region，北海道行程搜「星野」變成「星野 札幌」）。
//   E 找景點還沒打字時列景點資料庫（會出拍照任務）：城市取自這趟已加的景點庫景點，沒有就用選的國家，都沒有就只講一句；
//     從清單加入＝景點庫那一筆、有任務、排在那天最後；加到最後一天的下一天時行程日期順延、其他欄位不動。
//   P05（2026-12-09 #6，沿用）：剛建好的行程補圖寫回不整頁重畫；同步進來的圖當場換上；改站名照樣重畫（對照）。
//
// 2026-12-09 版本驗的建行程階層選景點（P01～P04）、已選的框、調整行程「📖 從景點清單挑」（P06～P08）在 v1.103 拿掉了，
// 那幾個畫面已經不在；P08（順延日期）改從找景點的清單加入驗。
// 對外請求：Nominatim 換成本機合成伺服器（__TQ_GEO_ENDPOINT）；Wikimedia、圖磚、其他一律擋。
// 會開瀏覽器＝重負載。輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號給突變的 expect 當錨點。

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
const geoReq = [];
const geoSrv = createServer((req, res) => {
  const sp = new URL(req.url, 'http://x').searchParams;
  const q = sp.get('q') || '';
  geoHits.push(q);
  geoReq.push({ q, bounded: sp.get('bounded') === '1', viewbox: !!sp.get('viewbox') });
  // S03：「合成度假村」只在全世界查得到（行程周圍沒有）——bounded=1 回空、不帶 bounded 回一筆新加坡的
  const body = q.includes('合成度假村')
    ? (sp.get('bounded') === '1' ? [] : [{ lat: '1.29', lon: '103.85', display_name: '合成度假村, 新加坡', category: 'tourism', type: 'hotel', address: { country: '新加坡' } }])
    : q.includes('星野')
    ? [{ lat: '43.0', lon: '142.6', display_name: '合成星野, 北海道, 日本', category: 'tourism', type: 'hotel',
      address: { country: '日本', state: '北海道' } }]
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
  if (b) { b.scrollIntoView({ block: 'center', behavior: 'instant' }); b.click(); }
  return !!b;
}, sel, txt);
const hash = () => page.evaluate(() => location.hash);
// v1.103.6 起建好行程直接進設定精靈（航班 → 住宿 → 景點）；要直接去找景點就按兩次「下一步」（2026-12-24 起只有這一顆；原本另有「略過，之後再設定」，按下去是同一件事）
const skipToFind = async () => {
  for (const where of ['/flights', '/stays']) {
    await page.waitForFunction((w) => location.hash.includes(w) && !!document.querySelector('.setup-next'), { timeout: 15000 }, where).catch(() => {});
    // 2026-12-11 全套（負載重）時實測：在住宿那一步點了沒換頁（單跑不會）。原因是推論：頁面剛畫好又重畫一次，點到被換掉的舊鈕。
    // 照真人的做法：沒換頁就再點一次（最多 3 次）；三次都沒換頁照樣讓後面的斷言紅
    for (let k = 0; k < 3; k++) {
      await clickText('.setup-next', '下一步');
      const moved = await page.waitForFunction((w) => !location.hash.includes(w), { timeout: 4000 }, where).then(() => true, () => false);
      if (moved) break;
    }
  }
  await page.waitForFunction(() => location.hash.includes('/findspot'), { timeout: 15000 }).catch(() => {});
};
const tripOf = (tid) => page.evaluate(async (t) => { const s = await import('./js/store.js'); const r = s.get(t); return r ? { ...r } : null; }, tid);
// 找景點頁還沒打字時的狀態
const emptyState = () => page.evaluate(() => ({
  head: document.querySelector('.fs-cur-empty .fs-curhead')?.textContent || '',
  none: document.querySelector('.fs-cur-empty .fs-cur-none')?.textContent || '',
  chips: [...document.querySelectorAll('.fs-cur-cities .chip')].map((b) => b.textContent.trim()),
  on: document.querySelector('.fs-cur-cities .chip.on')?.textContent.trim() || '',
  rows: [...document.querySelectorAll('.fs-cur-list .fs-row .fs-name')].map((x) => x.textContent),
}));
const waitEmpty = () => page.waitForFunction(() => document.querySelector('.fs-cur-empty') &&
  (document.querySelector('.fs-cur-none') || document.querySelector('.fs-cur-list .fs-row') || document.querySelector('.fs-cur-list .form-hint')), { timeout: 15000 }).catch(() => {});
// 從還沒打字時的清單，挑某一列、選第幾天、按加入
async function addFromEmpty(name, day) {
  return page.evaluate((n, d) => {
    const row = [...document.querySelectorAll('.fs-cur-list .fs-row')].find((r) => r.querySelector('.fs-name')?.textContent === n);
    if (!row) return 'no-row';
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
    row.querySelector('.fs-add').click();
    const sel = row.querySelector('.fs-panel select');
    if (!sel) return 'no-panel';
    if (![...sel.options].some((o) => o.value === String(d))) return 'no-day:' + [...sel.options].map((o) => o.value).join(',');
    sel.value = String(d);
    [...row.querySelectorAll('.fs-panel .btn')].find((b) => b.textContent.includes('加入')).click();
    return 'ok';
  }, name, day);
}

try {
  await page.goto(ORIGIN + '/', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero');

  // ================= C 建行程頁 =================
  await page.goto(ORIGIN + '/#/new', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.form-field input');
  const form = await page.evaluate(() => ({
    picker: document.querySelectorAll('.pick-big, .picker, .place-card, .picked-bar, textarea').length,
    country: [...document.querySelectorAll('select[aria-label^="去哪個國家"] option')].map((o) => [o.value, o.textContent.trim()]),
    importLink: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('匯入')),
    submit: [...document.querySelectorAll('.btn-big')].map((b) => b.textContent.trim()),
    planner: [...document.querySelectorAll('button')].some((b) => b.textContent.includes('幫我規劃行程')),
  }));
  yes(form.picker === 0 && form.country.length >= 2 && form.country[0][0] === '' && form.country[0][1].includes('不選')
      && form.importLink && form.submit.length === 1 && form.submit[0].includes('建立旅程') && !form.planner,
    'C01 建行程頁只有名稱、日期、旅伴、國家（預設「不選」）、匯入小連結與一顆「建立旅程」；沒有階層選景點、貼文字、第二顆送出鈕', J(form));

  await page.type('.form-field input', '合成跨國行程');
  await clickText('.btn-big', '建立旅程');
  await skipToFind();
  const h1 = await hash();
  const tid1 = h1.split('/')[2];
  const t1 = await tripOf(tid1);
  yes(h1.endsWith('/findspot?day=1&setup=1') && t1 && t1.region === '' && t1.country === '' && t1.title === '合成跨國行程',
    'C02 只填名稱按建立：進設定精靈、兩步都略過 → 找景點第 1 天；這趟沒有城市（region 空字串）、國家沒選（空字串）', J({ h1, region: t1 && t1.region, country: t1 && t1.country }));

  await waitEmpty();
  const e0 = await emptyState();
  yes(e0.none.includes('📸 有任務') && e0.none.includes('拍照任務') && e0.rows.length === 0 && e0.chips.length === 0,
    'E0 沒選國家、還沒加景點：還沒打字時只講一句「標📸 有任務的會自動出拍照任務」，不猜要去哪、一列都不列', J(e0));

  // C03 選國家（日本）→ 存成 JP；找景點空白時列日本的城市
  await page.goto(ORIGIN + '/#/new', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.form-field input');
  await page.type('.form-field input', '合成日本行程');
  await page.select('select[aria-label^="去哪個國家"]', 'JP');
  await clickText('.btn-big', '建立旅程');
  await skipToFind();
  const tid2 = (await hash()).split('/')[2];
  const t2 = await tripOf(tid2);
  await waitEmpty();
  const e1 = await emptyState();
  const jp = await page.evaluate(async () => {
    const idx = await (await import('./js/quests/generate.js')).placeHierarchy();
    const c = idx.countries.find((x) => x.id === 'JP');
    return c.regions.flatMap((r) => r.cities.map((ci) => ci.name));
  });
  yes(t2 && t2.country === 'JP' && t2.region === '',
    'C03 國家選日本：存成 JP，城市照樣不存（region 空字串）', J({ country: t2 && t2.country, region: t2 && t2.region }));
  yes(jp.length > 1 && e1.chips.length === jp.length && jp.every((n) => e1.chips.some((c) => c.includes(n))) && e1.rows.length > 0 && e1.head.includes('拍照任務'),
    'E1 選了日本、還沒加景點：還沒打字時列日本每一個城市的切換鈕、第一個城市的景點，標題講明會出拍照任務', J({ jp, e1: { ...e1, rows: e1.rows.length } }));

  // ================= S 搜尋不加城市字尾 =================
  // 舊行程（v1.102 以前建的）存著 region＝札幌：搜「星野」送去免費地圖的字必須就是「星野」
  const old = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const { generateForTrip } = await import('./js/quests/generate.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: uuid(), type: 'member', groupId: gid, displayName: '我' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '合成北海道', region: '札幌', country: 'JP',
      startDate: '2026-12-26', endDate: '2026-12-27', allowWiki: false });
    const items = [{ name: '小樽運河', placeId: 'sap-otaru', day: 1 }];
    const { spots, quests } = await generateForTrip({ tripId: tid, items, region: '札幌' });
    for (const x of spots) await s.put(x);
    for (const x of quests) await s.put(x);
    return { tid };
  });
  await page.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=1`; }, old.tid);
  await page.waitForSelector('.fs-bar input');
  await waitEmpty();
  const e2 = await emptyState();
  const sap = await page.evaluate(async () => (await (await import('./js/quests/generate.js')).placesOfCity('jp-sapporo'))
    .filter((p) => p.lat != null && p.lng != null).map((p) => p.name));
  yes(e2.chips.length === 1 && e2.chips[0].includes('札幌') && e2.rows.length === sap.length - 1 && !e2.rows.includes('小樽運河') && sap.includes('小樽運河'),
    'E2 這趟已經有景點庫的小樽運河：還沒打字時只列札幌（取自已加的景點，不是國家）、已在行程的小樽運河不再列', J({ e2, sap: sap.length }));

  const g0 = geoHits.length;
  await page.type('.fs-bar input', '星野');
  await page.evaluate(() => document.querySelector('.fs-bar button').click());
  await page.waitForFunction(() => [...document.querySelectorAll('.fs-results .fs-name')].some((x) => x.textContent.includes('星野')) || document.querySelector('.fs-results .empty'), { timeout: 15000 }).catch(() => {});
  const sent = geoHits.slice(g0);
  yes(sent.length >= 1 && sent.every((q) => !q.includes('札幌')) && sent[0] === '星野',
    'S01 舊行程存著地區「札幌」：搜「星野」送去免費地圖的就是「星野」，不加城市字尾', J(sent));
  // B01（2026-12-10 12:16 定案順序 6）：按「＋ 加入」→ 從畫面底部升起的面板（固定在底部、後面一層半透明底）；
  // 「哪一天」寫成「第 1 天・12/26」（這趟 12/26 出發）；按「取消」收起、面板與底都拿掉
  const b01 = await page.evaluate(async () => {
    const row = document.querySelector('.fs-results .fs-row');
    if (!row) return null;
    row.querySelector('.fs-add').click();
    await new Promise((r) => setTimeout(r, 200));
    const p = row.querySelector('.fs-panel'); const bg = row.querySelector('.fs-sheet-bg');
    if (!p) return { noPanel: true };
    const r = p.getBoundingClientRect(); const cs = getComputedStyle(p);
    const out = { pos: cs.position, bottomGap: Math.round(innerHeight - r.bottom), w: Math.round(r.width), vw: innerWidth, bg: !!bg && getComputedStyle(bg).position === 'fixed',
      title: p.querySelector('.fs-sheet-t')?.textContent || '', opt: [...p.querySelectorAll('select')[0].options].map((o) => o.textContent).slice(0, 2) };
    // 疊在最上面：面板裡「加入」鈕的正中間點下去就是它（不是分頁列、🆘、半透明底）；這頁不是精靈，分頁列在
    const go = [...p.querySelectorAll('.btn')].filter((b) => b.textContent.includes('加入')).pop();
    const gr = go ? go.getBoundingClientRect() : null;
    out.onTop = !!gr && go.contains(document.elementFromPoint(gr.x + gr.width / 2, gr.y + gr.height / 2));
    out.tabbar = getComputedStyle(document.getElementById('tabbar')).display !== 'none';
    p.querySelector('.fs-sheet-x')?.click();
    await new Promise((r) => setTimeout(r, 200));
    out.closed = !row.querySelector('.fs-panel') && !row.querySelector('.fs-sheet-bg');
    out.btn = row.querySelector('.fs-add')?.textContent || '';
    return out;
  });
  yes(b01 && b01.pos === 'fixed' && Math.abs(b01.bottomGap) <= 1 && b01.w === b01.vw && b01.bg && b01.title && b01.opt[0] === '第 1 天・12/26' && b01.opt[1] === '第 2 天・12/27' && b01.closed && b01.btn.includes('加入') && b01.onTop && b01.tabbar,
    'B01 「加入」是底部面板（固定在畫面底、有半透明底、標題是景點名）；「第 1 天・12/26」；按取消收起', J(b01));
  // B02：景點庫那幾筆有「📸 有任務」貼紙、免費地圖那幾筆沒有。上面「星野」的結果都是免費地圖的（沒有景點庫那筆），
  // 所以另外看還沒打字時的清單（那裡全是景點庫）——兩邊都要有，才分得出「有貼紙」是看 curated
  const b02osm = await page.evaluate(() => [...document.querySelectorAll('.fs-results .fs-row')].map((r) => ({ cur: r.classList.contains('fs-crow'), tag: !!r.querySelector('.fs-quest') })));
  await page.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=2`; }, old.tid);
  await page.waitForSelector('.fs-bar input');
  await waitEmpty();
  const b02cur = await page.evaluate(() => [...document.querySelectorAll('.fs-cur-list .fs-row')].map((r) => ({ name: r.querySelector('.fs-name')?.textContent || '', tag: !!r.querySelector('.fs-quest') })));
  const b02 = { osm: b02osm, cur: b02cur };
  yes(b02osm.length > 0 && b02osm.every((x) => !x.cur && !x.tag) && b02cur.length > 0 && b02cur.every((x) => x.tag),
    'B02 景點庫那幾筆（還沒打字時的清單）都有「📸 有任務」貼紙、免費地圖那幾筆（搜「星野」）沒有', J(b02));

  // S03（2026-12-10 Yolin 實機）：行程有座標時先只查周圍（bounded=1）；周圍一筆都沒有才查全世界，那些結果標「離行程很遠」
  const r0 = geoReq.length;
  await page.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '合成度假村'; });
  await page.evaluate(() => document.querySelector('.fs-bar button').click());
  await page.waitForFunction(() => [...document.querySelectorAll('.fs-results .fs-name')].some((x) => x.textContent.includes('合成度假村')) || document.querySelector('.fs-results .empty'), { timeout: 15000 }).catch(() => {});
  const reqs3 = geoReq.slice(r0).filter((x) => x.q === '合成度假村');
  const far3 = await page.evaluate(() => [...document.querySelectorAll('.fs-results .fs-row')].filter((r) => r.querySelector('.fs-name')?.textContent.includes('合成度假村')).map((r) => r.querySelector('.fs-meta')?.textContent || ''));
  yes(reqs3.length === 2 && reqs3[0].bounded && reqs3[0].viewbox && !reqs3[1].bounded && far3.length === 1 && far3[0].includes('離行程很遠'),
    'S03 周圍查不到：先送 bounded=1（只查行程周圍），沒有才查全世界，那一筆標「離行程很遠」', J({ reqs3, far3 }));
  const s1req = geoReq.filter((x) => x.q === '星野');
  yes(s1req.length === 1 && s1req[0].bounded, 'S03 周圍查得到（星野）：只送一次 bounded=1、不再查全世界', J(s1req));

  // S02（2026-12-10 Yolin 實機）：免費地圖時輸入框下面那段說明拿掉；查不到時不再叫人「換個寫法（去掉分店名）」
  const hintNow = await page.evaluate(() => { const e = document.querySelector('.fs-hint'); return e ? { t: e.textContent, shown: !!e.offsetParent } : null; });
  await page.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '合成查不到的小店'; });
  await page.evaluate(() => document.querySelector('.fs-bar button').click());
  await page.waitForFunction(() => !!document.querySelector('.fs-results .empty'), { timeout: 15000 }).catch(() => {});
  const emptyTxt = await page.evaluate(() => document.querySelector('.fs-results .empty')?.textContent || '');
  yes(hintNow && hintNow.t === '' && hintNow.shown === false, 'S02 免費地圖：輸入框下面沒有說明那段（節點是空的、不佔位置）', J(hintNow));
  yes(emptyTxt.includes('找不到「合成查不到的小店」') && emptyTxt.includes('手動輸入') && !emptyTxt.includes('換個寫法') && !emptyTxt.includes('分店'),
    'S02 查不到：講可以手動輸入，不再叫人換個寫法、去掉分店名', emptyTxt);

  // ================= E 從還沒打字時的清單加入 =================
  await page.evaluate((t) => { location.hash = `#/trip/${t}/plan`; }, old.tid);
  await page.waitForSelector('.plan-list', { timeout: 10000 });
  await page.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=1`; }, old.tid);
  await page.waitForSelector('.fs-bar input');
  await waitEmpty();
  const snap = await page.evaluate(async (t) => {
    const s = await import('./js/store.js');
    return { spots: s.spotsOf(t).map((x) => [x.id, x.day, x.order, x.name].join('|')), quests: s.questsOfTrip(t).map((q) => q.id) };
  }, old.tid);
  const pickName = e2.rows[0];
  const r1 = await addFromEmpty(pickName, 1);
  let made = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
    made = await page.evaluate(async (t, n, before) => {
      const s = await import('./js/store.js');
      const sp = s.spotsOf(t).find((x) => x.name === n);
      if (!sp) return null;
      const others = s.spotsOf(t).filter((x) => x.day === 1 && x.id !== sp.id).map((x) => x.order);
      const kept = before.spots.every((k) => s.spotsOf(t).some((x) => [x.id, x.day, x.order, x.name].join('|') === k));
      return { src: sp.source, pid: sp.placeId, mi: sp.matchInput === undefined ? '(沒有)' : sp.matchInput, day: sp.day, order: sp.order, maxOther: Math.max(...others), q: s.questsOf(sp.id).length, kept,
        questsKept: before.quests.every((q) => s.questsOfTrip(t).some((x) => x.id === q)) };
    }, old.tid, pickName, snap);
    if (made && made.q > 0) break;
    await sleep(200);
  }
  yes(r1 === 'ok' && made && made.src === 'curated' && made.pid && made.q > 0 && made.day === 1 && made.order > made.maxOther,
    `E3 從清單加「${pickName}」到第 1 天：存成景點庫那一筆（有 placeId）、有拍照任務、排在那天最後`, J({ r1, made }));
  // 帶景點庫 id 進去，不拿名字再比一次（名字比對會留下 matchInput；同名的別處景點會被比錯）——跟 U14 同一條
  yes(made && made.mi === null, 'E3 這一筆不是靠名字比對來的（matchInput＝null）', J(made));
  yes(made && made.kept && made.questsKept, 'E3 既有的景點（天、順序、名字）與任務一筆不動', J(made));

  // P08（沿用）：加到最後一天的下一天 → 行程結束日順延到那天、行程其他欄位一個都沒動
  await page.evaluate((t) => { location.hash = `#/trip/${t}/plan`; }, old.tid);
  await page.waitForSelector('.plan-list', { timeout: 10000 });
  await page.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=1`; }, old.tid);
  await page.waitForSelector('.fs-bar input');
  await waitEmpty();
  const tBefore = await tripOf(old.tid);
  const e3 = await emptyState();
  const span = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000) + 1;
  const lastDay = span(tBefore.startDate, tBefore.endDate) + 1;
  const r2 = await addFromEmpty(e3.rows[0], lastDay);
  await sleep(1200);
  const tAfter = await tripOf(old.tid);
  const onDay = await page.evaluate(async (t, d) => (await import('./js/store.js')).spotsOf(t).filter((x) => x.day === d).length, old.tid, lastDay);
  const IGN = new Set(['endDate', 'updatedAt', 'deviceId', '_f']);
  const changed = [...new Set([...Object.keys(tBefore), ...Object.keys(tAfter)])].filter((k) => !IGN.has(k) && JSON.stringify(tBefore[k]) !== JSON.stringify(tAfter[k]));
  yes(r2 === 'ok' && onDay === 1 && span(tAfter.startDate, tAfter.endDate) === lastDay && changed.length === 0,
    'P08 加到最後一天的下一天：行程結束日順延到那天、行程其他欄位一個都沒動', J({ r2, lastDay, before: [tBefore.startDate, tBefore.endDate], after: [tAfter.startDate, tAfter.endDate], onDay, changed }));

  // ================= P05（2026-12-09 #6）剛建好的行程：補圖寫回不整頁重畫 =================
  const tid = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const g = await import('./js/quests/generate.js');
    const places = (await g.placesOfCity('jp-sapporo')).slice(0, 6);
    const gid = uuid(), t = uuid();
    await s.put({ id: gid, type: 'group', name: 'g6' });
    await s.put({ id: uuid(), type: 'member', groupId: gid, displayName: '我' });
    await s.put({ id: t, type: 'trip', groupId: gid, title: '合成剛建好', region: '', country: 'JP',
      startDate: '2026-12-26', endDate: '2026-12-28', allowWiki: false });
    const items = places.map((p, i) => ({ name: p.name, placeId: p.id, day: (i % 3) + 1 }));
    items.push({ name: '合成小店', day: 2 });
    const { spots, quests } = await g.generateForTrip({ tripId: t, items, region: '' });
    for (const x of spots) await s.put(x);
    for (const x of quests) await s.put(x);
    return t;
  });
  await page.evaluate((t) => { location.hash = `#/trip/${t}`; }, tid);
  await page.waitForSelector('.qcollapse', { timeout: 15000 });
  await sleep(800);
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

  // 調整行程頁沒有「📖 從景點清單挑」了（v1.103 併進找景點）；每天一顆「搜尋景點加入第 N 天」照舊
  await page.evaluate((t) => { location.hash = `#/trip/${t}/plan`; }, tid);
  await page.waitForSelector('.plan-list', { timeout: 10000 });
  const pl = await page.evaluate(() => ({
    pick: [...document.querySelectorAll('button')].filter((b) => b.textContent.includes('從景點清單挑')).length,
    add: [...document.querySelectorAll('.plan-addspot')].length,
  }));
  yes(pl.pick === 0 && pl.add >= 3, 'C04 調整行程沒有「📖 從景點清單挑」、每天一顆找景點的入口', J(pl));

  // C05／W01～W04（2026-12-10 12:16 定案優先 1、2）：建好直接進設定精靈 ① 航班 → ② 住宿 → ③ 景點；同一條進度條、每步可略過、流程中底部導覽列藏起來。
  // 日期一律用自訂月曆（航班單日、住宿區間，旅程日期標底線）；時間保留原生滾輪。航班起飛日預設帶旅程第一天、抵達日自動帶起飛日
  await page.goto(ORIGIN + '/#/new', { waitUntil: 'networkidle0' });
  await page.waitForSelector('.form-field input');
  await page.type('.form-field input', '合成住宿行程');
  await clickText('.btn-big', '建立旅程');
  await page.waitForFunction(() => location.hash.includes('/flights?setup=1') && !!document.querySelector('.wiz-bar'), { timeout: 15000 }).catch(() => {});
  const wz = (n) => page.evaluate(() => ({
    hash: location.hash,
    on: document.querySelector('.wiz-step.is-on')?.textContent || '',
    steps: [...document.querySelectorAll('.wiz-step')].map((x) => x.textContent),
    tabsHidden: getComputedStyle(document.getElementById('tabbar')).display === 'none',
    title: document.querySelector('.top-title-text')?.textContent || '',
    next: document.querySelector('.setup-next')?.textContent || '', nav: [...document.querySelectorAll('.wiz-nav button')].length, hint: document.querySelector('.wiz-nav .form-hint')?.textContent || '',
  }));
  const w1 = await wz();
  yes(w1.hash.includes('/flights?setup=1') && w1.steps.length === 3 && w1.on.includes('航班') && w1.tabsHidden && w1.next.includes('住宿') && w1.nav === 1 && w1.hint.includes('先往下') && w1.title === '設定新旅程',
    'W01 建好直接進精靈第 1 步「航班」：三步進度條、底部導覽列藏起來、只有一顆「下一步：住宿」、下面一句說還沒訂好也可以先往下', J(w1));
  const fh = w1.hash, fNext = w1.next;
  // 行程設 3/1～3/5，再開航班表單：起飛日預設 3/1；月曆選 3/2 → 抵達日自動變 3/2
  const tidW = fh.split('/')[2];
  await page.evaluate(async (tid) => { const s = await import('./js/store.js'); await s.patch(tid, { startDate: '2031-03-01', endDate: '2031-03-05' }); }, tidW);
  await clickText('.fl-addbtn', '加一段航班');
  await page.waitForSelector('.fl-form .date-pick', { timeout: 5000 }).catch(() => {});
  const fl = await page.evaluate(() => {
    const form = document.querySelector('.fl-form');
    if (!form) return null;
    const fr = form.getBoundingClientRect();
    const ins = [...form.querySelectorAll('input[type=time], .date-pick')];
    return {
      native: form.querySelectorAll('input[type=date]').length, time: form.querySelectorAll('input[type=time]').length, picks: form.querySelectorAll('.date-pick').length,
      inside: ins.every((i) => i.getBoundingClientRect().right <= fr.right + 0.5),
      appearance: [...form.querySelectorAll('input[type=time]')].map((i) => getComputedStyle(i).webkitAppearance || getComputedStyle(i).appearance),
      dep: form.querySelector('.date-pick[data-k=depDate]')?.textContent || '', arr: form.querySelector('.date-pick[data-k=arrDate]')?.textContent || '',
      save: form.querySelector('button[type=submit]')?.textContent.trim() || '',
    };
  });
  yes(fl && fl.native === 0 && fl.time === 2 && fl.picks === 2 && fl.inside && fl.appearance.every((x) => x === 'none') && fl.save === '儲存' && fl.dep.includes('3/1') && !fl.arr.includes('3/'),
    'L01 航班表單：日期改成自訂月曆（沒有原生日期框）、時間是原生框（拿掉 iOS 外觀），都在卡片裡；起飛日預設行程第一天 3/1（抵達日不憑空預填，選了起飛日才帶）；送出鈕「儲存」', J(fl));
  const pickDay = async (sel, labels) => {
    await page.evaluate((s) => document.querySelector(s)?.click(), sel);
    await page.waitForSelector('.cal-card', { timeout: 5000 }).catch(() => {});
    const info = await page.evaluate(() => ({ trip: document.querySelectorAll('.cal-card .cal-trip').length, title: document.querySelector('.cal-card .modal-title')?.textContent || '' }));
    for (const l of labels) await page.evaluate((x) => document.querySelector(`.cal-card [aria-label="${x}"]`)?.click(), l);
    await page.evaluate(() => [...document.querySelectorAll('.cal-card .btn-primary')].find((b) => !b.disabled)?.click());
    await sleep(200);
    return info;
  };
  const c1 = await pickDay('.fl-form .date-pick[data-k=depDate]', ['3 月 2 日']);
  const fl2 = await page.evaluate(() => ({ dep: document.querySelector('.fl-form .date-pick[data-k=depDate]')?.textContent || '', arr: document.querySelector('.fl-form .date-pick[data-k=arrDate]')?.textContent || '' }));
  yes(c1.trip === 5 && fl2.dep.includes('3/2') && fl2.arr.includes('3/2'),
    'W02 航班日期用月曆：行程那 5 天標出來；起飛選 3/2 → 抵達日自動帶 3/2', J({ c1, fl2 }));
  await clickText('.fl-actions .btn', '取消');
  await clickText('.setup-next', '下一步');
  await page.waitForFunction(() => location.hash.includes('/stays'), { timeout: 10000 }).catch(() => {});
  const w2 = await wz();
  const sh = w2.hash, sNext = w2.next;
  // 住宿：入住→退房同一個區間月曆
  await clickText('.stay-addbtn', '加一間住宿');
  await page.waitForSelector('.stay-form .date-pick', { timeout: 5000 }).catch(() => {});
  const c2 = await pickDay('.stay-form .date-pick', ['3 月 1 日', '3 月 3 日']);
  const st2 = await page.evaluate(() => ({ btn: document.querySelector('.stay-form .date-pick')?.textContent || '', native: document.querySelectorAll('.stay-form input[type=date]').length,
    ci: document.querySelector('.stay-form input[data-k=checkIn]')?.value, co: document.querySelector('.stay-form input[data-k=checkOut]')?.value }));
  yes(w2.on.includes('住宿') && w2.tabsHidden && w2.title === '設定新旅程' && c2.trip === 5 && st2.native === 0 && st2.btn.includes('3/1 → 3/3') && st2.btn.includes('2') && st2.ci === '2031-03-01' && st2.co === '2031-03-03',
    'W03 精靈第 2 步「住宿」：入住→退房一個區間月曆（行程日期標出來），選 3/1、3/3 → 「3/1 → 3/3・2 晚」', J({ w2, c2, st2 }));
  await clickText('.stay-actions .btn', '取消');
  // W06（2026-12-11 Yolin「住宿選日期時，已有安排住宿的日期用其他顏色」）：這趟已有一間 3/1→3/3（住 3/1、3/2 兩晚）→
  // 再加一間時那兩晚換底色、下面說明「灰底＝已有住宿」；選 3/2→3/4 碰到 → 講是哪一間（不擋）；選 3/3→3/5（退房那天接著住）→ 不講
  const stayId = await page.evaluate(async () => { const st = await import('./js/stays.js'); const r = await st.saveStay(location.hash.split('/')[2], { name: '合成一館', checkIn: '2031-03-01', checkOut: '2031-03-03' }); return r && r.id; });
  await sleep(300);
  await clickText('.stay-addbtn', '加一間住宿');
  await page.waitForSelector('.stay-form .date-pick', { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => document.querySelector('.stay-form .date-pick')?.click());
  await page.waitForSelector('.cal-card', { timeout: 5000 }).catch(() => {});
  const tapDay = (x) => page.evaluate((l) => document.querySelector(`.cal-card [aria-label="${l}"]`)?.click(), x);
  const calNow = () => page.evaluate(() => ({ busy: [...document.querySelectorAll('.cal-card .cal-busy')].map((b) => b.textContent),
    sum: document.querySelector('.cal-card .cal-summary')?.textContent || '', warn: document.querySelector('.cal-card .cal-busy-warn')?.textContent || '' }));
  const b0 = await calNow();
  await tapDay('3 月 2 日'); await tapDay('3 月 4 日');
  const b1 = await calNow();
  await tapDay('3 月 3 日'); await tapDay('3 月 5 日');
  const b2 = await calNow();
  await page.evaluate(() => [...document.querySelectorAll('.cal-card .btn')].find((b) => b.textContent.trim() === '取消')?.click());
  await clickText('.stay-actions .btn', '取消');
  await page.evaluate(async (id) => { const st = await import('./js/stays.js'); await st.removeStay(id); }, stayId);
  yes(J(b0.busy) === J(['1', '2']) && b0.sum.includes('灰底＝已有住宿') && !b0.warn && b1.warn.includes('合成一館') && !b2.warn,
    'W06 住宿月曆：這趟已有住宿的那幾晚（3/1、3/2；退房日不算）換底色並說明；選的晚上碰到就講是哪一間、退房日接著住不講', J({ b0, b1, b2 }));
  await clickText('.setup-next', '下一步');
  await page.waitForFunction(() => location.hash.includes('/findspot'), { timeout: 10000 }).catch(() => {});
  const w3 = await wz();
  const zh = w3.hash;
  // 2026-12-24 右上角也有一顆「✓ 完成」（讀出來是「完成，去看行程」），不用滑到最底下
  const done = await page.evaluate(() => [...document.querySelectorAll('#view button')].find((b) => b.textContent.includes('完成'))?.textContent || '');
  const topDone = await page.evaluate(() => { const b = document.getElementById('topActionBtn'); return b ? `${b.textContent}｜${b.getAttribute('aria-label') || ''}` : ''; });
  yes(w3.on.includes('景點') && w3.tabsHidden && w3.title === '設定新旅程' && done.includes('去看行程') && topDone === '✓完成｜完成，去看行程',
    'W04 精靈第 3 步「景點」（找景點）：同一條進度條、導覽列還是藏著、底下「✔ 完成，去看行程」、右上角也有「完成」', J({ w3, done, topDone }));
  yes(fh.includes('/flights') && fNext.includes('住宿') && sh.includes('/stays') && sNext.includes('景點') && zh.endsWith('/findspot?day=1&setup=1'),
    'C05 精靈：航班頁 →「下一步：住宿」→ 住宿頁 →「下一步：景點」→ 找景點第 1 天', J({ fh, fNext, sh, sNext, zh }));
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('去看行程'))?.click());
  await page.waitForFunction(() => location.hash.endsWith('/itinerary'), { timeout: 10000 }).catch(() => {});
  const w5 = await page.evaluate(() => ({ hash: location.hash, tabsHidden: getComputedStyle(document.getElementById('tabbar')).display === 'none' }));
  yes(w5.hash.endsWith('/itinerary') && !w5.tabsHidden, 'W05 按「完成，去看行程」→ 結束精靈、進行程分頁、底部導覽列回來', J(w5));
  const t5 = zh.split('/')[2];
  const shown = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    const tr = s.get(tid);
    await s.patch(tid, { startDate: '2031-03-01', endDate: '2031-03-05' });
    // 第 3、4 天故意不排景點：沒景點的那天也要畫出來（只有航班列、今晚住）；第 5 天什麼都沒有（5 天 4 夜只列 3 天的 bug，2026-12-10 12:16 定案順序 5）
    for (let d = 1; d <= 2; d++) await s.put({ id: 'synthSpot' + d, type: 'spot', tripId: tid, name: '合成景點' + d, day: d, order: 1 });
    await s.put({ id: 'synthStay', type: 'stay', tripId: tid, name: '合成飯店', checkIn: '2031-03-01', checkOut: '2031-03-03', address: '', note: '' });
    await s.put({ id: 'synthStay2', type: 'stay', tripId: tid, name: '合成民宿', checkIn: '2031-03-03', checkOut: '2031-03-04', address: '', note: '' });
    await s.put({ id: 'synthFlight2', type: 'flight', tripId: tid, flightNo: 'ZZ456', depDate: '2031-03-04', depTime: '18:00', depPlace: '', arrDate: '2031-03-04', arrTime: '22:10', arrPlace: '', note: '' });
    await s.put({ id: 'synthFlight', type: 'flight', tripId: tid, flightNo: 'ZZ123', depDate: '2031-03-01', depTime: '08:30', depPlace: '', arrDate: '2031-03-01', arrTime: '12:40', arrPlace: '', note: '' });
    location.hash = '#/';
    await new Promise((r) => setTimeout(r, 300));
    location.hash = `#/trip/${tid}/itinerary`;
    await new Promise((r) => setTimeout(r, 2500));
    const days = {};
    for (const sec of document.querySelectorAll('.itin-day')) {
      days[sec.dataset.day] = {
        stay: [...sec.querySelectorAll('.itin-stay-night')].map((x) => x.textContent),
        meta: sec.querySelector('.dc-meta')?.textContent || '',
        flight: [...sec.querySelectorAll('.itin-flight')].map((x) => x.textContent),
        // v1.133.0：一班一張卡——每張卡的班號、兩頭（時間＋起飛／抵達）、吉祥物、有沒有橫向溢出
        fcard: [...sec.querySelectorAll('.itin-flight')].map((x) => ({ no: x.querySelector('.if-no')?.textContent || '',
          ends: [...x.querySelectorAll('.if-end')].map((e) => [e.querySelector('.if-time')?.textContent || '', e.querySelector('.if-lbl')?.textContent || '']),
          mascot: x.querySelectorAll('.gl-mascot[data-mascot]').length, line: x.querySelectorAll('.if-line').length, over: x.scrollWidth > x.clientWidth + 1 })),
        lastIsStay: (() => { const kids = [...(sec.querySelector('.dc-inner')?.children || [])]; const iS = kids.findIndex((k) => k.classList.contains('itin-stay-night')); const iT = kids.findIndex((k) => !k.classList.contains('itin-extra')); return iT >= 0 && iS > iT; })(),
      };
    }
    return { days, spots: s.spotsOf(tid).length, title: tr && tr.title };
  }, t5);
  const d = shown.days;
  // L02（2026-12-10 Yolin 實機）：旅程設定的日期按鈕內容太長（12/13 – 12/22・共 10 天 9 夜）時換行、不被切；320px＋大字級最壞情況
  await page.setViewport({ width: 320, height: 844 });
  const l2 = await page.evaluate(async (tid) => {
    const s = await import('./js/store.js');
    await s.patch(tid, { startDate: '2031-12-13', endDate: '2031-12-22' });
    document.documentElement.dataset.fs = 'l';
    location.hash = '#/';
    await new Promise((r) => setTimeout(r, 300));
    location.hash = `#/trip/${tid}/settings`;
    await new Promise((r) => setTimeout(r, 1500));
    const row = [...document.querySelectorAll('.setting-row')].find((r) => r.textContent.includes('旅程日期'));
    const b = row && row.querySelector('button');
    if (!b) return null;
    const out = { text: b.textContent, sw: b.scrollWidth, cw: b.clientWidth, right: b.getBoundingClientRect().right, vw: innerWidth };
    document.documentElement.dataset.fs = 'm';
    return out;
  }, t5);
  // N01～N03（2026-12-10 12:16 定案順序 8）：同樣 320px＋大字級——住宿卡「入住／退房」、月曆摘要「共 10 天 9 夜」每一段不在中間斷行；
  // 旅程設定的進階（金鑰）預設收起來
  const n0 = await page.evaluate(async (tid) => {
    const one = (el) => el.getClientRects().length === 1;
    document.documentElement.dataset.fs = 'l';
    const adv = document.querySelector('details.adv-keys');
    const out = { adv: !!adv, advOpen: adv ? adv.open : null, advSum: adv?.querySelector('summary')?.textContent || '', advHasKeys: !!adv?.querySelector('.setting-row, button') };
    location.hash = `#/trip/${tid}/stays`;
    await new Promise((r) => setTimeout(r, 1200));
    const sd = [...document.querySelectorAll('.stay-dates')];
    out.stay = sd.map((p) => ({ text: p.textContent, nw: [...p.querySelectorAll('.nw')].map((x) => ({ t: x.textContent, one: one(x) })) }));
    const { pickDateRange } = await import('./js/daterange.js');
    const pr = pickDateRange({ start: '2031-12-13', end: '2031-12-22' });
    await new Promise((r) => setTimeout(r, 400));
    const sum = document.querySelector('.cal-summary');
    out.sum = sum ? { text: sum.textContent, nw: [...sum.querySelectorAll('.nw')].map((x) => ({ t: x.textContent, one: one(x) })) } : null;
    [...document.querySelectorAll('.modal-card button')].find((b) => b.textContent === '取消')?.click();
    await pr;
    document.documentElement.dataset.fs = 'm';
    return out;
  }, t5);
  const stayDone = n0.stay.find((x) => x.text.includes('退房'));
  yes(stayDone && stayDone.nw.length >= 2 && stayDone.nw.every((x) => x.one) && stayDone.nw.some((x) => x.t.endsWith('退房')) && /入住 → .* 退房/.test(stayDone.text),
    'N01 住宿卡「3/1 入住 → 3/3 退房」：每一段不換行（不會斷成「退／房」），字照舊', J(n0.stay));
  yes(n0.sum && n0.sum.text.includes('共 10 天 9 夜') && n0.sum.nw.length === 2 && n0.sum.nw.every((x) => x.one),
    'N02 月曆摘要「12/13 – 12/22　共 10 天 9 夜」：兩段各自不換行（不會斷成「4／夜」）', J(n0.sum));
  yes(n0.adv && n0.advOpen === false && n0.advSum.includes('進階') && n0.advHasKeys,
    'N03 旅程設定的「進階：自帶金鑰」預設收起來（金鑰卡在裡面、打開才看到）', J(n0));
  // N04：打開「進階」之後頁面重畫（金鑰卡存好會 refreshPage）→ 還是開著；換到別的行程照舊收著
  const n4 = await page.evaluate(async (tid) => {
    location.hash = `#/trip/${tid}/settings`;
    await new Promise((r) => setTimeout(r, 1200));
    const d0 = document.querySelector('details.adv-keys');
    if (!d0) return null;
    d0.querySelector('summary').click();
    await new Promise((r) => setTimeout(r, 200));
    const opened = d0.open;
    location.hash = '#/'; await new Promise((r) => setTimeout(r, 400));
    location.hash = `#/trip/${tid}/settings`; await new Promise((r) => setTimeout(r, 1200));
    const d1 = document.querySelector('details.adv-keys');
    const out = { opened, sameEl: d0 === d1, after: d1 ? d1.open : null };
    d1.querySelector('summary').click();      // 收回去，免得影響後面
    return out;
  }, t5);
  yes(n4 && n4.opened && !n4.sameEl && n4.after === true,
    'N04 打開「進階」後整頁重畫：還是開著（不會一按金鑰卡就收回去）', J(n4));
  // R01：住宿改過名稱（表單清了 placeId）→ 舊 placeId、座標一起清；只改備註（placeId 照帶）→ 都留著
  const rn1 = await page.evaluate(async (tid) => {
    const st = await import('./js/stays.js'); const s = await import('./js/store.js');
    const mk = async (nm) => { const rec = await st.saveStay(tid, { name: nm, checkIn: '', checkOut: '', address: 'x', note: '', placeId: 'gp-' + nm, lat: 43.1, lng: 141.3 }); return s.get(rec.id || rec); };
    const a = await mk('合成甲'); const b = await mk('合成乙');
    await st.saveStay(tid, { ...a, note: '只改備註' }, a);
    await st.saveStay(tid, { ...b, name: '合成乙改', placeId: '', lat: null, lng: null }, b);
    const a2 = s.get(a.id), b2 = s.get(b.id);
    const out = { a: { pid: a2.placeId, lat: a2.lat, note: a2.note }, b: { pid: b2.placeId, lat: b2.lat, name: b2.name } };
    await st.removeStay(a.id); await st.removeStay(b.id);
    return out;
  }, t5);
  yes(rn1.a.pid === "gp-合成甲" && rn1.a.lat === 43.1 && rn1.a.note === "只改備註" && !rn1.b.pid && rn1.b.lat == null && rn1.b.name === "合成乙改",
    "R01 住宿只改備註：Google 的 placeId、座標留著；改了名稱：一起清掉", J(rn1));
  // H01～H03（2026-12-10 定案順序 8「灰色說明只留一行或收進 ⓘ」）：390px 寬、中字級——旅程設定（含打開的進階）、航班頁的灰色說明每段一行；
  // ⓘ 點了才展開補充、再點收起；開關列裡點 ⓘ 不會順便切開關
  await page.setViewport({ width: 390, height: 844 });   // 上面 N0～R01 在 320px；H 段量 390px
  const hl = await page.evaluate(async (tid) => {
    const lines = (el) => { const cs = getComputedStyle(el); const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4; return Math.round(el.getBoundingClientRect().height / lh); };
    const grab = () => [...document.querySelectorAll('#view .hint1')].filter((x) => x.offsetParent).map((x) => ({ t: x.querySelector('.hint1-t')?.textContent || '', n: lines(x) }));
    location.hash = `#/trip/${tid}/settings`; await new Promise((r) => setTimeout(r, 1200));
    document.querySelectorAll('details.adv-keys').forEach((d) => { d.open = true; });
    await new Promise((r) => setTimeout(r, 300));
    const set = grab();
    // 地點分享那一列在 label 開關裡：點 ⓘ 展開、開關不變
    const row = [...document.querySelectorAll('.switch-row, .setting-row, #view div')].find((r) => r.querySelector('.hint-i') && r.querySelector('input[type=checkbox]'));
    const cb = row && row.querySelector('input[type=checkbox]'); const ib = row && row.querySelector('.hint-i');
    const before = cb ? cb.checked : null;
    ib?.click(); await new Promise((r) => setTimeout(r, 100));
    const more = ib?.parentElement.querySelector('.hint-more');
    const open1 = more ? !more.hidden && more.offsetHeight > 0 : null, aria1 = ib?.getAttribute('aria-expanded');
    ib?.click(); await new Promise((r) => setTimeout(r, 100));
    const sw = { found: !!row, toggled: cb ? cb.checked !== before : null, open1, aria1, closed: more ? more.hidden : null, aria2: ib?.getAttribute('aria-expanded') };
    // H04（2026-12-11 10:01 Yolin：「設定頁面中驚嘆號按了之後驚嘆號位子會往右移，應該固定在原位」）：
    // 這一頁（含打開的進階）與航班頁每一顆看得到的 ⓘ，按下去展開前後位置都不動（±1px）；母體要非空
    const still = async () => {
      const out = [];
      for (const b of [...document.querySelectorAll('#view .hint-i')].filter((x) => x.offsetParent)) {
        const r0 = b.getBoundingClientRect();
        b.click(); await new Promise((r) => setTimeout(r, 80));
        const r1 = b.getBoundingClientRect();
        const opened = b.getAttribute('aria-expanded') === 'true';
        b.click(); await new Promise((r) => setTimeout(r, 40));
        out.push({ t: (b.parentElement.querySelector('.hint1-t')?.textContent || '').slice(0, 14), dx: Math.round(r1.left - r0.left), dy: Math.round(r1.top - r0.top), opened });
      }
      return out;
    };
    const mvSet = await still();
    document.querySelectorAll('details.adv-keys').forEach((d) => { d.open = false; });
    location.hash = `#/trip/${tid}/flights`; await new Promise((r) => setTimeout(r, 1200));
    const fl = grab();
    const mvFl = await still();
    return { set, sw, fl, mv: [...mvSet, ...mvFl] };
  }, t5);
  yes(hl.mv.length >= 3 && hl.mv.every((x) => x.opened && Math.abs(x.dx) <= 1 && Math.abs(x.dy) <= 1),
    `H04 每一顆 ⓘ 按下去展開時位置不動（旅程設定含進階、航班頁，共 ${hl.mv.length} 顆）`, J(hl.mv.filter((x) => !(x.opened && Math.abs(x.dx) <= 1 && Math.abs(x.dy) <= 1))));
  yes(hl.set.length >= 6 && hl.set.every((x) => x.n === 1),
    'H01 旅程設定的灰色說明（含打開的進階）每段都只佔一行（390px）', J(hl.set));
  yes(hl.sw.found && hl.sw.toggled === false && hl.sw.open1 === true && hl.sw.aria1 === 'true' && hl.sw.closed === true && hl.sw.aria2 === 'false',
    'H02 點 ⓘ 展開補充、再點收起；開關列裡點 ⓘ 不會順便切開關', J(hl.sw));
  yes(hl.fl.length === 1 && hl.fl[0].n === 1 && hl.fl[0].t.includes('當地時間'),
    'H03 航班頁底下的說明只留一行「時間填機票上的當地時間。」，其餘收進 ⓘ', J(hl.fl));
  await page.setViewport({ width: 390, height: 844 });
  yes(l2 && l2.text === '12/13–22・10\u00a0天' && l2.sw <= l2.cw + 1 && l2.right <= l2.vw,
    'L02 旅程設定的日期按鈕：短格式「12/13–22・10 天」（數字和「天」不拆開），整段看得到、不超出畫面', J(l2));
  yes(d['1'] && d['2'] && d['3'] && d['1'].stay.length === 1 && d['1'].stay[0].includes('今晚住 合成飯店') && d['2'].stay.length === 1 && d['2'].stay[0].includes('合成飯店')
      && !d['3'].stay.some((x) => x.includes('合成飯店')) && d['1'].lastIsStay && shown.spots === 2,
    'C05 住宿設一次（3/1 入住、3/3 退房）：第 1、2 天最後都有「🏨 今晚住 合成飯店」，退房那天沒有；不是景點（景點還是 2 個）', J(shown));
  yes(d['1'] && d['1'].flight.length === 1 && d['1'].flight[0].includes('ZZ123') && d['1'].flight[0].includes('08:30') && d['1'].flight[0].includes('抵達') && d['2'].flight.length === 0,
    'C05 航班出現在起飛、抵達那天（起飛 08:30、抵達 12:40），別天沒有', J(d));
  // C08（v1.133.0；Yolin 2026-12-16：起飛、抵達合併成一張，方框裡加吉祥物小圖）：同一天起降的一班＝一張卡，
  // 班號一格、左邊「08:30／起飛」、右邊「12:40／抵達」、中間一條線、一隻吉祥物、不溢出
  const fc1 = d['1'] && d['1'].fcard[0];
  yes(!!fc1 && d['1'].fcard.length === 1 && fc1.no === 'ZZ123' && J(fc1.ends) === J([['08:30', '起飛'], ['12:40', '抵達']]) && fc1.mascot === 1 && fc1.line === 1 && !fc1.over,
    'C08 同一天起飛、抵達的航班合成一張卡：班號、「08:30 起飛」「12:40 抵達」各一格、一隻吉祥物，沒有溢出', J(d['1'] && d['1'].fcard));
  yes(d['3'] && d['3'].stay.length === 1 && d['3'].stay[0].includes('今晚住 合成民宿') && d['3'].meta.includes('還沒安排')
      && d['4'] && d['4'].flight.length === 1 && d['4'].flight[0].includes('ZZ456') && d['4'].stay.length === 0,
    'C06 還沒排景點的那天也畫出來：第 3 天只有「今晚住 合成民宿」、寫「還沒安排」；第 4 天只有回程航班', J({ d3: d['3'], d4: d['4'] }));
  yes(d['5'] && d['5'].meta.includes('還沒安排') && d['5'].flight.length === 0 && d['5'].stay.length === 0 && Object.keys(d).length === 5,
    'C07 5 天的行程 5 天都列出來：第 5 天什麼都沒有也在、寫「還沒安排」', J({ days: Object.keys(d), d5: d['5'] }));
  // H05（2026-12-11 10:30 Yolin：「設定頁面的徹底忘記功能按了之後畫面沒有刷新，確定刪除後還會顯示在頁面上」）：
  // 設定頁「從這台手機移除過的旅程」兩筆，按第一筆的「徹底忘掉」→ 確定 → 不重新整理，畫面就只剩另一筆；存的清單也只剩那一筆
  // （原因：重畫用的是設定頁函式本身、沒帶參數，一呼叫就丟例外；同頁其他「改完重畫」的地方是同一個寫法）
  const h05 = await page.evaluate(async () => {
    const db = await import('./js/db.js');
    await db.metaSet('removedGroups', [{ groupId: 'g-h05-a', secret: 'x', title: '合成忘掉甲', tripId: 't-a' }, { groupId: 'g-h05-b', secret: 'y', title: '合成忘掉乙', tripId: 't-b' }]);
    location.hash = '#/'; await new Promise((r) => setTimeout(r, 600));
    location.hash = '#/settings';
    const names = () => [...document.querySelectorAll('#view .setting-row')].map((r) => r.firstElementChild?.textContent || '').filter((t) => t.startsWith('合成忘掉'));
    for (let i = 0; i < 40 && names().length < 2; i++) await new Promise((r) => setTimeout(r, 150));
    const before = names();
    window.__h05 = 1;
    const row = [...document.querySelectorAll('#view .setting-row')].find((r) => r.firstElementChild?.textContent === '合成忘掉甲');
    [...(row?.querySelectorAll('button') || [])].find((b) => b.textContent.includes('徹底忘掉'))?.click();
    await new Promise((r) => setTimeout(r, 300));
    [...document.querySelectorAll('.modal-card button')].find((b) => b.textContent.trim() === '忘掉')?.click();
    for (let i = 0; i < 30 && names().includes('合成忘掉甲'); i++) await new Promise((r) => setTimeout(r, 150));
    const after = names();
    const kept = ((await db.metaGet('removedGroups')) || []).map((x) => x.title);
    await db.metaSet('removedGroups', []);
    return { before, after, kept, sameDoc: window.__h05 === 1 };
  });
  yes(h05.before.length === 2 && h05.after.length === 1 && h05.after[0] === '合成忘掉乙' && h05.kept.length === 1 && h05.kept[0] === '合成忘掉乙' && h05.sameDoc,
    'H05 設定頁「徹底忘掉」確定後畫面立刻少那一筆（不用重新整理），存的清單也真的刪了', J(h05));
  // M01（2026-12-10 12:16 定案 3）：建立者就是旅伴名單裡的「我」——兩位以上旅伴也不再問「這是誰的手機」；名單裡沒有「我」才問（對照）
  const m01 = await page.evaluate(async () => {
    const s = await import('./js/store.js'); const { uuid } = await import('./js/ids.js'); const c = await import('./js/claim.js');
    const mk = async (names) => {
      const gid = uuid(), tid = uuid(); const ids = {};
      await s.put({ id: gid, type: 'group', name: '合成旅伴' });
      for (const n of names) { ids[n] = uuid(); await s.put({ id: ids[n], type: 'member', groupId: gid, displayName: n }); }
      await s.put({ id: tid, type: 'trip', groupId: gid, title: '合成認我', startDate: '', endDate: '', allowWiki: false });
      return { tid, ids };
    };
    const a = await mk(['我', '阿公', '小美']);
    // 問了的話（錯的行為）這裡會一直等人點——等 1.5 秒就看畫面，再把對話框關掉
    const got = await Promise.race([c.claimAsCreator(a.tid), new Promise((r) => setTimeout(() => r('timeout'), 1500))]);
    const noModal = !document.querySelector('.modal-card');
    if (!noModal) [...document.querySelectorAll('.modal-card button')].find((x) => x.textContent.includes('我'))?.click();
    await new Promise((r) => setTimeout(r, 300));
    const b = await mk(['媽媽', '爸爸']);
    const pending = c.claimAsCreator(b.tid);
    await new Promise((r) => setTimeout(r, 600));
    const asked = !!document.querySelector('.modal-card');
    [...document.querySelectorAll('.modal-card button')].find((x) => x.textContent.includes('媽媽'))?.click();
    await Promise.race([pending, new Promise((r) => setTimeout(r, 2000))]);
    return { me: got === a.ids['我'], active: s.activeMemberId ? s.activeMemberId(a.tid) === a.ids['我'] : null, noModal, asked };
  });
  yes(m01.me && m01.noModal && m01.asked,
    'M01 建立者自動認成名單裡的「我」（三位旅伴也不問）；對照：名單裡沒有「我」才跳「這是誰的手機」', J(m01));
} catch (e) {
  fail++; console.log('✗ 例外：' + (e && e.stack || e));
} finally {
  await browser.close().catch(() => {});
  web.kill(); geoSrv.close();
}
console.log(`說明：擋下的對外請求 ${blocked.length} 個（Wikimedia、反查地址等，這支不驗）；免費地圖請求 ${geoHits.length} 個`);
console.log(`${pass} 項通過、${fail} 項失敗（共 ${pass + fail} 項）`);
process.exitCode = fail ? 1 : 0;
