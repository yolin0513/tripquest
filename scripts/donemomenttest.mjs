// 完成時刻的吉祥物＋行程分頁的收合（npm run donemomenttest；會開瀏覽器）
//
// 涵蓋的程式：js/ui.js（toast、toastDone、DONE_POSE）、js/views/stays.js（存好住宿）、js/views/findspot.js（加入景點、精靈「完成，去看行程」）、
//   js/views/trip.js（itinerary 的 mapFold、FOLD_MAP_KEY、itinQuick）、css/style.css（#toast > .toast-pose、.itin-mapfold、.itin-quick）
// 2026-12-11 Yolin「那兩項都做」：
//   (A) 吉祥物出現在完成時刻（住宿存好、加入景點後、精靈完成）：用現有圖、固定尺寸與位置、不擋操作、短暫出現不花俏
//   (B) 行程分頁密度：地圖與播放區可收合、非當天的內容先收起；收合狀態要記住；底部導覽列不改
//
// 驗什麼（編號兩位數，突變的 expect 比訊息開頭）：
//   DM01 住宿頁「加一間住宿」填名字按儲存：提示「已加上去」上緣扣著鬍鬍行李箱（suitcase）；寬度＝新姿勢固定縮放（圖框寬×0.6）、
//        水平置中在提示上、邊線壓在提示上緣（圖底低於提示上緣、不超過 16px）
//   DM02 不擋操作：圖不吃點擊（pointer-events none），圖正中央點下去打到的不是圖；整條提示＋圖沒有蓋到底部分頁列
//   DM03 短暫：約 3 秒後提示收掉，圖也跟著拿掉（#toast 裡沒有圖、宿主 class 也拿掉）
//   DM04 找景點手動輸入「加入」：提示「已加入「…」」上緣是鬍鬍抱地圖（map）
//   DM05 帶圖的提示還在、又來一則別的提示：圖跟著前一則走（新的那則沒有圖）
//   DM06 減少動態效果：圖照樣出現，但整張圖沒有任何動畫在跑
//   DM07 精靈第 3 步（有景點）按「✔ 完成，去看行程」：進行程分頁，提示「新旅程設定好了」上緣是星星（star）
//   DM09 找景點搜不到（沒網路）：「手動輸入」上有湯圓搔頭（前置）→ 從那顆鈕加入：提示只有字（頁面上已經有一張新姿勢，一個畫面一張）
//   DM08 精靈走完但一個景點都沒有：提示只有字；畫面上唯一的新姿勢是「＋ 去安排景點」上的地圖（一個畫面一張）
//   DF01 旅途中（今天是第 2 天）的行程分頁：航班、住宿、待買、調整行程排成一排，不用先點開（2026-12-24；原本收成一列「旅途資訊」）；只顯示今天那一天，別天收著
//   DF02 今天那一天的「路線圖與播放」預設收著（2026-12-11 下午 Yolin「預設關、要有小箭頭」）、還沒建地圖、右邊有箭頭（朝右）
//   DF03 點一下打開：地圖這時才建出來、看得到，記在這支手機（localStorage tripquest.fold.map＝1）；別天跟著開；箭頭轉成朝下
//   DF04 重新打開 App 再進來：照記住的（打開、地圖在）
//   DF05 再點收起：地圖藏起來、記成 0
//   DF06 旅途中：看得到第一站（不用捲）——上面壓扁成標題、四顆、日期列、當天標題
//   DF07 出發前：同一排四顆、同一個位置；底部導覽列照舊五格
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5893;
const ORIGIN = `http://localhost:${WEB}`;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1400);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });

let pass = 0;
const yes = (cond, msg, extra) => { if (cond) { pass++; console.log('✓ ' + msg); } else { console.log('✗ ' + msg + (extra ? '  ' + extra : '')); process.exitCode = 1; } };
const J = (x) => JSON.stringify(x);

async function device() {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 390, height: 844 });
  page.on('pageerror', (e) => { console.log('  [pageerror]', e.message); process.exitCode = 1; });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (u.startsWith(ORIGIN) || /^(data|blob):/.test(u)) { req.continue().catch(() => {}); return; }
    req.respond({ status: 503, contentType: 'text/plain', body: '' }).catch(() => {});   // 不打真網路
  });
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero', { timeout: 20000 }).catch(() => {});
  return { ctx, page };
}

// startOffset：出發日相對今天差幾天；spots：[[天, 名稱]]（合成的地名，不是真地方）
function seed(page, { title, startOffset, dayCount, spots }) {
  return page.evaluate(async (cfg) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const iso = (d) => {
      const x = new Date(); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() + d);
      const p = (n) => String(n).padStart(2, '0');
      return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
    };
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: cfg.title, allowWiki: false, startDate: iso(cfg.startOffset), endDate: iso(cfg.startOffset + cfg.dayCount - 1) });
    let order = 0;
    for (const [day, name] of cfg.spots) {
      await s.put({ id: uuid(), type: 'spot', tripId: tid, name, emoji: '📍', day, order: order++, lat: 23.1 + order * 0.01, lng: 120.2 + order * 0.01 });
    }
    return tid;
  }, { title, startOffset, dayCount, spots });
}

// 提示與圖的量測
const toastPose = (page) => page.evaluate(async () => {
  const t = document.getElementById('toast');
  const p = t && t.querySelector('.toast-pose');
  if (!p) return { has: false, text: t ? t.textContent : '', hidden: t ? t.hidden : null };
  const { peekGeom, POSE_K } = await import('./js/peeks.js');
  const kind = p.getAttribute('data-peek');
  const tr = t.getBoundingClientRect(), pr = p.getBoundingClientRect();
  const cx = pr.left + pr.width / 2, cy = pr.top + pr.height / 2;
  const hit = document.elementFromPoint(cx, cy);
  const tb = document.getElementById('tabbar');
  const br = tb && getComputedStyle(tb).display !== 'none' ? tb.getBoundingClientRect() : null;
  return {
    has: true, kind, text: t.textContent, w: +pr.width.toFixed(1), want: +(peekGeom(kind).w * POSE_K).toFixed(1),
    dx: +Math.abs(cx - (tr.left + tr.width / 2)).toFixed(1), sink: +(pr.bottom - tr.top).toFixed(1),
    pe: getComputedStyle(p).pointerEvents, hitPose: !!hit && p.contains(hit),
    overBar: br ? Math.max(tr.bottom, pr.bottom) > br.top + 0.5 : false,
    anims: p.getAnimations({ subtree: true }).length,
  };
});
const waitPose = (page) => page.waitForFunction(() => document.querySelector('#toast .toast-pose'), { timeout: 4000 }).then(() => true, () => false);

// ---------- (A) 住宿 ----------
{
  const { ctx, page } = await device();
  const tid = await seed(page, { title: '合成之旅', startOffset: 10, dayCount: 3, spots: [[1, '合成甲站']] });
  await page.evaluate((t) => { location.hash = `#/trip/${t}/stays`; }, tid);
  await page.waitForSelector('.stay-addbtn', { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => document.querySelector('.stay-addbtn')?.click());
  await page.waitForSelector('.stay-form input[data-k=name]', { timeout: 5000 }).catch(() => {});
  await page.type('.stay-form input[data-k=name]', '合成旅店');
  await page.evaluate(() => [...document.querySelectorAll('.stay-actions .btn')].find((b) => b.textContent.trim() === '儲存')?.click());
  await waitPose(page);
  let a = await toastPose(page);
  // 住宿頁的「加一間住宿」上固定有一隻（js/perch.js）。v1.142.2（Yolin 12-18）：完成提示只出來一下子，照樣帶行李箱鬍鬍
  const perch = await page.evaluate(() => document.querySelectorAll('#app .pose-host > .gl-peek').length);
  yes(a.has && a.kind === 'suitcase' && a.text.includes('已加上去') && perch === 1, 'DM00 住宿頁按鈕上本來就有一隻：存好時提示照樣帶行李箱鬍鬍（按鈕上那隻還在）', J({ a, perch }));
  // 提示上那一隻的樣子，到沒有別隻的頁面量
  await page.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=1`; }, tid);
  await page.waitForSelector('.fs-bar input', { timeout: 10000 }).catch(() => {});
  await page.evaluate(async () => { const u = await import('./js/ui.js'); u.toastDone('已加上去', 'stay'); });
  await waitPose(page);
  a = await toastPose(page);
  yes(a.has && a.kind === 'suitcase' && a.text.includes('已加上去') && Math.abs(a.w - a.want) <= 1 && a.dx <= 2 && a.sink > 0 && a.sink <= 16,
    'DM01 住宿的完成提示「已加上去」上緣扣著行李箱鬍鬍，固定縮放、置中、邊線壓在提示上緣', J(a));
  yes(a.has && a.pe === 'none' && !a.hitPose && !a.overBar, 'DM02 不擋操作：圖不吃點擊、正中央點到的不是圖；沒蓋到底部分頁列', J(a));
  await sleep(3300);
  const gone = await page.evaluate(() => { const t = document.getElementById('toast'); return { hidden: t.hidden, pose: !!t.querySelector('.toast-pose'), cls: t.className }; });
  yes(gone.hidden && !gone.pose && !/pose-host|has-peek/.test(gone.cls), 'DM03 約 3 秒後提示收掉、圖跟著拿掉', J(gone));

  // DM05 帶圖的提示還在、又來一則別的
  await page.evaluate(async () => { const u = await import('./js/ui.js'); u.toastDone('合成完成', 'stay'); });
  await waitPose(page);
  await page.evaluate(async () => { const u = await import('./js/ui.js'); u.toast('合成別則'); });
  await sleep(300);
  const r5 = await toastPose(page);
  r5.cls = await page.evaluate(() => document.getElementById('toast').className);
  yes(!r5.has && r5.text === '合成別則' && !/pose-host|has-peek/.test(r5.cls), 'DM05 又來一則別的提示：圖跟著前一則走（宿主的 class 也拿掉）', J(r5));

  // DM06 減少動態效果
  await sleep(2800);
  await page.evaluate(async () => { document.documentElement.classList.add('reduce-motion'); const u = await import('./js/ui.js'); u.toastDone('合成完成二', 'stay'); });
  await waitPose(page);
  await sleep(150);
  const r6 = await toastPose(page);
  yes(r6.has && r6.anims === 0, 'DM06 減少動態效果：圖照樣出現、沒有動畫在跑', J(r6));
  await page.evaluate(() => document.documentElement.classList.remove('reduce-motion'));
  await sleep(2800);

  // DM04 找景點手動輸入
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('手動輸入地點'))?.click());
  await page.waitForSelector('.fs-manual input', { timeout: 5000 }).catch(() => {});
  await page.type('.fs-manual input', '合成小店');
  await page.evaluate(() => [...document.querySelectorAll('.fs-manual .btn-primary')].find((b) => b.textContent.includes('加入'))?.click());
  await waitPose(page);
  const r4 = await toastPose(page);
  yes(r4.has && r4.kind === 'map' && r4.text.includes('已加入「合成小店」') && r4.pe === 'none', 'DM04 加入景點：提示上緣是抱地圖的鬍鬍', J(r4));

  // DM09 頁面上已經有別張新姿勢
  await sleep(3000);
  await page.evaluate(() => { const i = document.querySelector('.fs-bar input'); i.value = '合成無此地'; document.querySelector('.fs-bar button').click(); });
  await page.waitForFunction(() => document.querySelector('.empty .fs-manual.pose-host'), { timeout: 15000 }).catch(() => {});
  const pre9 = await page.evaluate(() => [...document.querySelectorAll('#app .pose-host > .gl-peek')].map((p) => p.getAttribute('data-peek')));
  await page.evaluate(() => document.querySelector('.empty .fs-manual')?.click());
  await page.waitForSelector('.fs-manual input', { timeout: 5000 }).catch(() => {});
  await page.evaluate(() => [...document.querySelectorAll('.fs-manual .btn-primary')].find((b) => b.textContent.includes('加入'))?.click());
  await page.waitForFunction(() => document.getElementById('toast').textContent.includes('合成無此地'), { timeout: 5000 }).catch(() => {});
  await sleep(600);
  const r9 = await toastPose(page);
  yes(J(pre9) === J(['puzzle']) && !r9.has && r9.text.includes('已加入「合成無此地」'), 'DM09 頁面上已經有湯圓搔頭：加入後提示只有字', J({ pre9, r9 }));
  await ctx.close();
}

// ---------- (A) 精靈完成 ----------
{
  const { ctx, page } = await device();
  const tid = await seed(page, { title: '合成精靈', startOffset: 20, dayCount: 2, spots: [[1, '合成乙站']] });
  await page.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=1&setup=1`; }, tid);
  await page.waitForSelector('.fs-bar input', { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('去看行程'))?.click());
  await page.waitForFunction(() => location.hash.endsWith('/itinerary'), { timeout: 10000 }).catch(() => {});
  await waitPose(page);
  const r7 = await toastPose(page);
  yes(r7.has && r7.kind === 'star' && r7.text === '新旅程設定好了', 'DM07 精靈完成（有景點）：進行程分頁、提示上緣是星星', J(r7));
  await sleep(3000);
  const t2 = await seed(page, { title: '合成空精靈', startOffset: 20, dayCount: 2, spots: [] });
  await page.evaluate((t) => { location.hash = `#/trip/${t}/findspot?day=1&setup=1`; }, t2);
  await page.waitForSelector('.fs-bar input', { timeout: 10000 }).catch(() => {});
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.includes('去看行程'))?.click());
  await page.waitForFunction(() => location.hash.endsWith('/itinerary') && document.querySelector('.itin-edit'), { timeout: 10000 }).catch(() => {});
  await sleep(900);
  const r8 = await page.evaluate(() => ({ text: document.getElementById('toast').textContent, inToast: !!document.querySelector('#toast .gl-peek'),
    poses: [...document.querySelectorAll('.pose-host > .gl-peek')].map((p) => p.getAttribute('data-peek')) }));
  yes(r8.text === '新旅程設定好了' && !r8.inToast && J(r8.poses) === J(['map']), 'DM08 精靈走完沒有景點：提示只有字，畫面上只有「去安排景點」上那一張', J(r8));
  await ctx.close();
}

// ---------- (B) 收合 ----------
{
  const { ctx, page } = await device();
  const tid = await seed(page, { title: '合成途中', startOffset: -1, dayCount: 3, spots: [[1, '合成一'], [1, '合成二'], [2, '合成三'], [2, '合成四'], [3, '合成五']] });
  const goItin = async () => {
    await page.evaluate((t) => { location.hash = `#/trip/${t}/itinerary`; }, tid);
    await page.waitForSelector('.itin-day', { timeout: 10000 }).catch(() => {});
    await sleep(500);
  };
  const st = () => page.evaluate(() => {
    // 收著的 <details> 裡面的東西 Chrome 用 content-visibility 藏（getClientRects 照樣有框），所以用 checkVisibility 判斷
    const vis = (e) => !!e && e.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true });
    const quick = [...document.querySelectorAll('#itin-pane-plan .itin-quick button')].filter(vis);
    const stop1 = document.querySelector('.itin-day.open .tl-item');
    const days = [...document.querySelectorAll('.itin-day')].map((d) => ({ day: d.dataset.day, open: d.classList.contains('open'), shown: vis(d.querySelector('.dc-body')) }));
    const today = document.querySelector('.itin-day.open');
    const mf = today && today.querySelector('.itin-mapfold');
    return {
      quick: quick.map((b) => b.textContent), quickY: quick.length ? Math.round(quick[0].getBoundingClientRect().top + scrollY) : -1, folds: document.querySelectorAll('#itin-pane-plan details:not(.itin-mapfold)').length,
      stop1: stop1 ? Math.round(stop1.getBoundingClientRect().top + scrollY) : -1, tabTop: Math.round(document.getElementById('tabbar').getBoundingClientRect().top),
      days, mf: !!mf, mfOpen: !!mf && mf.open, mapBuilt: !!mf && !!mf.querySelector('.daymap'), mapShown: !!mf && vis(mf.querySelector('.daymap')),
      allMf: [...document.querySelectorAll('.itin-mapfold')].map((x) => x.open),
      key: localStorage.getItem('tripquest.fold.map'),
      tabs: document.querySelectorAll('#tabbar .tab, #tabbar button, #tabbar a').length,
      // 箭頭：summary 的 ::after 有畫（content 不是 none、有框線）＋轉的角度（收著 -45°＝朝右、打開 45°＝朝下）
      arrow: arrowOf(mf && mf.querySelector(':scope > summary')),
    };
    function arrowOf(sum) {
      if (!sum) return null;
      const a = getComputedStyle(sum, '::after');
      if (a.content === 'none' || a.content === 'normal' || !(parseFloat(a.borderRightWidth) > 0)) return 'none';
      const m = /matrix\(([^,]+),\s*([^,]+)/.exec(a.transform || '');
      return m ? Math.round(Math.atan2(Number(m[2]), Number(m[1])) * 180 / Math.PI) : 'none';
    }
  });
  await goItin();
  const s1 = await st();
  const onlyToday = s1.days.filter((d) => d.shown).map((d) => d.day);
  const FOUR = ['航班', '住宿', '待買', '調整行程'];
  yes(J(s1.quick) === J(FOUR) && s1.folds === 0 && J(onlyToday) === J(['2']),
    'DF01 旅途中：航班、住宿、待買、調整行程一排直接看得到（沒有要先點開的那一列）；只顯示今天（第 2 天），別天收著', J(s1));
  yes(s1.mf && !s1.mfOpen && !s1.mapBuilt && s1.key === null && s1.allMf.length >= 2 && s1.allMf.every((x) => !x) && s1.arrow === -45,
    'DF02 今天的「路線圖與播放」預設收著、還沒建地圖、右邊有朝右的箭頭', J(s1));
  yes(s1.stop1 > 0 && s1.stop1 + 44 <= s1.tabTop, `DF06 旅途中：今天的第一站不用捲就看得到（第一站上緣 ${s1.stop1}px、底部分頁列從 ${s1.tabTop}px 起）`, J({ stop1: s1.stop1, tabTop: s1.tabTop }));
  await page.evaluate(() => document.querySelector('.itin-day.open .itin-mapfold-sum')?.click());
  await sleep(500);
  const s3 = await st();
  yes(s3.mfOpen && s3.mapBuilt && s3.mapShown && s3.key === '1' && s3.allMf.every((x) => x) && s3.arrow === 45,
    'DF03 點一下打開：地圖這時才建、看得到、記成 1、別天跟著開、箭頭朝下', J(s3));
  await page.reload({ waitUntil: 'networkidle0' });
  await goItin();
  const s4 = await st();
  yes(s4.mf && s4.mfOpen && s4.mapBuilt && s4.mapShown, 'DF04 重新打開 App：照記住的打開、地圖在', J(s4));
  await page.evaluate(() => document.querySelector('.itin-day.open .itin-mapfold-sum')?.click());
  await sleep(300);
  const s5 = await st();
  yes(!s5.mfOpen && !s5.mapShown && s5.key === '0', 'DF05 再點收起：地圖藏起來、記成 0', J(s5));

  const t7 = await seed(page, { title: '合成出發前', startOffset: 9, dayCount: 2, spots: [[1, '合成六']] });
  await page.evaluate((t) => { location.hash = `#/trip/${t}/itinerary`; }, t7);
  await page.waitForSelector('.itin-day', { timeout: 10000 }).catch(() => {});
  await sleep(400);
  const s7 = await st();
  yes(J(s7.quick) === J(FOUR) && s7.quickY > 0 && s7.quickY === s1.quickY && s7.tabs === s1.tabs && s7.tabs >= 4, 'DF07 出發前：同一排四顆、同一個位置；底部導覽列格數不變', J(s7));
  await ctx.close();
}

console.log(`\n${pass} 項通過`);
await browser.close();
web.kill();
process.exit(process.exitCode || 0);
