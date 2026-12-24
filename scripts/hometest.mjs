// 主頁與回顧搬家（v1.84.0）從使用者的入口驗（npm run hometest；會開瀏覽器）
//
// 涵蓋的程式：js/app.js（底部分頁、返回規則）、js/views/trip.js（tripHome 主頁、trip() 任務頁、itinerary() 的回顧卡 memoriesCard）、
//   js/views/home.js（旅程卡點下去到主頁）、js/app.js 的 openToday、js/views/expenses.js 的 addExpense、css/style.css（.trip-home、.th-*、.task-prog、.itin-mem）
// 來由：Yolin 2026-11-13「可以 都照建議做」＝docs/DESIGN_主頁規劃.md 第 5 節（示意圖 4、5、6）。
//
//   H 主頁（示意圖 4、5）：點旅程卡落在主頁、底部第一格「主頁」亮著；旅程中（2026-12-24 起）：今天第幾天 → 下一站卡（帶我去）→ 常用三顆（找附近、記一筆、待買）→ 天氣 → 今晚住；
//     主頁不放任務的跳轉（沒有拍照解任務、沒有任務列、沒有任務的數字）；還沒出發：出發倒數；結束後：旅程結束了＋去看回顧、
//     沒有下一站與天氣；全部拍完（還沒結束）：任務全部完成了＋去看回顧；沒有景點：去安排景點；
//     主頁的子頁（找附近）底部亮「主頁」、返回回主頁
//     H9–H11（v1.85.0）：「旅程結束了／任務全部完成了」那張卡上緣是小鳳打領結探頭（邊線對齊、不壓到上面）、
//     一進主頁就慢慢探上來在動；主頁自己重畫（refreshPage）時圖照樣在、停在靜止圖，不會每重畫一次就再跳一次
//     H12～H14（2026-12-24）：常用三顆一排、按得到；「記一筆」在主頁直接開表單、預設今天、存好留在主頁；旅程清單的卡寫今天第幾天與下一站
//     H15～H18（2026-12-24）：旅程中從手機桌面圖示打開 → 直接進今天的主頁；一般瀏覽器、同時兩趟、同一次裡再載入都照舊停在清單
//     H9b／H10b（2026-11-19）：量「在動」的兩次取位置之間，瀏覽器真的畫了新的格（沒畫＝這一次沒量到，不是動畫壞了）
//   M 舊位置 → 新位置（STATUS 的對照表）：任務頁原本上面那幾塊，每一樣在主頁找得到、任務頁不再有
//     （新旅伴橫幅在 jointest／livesynctest、位置分享在 postest、天氣條的內容在 peektest／photoicontest 驗，都改從主頁讀）
//     M4（v1.87.0）：主頁的旅伴列再搬一次 → 旅程設定「旅伴與電話」名單最上面（主頁沒有、設定頁有、點了跳出加入紀錄）
//   R 回顧在「行程」分頁（示意圖 6；v1.86.0 改成最上面一排「行程｜回顧」切換）：底部分頁沒有「回顧」；
//     預設只看結束日——結束日過了亮「回顧」（三張成品卡）、其餘亮「行程」（全部拍完但還沒結束、沒設結束日都是「行程」）；
//     「行程」那一格：最上面一排航班、住宿、待買、調整行程（2026-12-24 起不分哪個階段都在這裡；以前是「旅途資訊」那張卡）；回顧那一列不在「行程」那一格；
//     點「回顧」看得到那一列（影片什麼時候開放照實寫）；點進回顧頁、底部亮「行程」、返回鍵回行程分頁而且還停在「回顧」；
//     R11：兩格裡沒有多出來的字（原生 append(null) 會寫出「null」，v1.86.0 截圖抓到）
//   N 主頁補內容（v1.86.0）：結束後「這趟的數字」（天數・景點・照片・花費，有才放、不顯示 0；查不到匯率不放花費）、
//     結束卡上不再寫「拍了 N 張照片」；照片列（有照片就有：讚多的先、同讚數新的先，載不到的那張不放，一張都沒有整段不放，
//     點了到照片分頁）；出發前「每天的行程」預覽（最多 5 天，標題那一列寫全部幾天，點了到行程分頁）＋下一班航班（有才放）；
//     N13～N15（2026-12-24）：出發前寫出還缺什麼（哪幾天沒排景點、哪幾晚沒填住宿），點了直接到那裡；點某一天到行程分頁那一天
//     N12：數字不從中間斷開（花費自己佔一整列，v1.86.0 截圖抓到 NT$3,6／00.00）
//   D 下一站以今天為準（2026-12-24；規則由 nextstoptest 驗，這裡走畫面）：前幾天沒拍照不會被帶回去、沒有任務的站也輪得到、
//     今天走完列明天先去的站、換一站今天排最前面、昨天挑的不沿用、回到前景時跟著時間換、走完了講一聲
//   C 主頁的新區塊（規劃 5.1，第三個 commit）：下一站卡裡的「今天接下來」（今天、下一站後面還沒去的兩站＋整天的行程）、
//     今晚住（今天落在入住～退房之間；地圖帶到地址，沒地址用名稱）、出發前的待買還剩幾項、結束後還有幾筆帳沒結清；
//     每一樣都驗「該出現時出現」與「不該出現時不出現」（帳是背景算的，等算完才判）
//     C19／C20（2026-12-24）：旅程中今天的航班放在下一站卡上面、明天的放在今晚住下面
//
// 走使用者的路：首頁點旅程卡 → 底部分頁 → 行程分頁裡的那一列／那張卡；不直接 goto 子頁。
// 不打真網路（共用慣例 §5.6）：外站請求一律當場回 503。
// 每一條斷言不管前面成不成都會印（等不到的畫面記成 ✗、不丟例外）：突變執行器要「項數跟原樣一樣」才算跑滿。
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import puppeteer from 'puppeteer';
import { clickText, userClick } from './userclick.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WEB = 5831;
const ORIGIN = `http://localhost:${WEB}`;
const web = spawn('python', ['-m', 'http.server', String(WEB)], { cwd: ROOT, stdio: 'ignore' });
await sleep(1400);
const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });

let pass = 0;
const yes = (cond, msg) => { if (cond) { pass++; console.log('✓ ' + msg); } else { console.log('✗ ' + msg); process.exitCode = 1; } };
const soft = (p) => p.then(() => true, () => false);
const tap = (page, sel, text) => clickText(page, sel, text).then(() => true, (e) => { console.log('  [點不到]', e.message); return false; });

// 2026-12-24 起「下一站」看現在幾點：把瀏覽器撥到當地 13 點多（時區用 emulateTimezone 撥，同 saytest；不在 App 裡留測試開關）。
// 13、14 點減 UTC 現在幾點都落在時區的範圍（-12～+14）裡，不會繞到前後一天——D6 要從 13 點撥到 14 點、日期不能變。
const tzAt = (hour) => { const off = hour - new Date().getUTCHours(); return off === 0 ? 'Etc/GMT' : off > 0 ? `Etc/GMT-${off}` : `Etc/GMT+${-off}`; };
const TZ = tzAt(13);
const plus = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(Date.now() + n * 86400000));

// 旅程層的底部分頁（照順序；v1.84.0 最前面加「主頁」、拿掉「回顧」）
const TRIP_TABS = ['主頁', '任務', '行程', '照片', '分帳'];

async function toHome(page) {
  for (let k = 0; k < 4; k++) {
    const where = await page.evaluate(() => location.hash);
    if (where === '#/' || where === '' || where === '#/settings') break;
    const hit = await userClick(page, await page.$('#backBtn'), '頁首的返回鍵');
    if (!hit.ok) { console.log('  [點不到]', hit.why); break; }
    await soft(page.waitForFunction((w) => location.hash !== w, { timeout: 10000 }, where));
    await sleep(300);
  }
  if (await page.evaluate(() => location.hash === '#/' || location.hash === '')) {
    await tap(page, 'a.tab', '設定');
    await soft(page.waitForFunction(() => location.hash === '#/settings', { timeout: 15000 }));
  }
  if (!await tap(page, 'a.tab', '我的旅程')) return false;
  return soft(page.waitForFunction(() => (location.hash === '#/' || location.hash === '') && document.querySelector('.trip-card'), { timeout: 15000 }));
}

// 首頁點旅程卡進去（進去落在哪一頁由 app 決定，這裡只等網址換成這一趟）
async function openTrip(page, title) {
  if (!await toHome(page)) return false;
  if (!await tap(page, '.trip-card', title)) return false;
  return soft(page.waitForFunction(() => /^#\/trip\/[^/]+/.test(location.hash) && document.querySelector('#view .page'), { timeout: 15000 }));
}
async function tabTo(page, name, sel) {
  if (!await tap(page, '#tabbar .tab', name)) return false;
  return soft(page.waitForSelector(sel, { timeout: 15000 }));
}
const tabState = (page) => page.evaluate(() => [...document.querySelectorAll('#tabbar .tab')]
  .map((a) => ({ name: a.textContent.replace(/[^一-龥]/g, ''), on: a.classList.contains('active') })));

// 行程分頁（v1.86.0 起最上面一排「行程｜回顧」）：亮的是哪一格、哪一格看得到、各格裡有什麼、最上面那一排有哪幾顆
// 看不看得到用 checkVisibility()（藏起來的那一格是 hidden；收起來的 <details> 內容也算看不到）
const itinLayout = (page) => page.evaluate(() => {
  const pg = document.querySelector('.itin-page');
  if (!pg) return null;
  const vis = (el) => !!el && el.checkVisibility();
  const before = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  const seg = pg.querySelector('.itin-seg');
  const on = seg ? [...seg.querySelectorAll('button')].filter((b) => b.getAttribute('aria-selected') === 'true').map((b) => b.textContent) : [];
  const plan = pg.querySelector('#itin-pane-plan'), mem = pg.querySelector('#itin-pane-mem');
  const days = plan ? [...plan.querySelectorAll('.daycollapse')] : [];
  const first = days[0];
  const top = mem && mem.querySelector('.itin-mem');
  const memRow = mem ? [...mem.querySelectorAll('.itin-mem-row')].find((r) => !r.closest('.itin-mem')) || null : null;
  const quick = plan && plan.querySelector('.itin-quick');
  return {
    seg: !!seg, segFirst: !!seg && pg.firstElementChild === seg, on: on.join(), planShown: vis(plan), memShown: vis(mem),
    days: days.length, dayShown: days.some(vis), planRows: plan ? plan.querySelectorAll('.itin-mem, .itin-mem-row').length : 0,
    top: !!top, topShown: vis(top), topCards: top ? [...top.querySelectorAll('.mem-card .mem-card-title')].map((x) => x.textContent) : [],
    memRow: !!memRow, memRowShown: vis(memRow), rowText: memRow ? memRow.textContent : '',
    quick: quick ? [...quick.querySelectorAll('button')].filter(vis).map((b) => b.textContent) : [], quickBeforeDays: before(quick, first),
    // 兩格底下直接掛著的字（不在任何元素裡）：原生 append(null) 會把 null 寫成「null」兩個字（v1.86.0 截圖抓到，測試原本沒抓到）
    stray: [plan, mem].flatMap((p) => (p ? [...p.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).map((n) => n.textContent) : [])),
  };
});
// 點「行程｜回顧」那一排的某一顆（使用者的路），等那一格看得到、有東西
async function segTo(page, label) {
  if (!await tap(page, '.itin-seg button', label)) return false;
  return soft(page.waitForFunction((l) => {
    const b = [...document.querySelectorAll('.itin-seg button')].find((x) => x.textContent === l);
    const p = b && document.getElementById(b.getAttribute('aria-controls'));
    return !!p && p.checkVisibility() && p.childElementCount > 0 && b.getAttribute('aria-selected') === 'true';
  }, { timeout: 15000 }, label));
}
// v1.86.0 主頁補內容：這趟的數字、照片列、每天的行程預覽、航班。背景算的（花費、照片）等算完（data-checked）再讀
const homeExtra = (page) => page.evaluate(async () => {
  for (let t0 = Date.now(); Date.now() - t0 < 15000; await new Promise((r) => setTimeout(r, 50))) {
    const pg = document.querySelector('.trip-home');
    if (!pg) continue;
    const n = pg.querySelector('.th-nums'), s = pg.querySelector('.th-shots-slot');
    if ((!n || n.dataset.checked === '1') && (!s || s.dataset.checked === '1')) break;
  }
  const pg = document.querySelector('.trip-home');
  if (!pg) return null;
  const before = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  const nums = pg.querySelector('.th-nums'), slot = pg.querySelector('.th-shots-slot'), shots = pg.querySelector('.th-shots');
  const imgs = shots ? [...shots.querySelectorAll('img.th-shot')] : [];
  // 圖要真的解開了才算放上去：等每一張 complete，量它的原始寬度（合成圖的寬度各不相同，用來認是哪一張）
  for (let t0 = Date.now(); imgs.some((i) => !i.complete) && Date.now() - t0 < 5000;) await new Promise((r) => setTimeout(r, 50));
  const plan = pg.querySelector('.th-plan'), fl = pg.querySelector('.th-flight');
  const end = pg.querySelector('.th-end'), tools = pg.querySelector('.th-tools'), card = pg.querySelector('.today-card');
  return {
    nums: nums ? { title: nums.querySelector('.th-sec-t')?.textContent || '', checked: nums.dataset.checked === '1',
      cells: [...nums.querySelectorAll('.thn-cell')].map((c) => `${c.querySelector('.thn-v')?.textContent}｜${c.querySelector('.thn-k')?.textContent}`),
      // 每一格的數字排成幾行（用文字的範圍量：斷成兩行就有兩個框）。v1.86.0 截圖抓到花費從數字中間斷開（NT$3,6／00.00）
      lines: [...nums.querySelectorAll('.thn-v')].map((v) => { const r = document.createRange(); r.selectNodeContents(v); return r.getClientRects().length; }) } : null,
    endStats: end ? end.querySelector('.th-end-s')?.textContent ?? '' : null,
    slot: !!slot, slotChecked: slot ? slot.dataset.checked === '1' : null, slotEmpty: slot ? slot.childElementCount === 0 : null,
    shots: shots ? { title: shots.querySelector('.th-sec-t')?.textContent || '', aria: shots.getAttribute('aria-label') || '',
      widths: imgs.map((i) => i.naturalWidth), visible: shots.checkVisibility() } : null,
    plan: plan ? { title: plan.querySelector('.th-sec-t')?.textContent || '',
      days: [...plan.querySelectorAll('.thp-day')].map((d) => ({ n: d.querySelector('.thp-n')?.textContent || '', d: d.querySelector('.thp-d')?.textContent ?? null, r: d.querySelector('.thp-r')?.textContent || '' })),
      gaps: [...plan.querySelectorAll('.thp-gap')].map((g) => ({ t: g.querySelector('.thp-gap-t')?.textContent || '', go: g.querySelector('.thp-gap-go')?.textContent || '', h: Math.round(g.getBoundingClientRect().height) })),
      more: plan.querySelector('.thp-more')?.textContent ?? null } : null,
    flight: fl ? fl.textContent : null,
    numsAfterEnd: before(end, nums), numsBeforeTools: before(nums, tools), shotsBeforeTools: before(shots, tools), numsBeforeShots: before(nums, shots),
    planAfterCd: before(pg.querySelector('.countdown'), plan), planBeforeCard: before(plan, card), flightAfterPlan: before(plan, fl), flightBeforeCard: before(fl, card),
  };
});

// 主頁上有什麼、照什麼順序（只讀 .trip-home 裡面）
const ORDER = [['出發倒數', '.countdown'], ['第幾天', '.th-day'], ['航班', '.th-flight'], ['每天的行程', '.th-plan'], ['待買', '.th-buy'], ['下一站卡', '.today-card'], ['常用三顆', '.th-quick'], ['天氣', '.wx-slot'], ['今晚住', '.th-stay']];
const homeLayout = (page) => page.evaluate((ORDER) => {
  const pg = document.querySelector('.trip-home');
  if (!pg) return null;
  const q = (s) => pg.querySelector(s);
  const btns = [...pg.querySelectorAll('button, a')].map((b) => b.textContent.trim());
  const before = (a, b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
  const day = q('.th-day'), cd = q('.countdown'), card = q('.today-card'), tools = q('.th-tools'), end = q('.th-end');
  return {
    day: day ? day.querySelector('.th-day-n')?.textContent || '' : null,
    cd: cd ? cd.querySelector('.cd-big')?.textContent || '' : null,
    card: !!card, go: !!card && [...card.querySelectorAll('a, button')].some((b) => b.textContent.includes('帶我去')),
    end: end ? end.querySelector('.th-end-t')?.textContent || '' : null,
    endStats: end ? end.querySelector('.th-end-s')?.textContent || '' : null,
    endGo: end ? end.querySelector('.th-end-go')?.textContent || '' : null,
    empty: !!q('.th-empty'), plan: btns.some((t) => t.includes('去安排景點')),
    near: [...pg.querySelectorAll('.th-quick button, .th-tools button')].filter((b) => b.textContent.includes('找附近')).length === 1,   // 只放一次
    // 2026-12-24：由上到下是哪幾塊（只數直接掛在頁面底下的）；常用三顆的字與大小
    order: [...pg.children].map((c) => ORDER.find(([, sel]) => c.matches(sel))?.[0]).filter(Boolean),
    quick: [...pg.querySelectorAll('.th-quick > .th-q')].map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent, w: Math.round(r.width), h: Math.round(r.height), y: Math.round(r.top) }; }),
    flight: q('.th-flight') ? q('.th-flight').textContent : null,
    // 旅伴列（頭像＋N/M 位已加入）：v1.87.0 起不在主頁的任何地方（搬進旅程設定的旅伴名單，見 M4）——所以找整頁、不只小工具那一塊
    crew: !!q('.crew-btn'), photos: !!q('.th-photos'), wx: !!q('.wx-slot'),
    nudge: !!q('.claim-nudge'),
    shot: btns.some((t) => t.includes('拍照解任務')), qline: pg.querySelectorAll('.qline, .qcollapse').length,
    prog: !!q('.task-prog') || /已完成 \d+ \/ \d+/.test(pg.textContent),
    dayBeforeCard: before(day, card), cdBeforeCard: before(cd, card), cardBeforeTools: before(card, tools), endBeforeTools: before(end, tools),
    // C 新區塊（v1.84.0 第三個 commit）
    nextName: card ? card.querySelector('.nextstn-name')?.textContent || '' : '',
    label: card ? card.querySelector('.today-label')?.textContent || '' : '', when: card ? card.querySelector('.today-when')?.textContent ?? null : null,
    switch: !!card && !!card.querySelector('.nextstn-switch'),
    tn: (() => { const tn = card && card.querySelector('.today-next'); return tn ? {
      label: tn.querySelector('.tn-label')?.textContent || '',
      items: [...tn.querySelectorAll('.tn-item')].map((li) => ({ time: li.querySelector('.tn-time')?.textContent || '', name: li.querySelector('.tn-name')?.textContent || '',
        href: li.querySelector('a.tn-go')?.getAttribute('href') || '', tall: Math.round(li.querySelector('.tn-go')?.getBoundingClientRect().height || 0) })),
      all: tn.querySelector('.tn-all')?.textContent || '' } : null; })(),
    nextHref: card ? card.querySelector('a.nextstn-btn')?.getAttribute('href') || '' : '',
    stays: [...pg.querySelectorAll('a.th-stay')].map((a) => ({ t: a.querySelector('.th-stay-t')?.textContent || '', s: a.querySelector('.th-stay-s')?.textContent ?? null, n: a.querySelector('.th-stay-n')?.textContent ?? null, href: a.getAttribute('href') || '' })),
    buy: q('.th-buy') ? q('.th-buy').textContent : null,
    moneySlot: !!q('.th-money-slot'), moneyChecked: q('.th-money-slot')?.dataset.checked === '1',
    money: q('.th-money') ? q('.th-money').textContent : null,
    stayAfterCard: before(card, q('a.th-stay')), stayBeforeTools: before(q('a.th-stay'), tools),
    moneyAfterEnd: before(end, q('.th-money')), moneyBeforeTools: before(q('.th-money'), tools),
  };
}, ORDER);
// v1.85.0：「旅程結束了／任務全部完成了」那張卡上緣的探頭圖（小鳳打領結，js/peeks.js 的 done）。
//   邊線對齊：圖底往上 --pk-sink 就是卡片上緣（差 ≤ 1.5px）；整張在畫面裡；不壓到上一個區塊（沒有上一個區塊就比頁首的底）；
//   動畫：一進主頁就量——有 pk-cheer、慢慢探上來（pk-soft）、有動畫在跑、量兩次位置不一樣
//   兩次之間（2026-11-19 起，同 mascottest 的 moveNow、peektest 的 animNow）：等瀏覽器真的畫了至少 2 格、時間軸往前走至少 150ms，最多等 3 秒；
//   原本是 setTimeout 150ms——機器忙的時候計時器可能先到、中間一格都沒畫，兩次讀到同一格，看起來像「沒在動」。
//   等不到回 frameOk false，另外兩條斷言 H9b／H10b「量的時候瀏覽器有畫新的格」紅（這一次沒量到），不跟「畫了新的格、位置沒變」（動畫壞了）混在一起。
//   跑著的段數在量之前數（原本是等完才數；改成跟 mascottest 一樣量的當下數，等滿 3 秒時動畫可能已經播完）。
const endPeek = (page) => page.evaluate(async () => {
  // openTrip 等到的 #view .page 可能還是上一頁：先等主頁真的畫出來（探頭圖跟主頁同一次 drawPage 放上去）
  for (let t0 = Date.now(); !document.querySelector('.trip-home') && Date.now() - t0 < 8000;) await new Promise((r) => setTimeout(r, 50));
  const card = document.querySelector('.trip-home .th-end'), el = card && card.querySelector(':scope > svg.gl-peek');
  if (!card || !el) return { found: false, card: !!card };
  const snap = () => [...el.querySelectorAll('.pk-hop, .pk-wave, .pk-grip, .pk-wave-lines')].map((x) => { const s = getComputedStyle(x); return `${s.transform}|${s.opacity}`; }).join(';');
  const anims = el.getAnimations({ subtree: true });
  const tl = () => { const t = document.timeline ? document.timeline.currentTime : null; return typeof t === 'number' ? t : null; };
  const running = anims.filter((a) => a.playState === 'running').length;   // 量的當下
  const tl1 = tl();
  const s1 = snap();
  const w0 = performance.now();
  let frames = 0, stop = false;
  const frameOk = await Promise.race([
    new Promise((res) => {
      const tick = () => {
        if (stop) return;
        frames++;
        const now = tl();
        if (frames >= 2 && tl1 != null && now != null && now - tl1 >= 150) res(true); else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }),
    new Promise((res) => setTimeout(() => res(false), 3000)),
  ]);
  stop = true;
  const waited = Math.round(performance.now() - w0);
  const tl2 = tl();
  const s2 = snap();
  const cr = card.getBoundingClientRect(), r = el.getBoundingClientRect();
  const sink = parseFloat(el.style.getPropertyValue('--pk-sink'));
  // 上一個「看得到的」區塊：高度 0 的空格子（天氣抓不到時的 wx-slot）上下間距疊在一起、框落在別人的位置上，但畫面上什麼都沒有，壓不到——跳過、照實印出跳過了誰
  const skipped = [];
  let prev = card.previousElementSibling;
  while (prev && prev.getBoundingClientRect().height === 0) { skipped.push(prev.className || prev.tagName); prev = prev.previousElementSibling; }
  const prevBottom = prev ? prev.getBoundingClientRect().bottom : document.getElementById('topbar').getBoundingClientRect().bottom;
  return {
    found: true, kind: el.getAttribute('data-peek'), cheer: el.classList.contains('pk-cheer'), soft: el.classList.contains('pk-soft'),
    n: anims.length, running, moved: s1 !== '' && s1 !== s2,
    frameOk, frames, waited, tlAdv: tl1 != null && tl2 != null ? Math.round(tl2 - tl1) : null,
    edgeGap: Number.isFinite(sink) ? +(r.bottom - sink - cr.top).toFixed(2) : null, above: Math.round(cr.top - r.top),
    inView: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && r.width > 0,
    clear: r.top >= prevBottom - 1, prevName: (prev ? (prev.className || prev.tagName) : '頁首') + (skipped.length ? `（跳過高度 0 的 ${skipped.join('、')}）` : ''),
  };
});
const peekOk = (p) => p.found && p.kind === 'done' && p.edgeGap != null && Math.abs(p.edgeGap) <= 1.5 && p.above >= 20 && p.inView && p.clear;
const peekMoving = (p) => p.found && p.cheer && p.soft && p.running >= 1 && p.moved;
const peekBrief = (p) => (p.found ? `${p.kind}；邊線差 ${p.edgeGap}px、露出卡片上緣 ${p.above}px；在畫面裡 ${p.inView}；上一個區塊「${p.prevName}」沒壓到 ${p.clear}；pk-cheer ${p.cheer}、慢慢探 ${p.soft}；動畫 ${p.n} 段、跑著的 ${p.running}；位置變了 ${p.moved}` : `沒有探頭圖${p.card ? '' : '（卡也不在）'}`);
const frameBrief = (p) => (p.found ? `${p.frameOk ? '有' : '沒有'}（畫了 ${p.frames} 格、時間軸走了 ${p.tlAdv}ms、等了 ${p.waited}ms）` : `沒量到（沒有探頭圖${p.card ? '' : '，卡也不在'}）`);

// 結束後的「帳沒結清」是背景算的：等那一格算完（data-checked）再讀，才分得出「沒出現」與「還沒算完」
async function homeAfterMoney(page) {
  await soft(page.waitForFunction(() => { const s = document.querySelector('.trip-home .th-money-slot'); return !!document.querySelector('.trip-home') && (!s || s.dataset.checked === '1'); }, { timeout: 15000 }));
  return homeLayout(page);
}
// 任務頁上還有沒有原本那幾塊（只讀 #view .page；搬走的東西一樣一樣數）
const taskPageLeftovers = (page) => page.evaluate(() => {
  const pg = document.querySelector('#view .page');
  if (!pg || pg.classList.contains('trip-home')) return null;
  const has = (s) => !!pg.querySelector(s);
  const btn = (t) => [...pg.querySelectorAll('button, a')].some((b) => b.textContent.includes(t));
  const left = {
    倒數: has('.countdown'), 進度卡: has('.progress-banner'), 新旅伴橫幅: has('.join-banner'), 旅伴列: has('.crew-btn'),
    還看不到你: has('.claim-nudge'), 位置分享: has('.pos-banner'), 回顧大按鈕: btn('回顧'), 主角卡: has('.today-card, .nextstn'),
    找附近: btn('找附近'), 天氣條: has('.wx-slot, .wx-strip'),
  };
  const prog = pg.querySelector('.task-prog .tp-title');
  return { left, found: Object.keys(left).filter((k) => left[k]), spots: pg.querySelectorAll('.qcollapse').length, prog: prog ? prog.textContent : null };
});

try {
  const page = await browser.newPage();
  await page.emulateTimezone(TZ);
  await page.setViewport({ width: 390, height: 844 });
  await page.setRequestInterception(true);
  page.on('request', (r) => (r.url().startsWith(ORIGIN) ? r.continue() : r.respond({ status: 503, contentType: 'text/plain', body: '' })));
  page.on('pageerror', (e) => { console.log('  [pageerror]', e.message); process.exitCode = 1; });
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await page.waitForSelector('.hero', { timeout: 20000 });

  // 四趟：旅程中、旅程中但全部拍完、已經結束、沒設結束日（地點都是內建景點庫的，任務照內建資料出）
  await page.evaluate(async (D) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const { generateForTrip } = await import('./js/quests/generate.js');
    const g = uuid(), m = uuid();
    await s.put({ id: g, type: 'group', name: 'g' });
    await s.put({ id: m, type: 'member', groupId: g, displayName: '小美' });
    // 同步的群組、兩位旅伴、這支手機還沒選「我是誰」→ 主頁該出「旅伴還看不到你」（syncSecret 是自己造的字，不連任何伺服器；
    // 寫成 repeat 跟其他測試一樣——寫成一整串字面，推送前自查的 secret 規則會擋，2026-11-13 第一次推 v1.84.0 時撞到）
    const g2 = uuid();
    await s.put({ id: g2, type: 'group', name: 'g2', syncSecret: 'h'.repeat(32) });
    await s.put({ id: uuid(), type: 'member', groupId: g2, displayName: '阿明' });
    await s.put({ id: uuid(), type: 'member', groupId: g2, displayName: '阿華' });
    const mk = async (title, startDate, endDate, items, done, group = g, extra = {}) => {
      const t = uuid();
      await s.put({ id: t, type: 'trip', groupId: group, title, region: '台北', allowWiki: false, startDate, ...(endDate ? { endDate } : {}), ...extra });
      if (!items.length) return { t, spots: [], quests: [] };
      const { spots, quests } = await generateForTrip({ tripId: t, region: '台北', items });
      for (const x of spots) await s.put(x);
      for (const x of quests) await s.put(x);
      if (done) for (const q of quests) await s.put({ id: uuid(), type: 'submission', tripId: t, questId: q.id, memberId: m, photoHash: 'h', createdAt: Date.now() });
      return { t, spots, quests };
    };
    const spotOf = (r, name) => r.spots.find((x) => x.name.includes(name) || name.includes(x.name));
    const finish = async (r, name) => { const sp = spotOf(r, name); for (const q of r.quests.filter((x) => x.spotId === sp.id)) await s.put({ id: uuid(), type: 'submission', tripId: r.t, questId: q.id, memberId: m, photoHash: 'h', createdAt: Date.now() }); };
    const stay = (t, name, checkIn, checkOut, address = '', note = '') => s.put({ type: 'stay', tripId: t, name, checkIn, checkOut, address, note });
    const buy = (t, text, done) => s.put({ type: 'buy', tripId: t, text, done, doneBy: null });
    const spend = (t, group, payerId, amount, currency, participants) => s.put({ id: uuid(), type: 'expense', tripId: t, groupId: group, title: '一筆花費', category: 'other',
      amount, currency, payerId, participants, shares: null, note: '', day: null, createdAt: Date.now() });

    // H還沒出發：三站都在第 1 天（還沒出發＝沒有「今天」→ 不出「今天接下來」）；待買三項、一項買好了
    const hPre = await mk('H還沒出發', D.p3, D.p5, [{ name: '象山', day: 1 }, { name: '龍山寺', day: 1 }, { name: '台北101', day: 1 }], false);
    await buy(hPre.t, '轉接頭', false); await buy(hPre.t, '雨傘', false); await buy(hPre.t, '護照影本', true);
    await mk('H沒有景點', D.m1, D.p1, [], false);
    // 第 2 天（今天）要有一站沒拍：v1.135.0 起今天沒有要拍的站，下一站卡就是飯店、「今晚住」那一列不重複出
    const hCrew = await mk('H旅伴', D.m1, D.p1, [{ name: '象山', day: 1 }, { name: '台北101', day: 2 }], false, g2);
    await stay(hCrew.t, 'C民宿', D.m1, D.p1);                        // 今晚住、沒填地址 → 用名稱帶路

    // ---- C 主頁的新區塊（自己造的名字與地址，不是真的行程）----
    // C今天六站：今天第 2 天；第 1 天象山拍完了；今天六站，台北101 拍完了 → 下一站龍山寺、後面還沒拍完的是士林夜市、中正紀念堂、永康街（只放兩站）
    const c6 = await mk('C今天六站', D.m1, D.p1, [{ name: '象山', day: 1 }, { name: '龍山寺', day: 2 }, { name: '台北101', day: 2 },
      { name: '士林夜市', day: 2 }, { name: '中正紀念堂', day: 2 }, { name: '永康街', day: 2 }], false);
    await finish(c6, '象山'); await finish(c6, '台北101');
    for (const [name, min] of [['龍山寺', 540], ['台北101', 660], ['士林夜市', 840], ['中正紀念堂', 960], ['永康街', 1080]]) await s.patch(spotOf(c6, name).id, { startMin: min });
    await stay(c6.t, 'C旅店甲', D.m1, D.p1, '合成市示範路 1 號', '訂房編號 C-01，22:00 前入住');     // 今晚住
    await stay(c6.t, 'C旅店乙', D.p1, D.p3, '合成市示範路 2 號');     // 明天才入住
    await stay(c6.t, 'C旅店丙', D.m1, null, '合成市示範路 3 號');     // 只填入住日（昨天）→ 只有昨天算
    await buy(c6.t, '充電線', false);                                 // 旅程中 → 主頁不放待買
    const g3 = uuid(), a3 = uuid(), b3 = uuid();
    await s.put({ id: g3, type: 'group', name: 'g3' });
    await s.put({ id: a3, type: 'member', groupId: g3, displayName: '阿土' });
    await s.put({ id: b3, type: 'member', groupId: g3, displayName: '阿金' });
    await spend(c6.t, g, m, 500, 'TWD', [m]);                         // 旅程沒結束 → 主頁不放帳
    const cBuy = await mk('C都買好了', D.p3, D.p5, [{ name: '象山', day: 1 }], false);
    await buy(cBuy.t, '轉接頭', true);
    // 結束後的帳：阿土付 300 兩人分 → 阿金欠 150（1 筆）；結清的；有一筆查不到匯率的（日圓，外站一律 503）
    const cOwe = await mk('C帳沒清', D.m10, D.m9, [{ name: '象山', day: 1 }], false, g3, { baseCurrency: 'TWD' });
    await spend(cOwe.t, g3, a3, 300, 'TWD', [a3, b3]);
    await stay(cOwe.t, 'C旅店丁', D.m1, D.p1, '合成市示範路 4 號');   // 日期蓋到今天，但旅程結束了 → 不出「今晚住」
    const cEven = await mk('C帳結清', D.m10, D.m9, [{ name: '象山', day: 1 }], false, g3, { baseCurrency: 'TWD' });
    await spend(cEven.t, g3, a3, 200, 'TWD', [a3, b3]); await spend(cEven.t, g3, b3, 200, 'TWD', [a3, b3]);
    const cFx = await mk('C匯率查不到', D.m10, D.m9, [{ name: '象山', day: 1 }], false, g3, { baseCurrency: 'TWD' });
    await spend(cFx.t, g3, a3, 300, 'TWD', [a3, b3]); await spend(cFx.t, g3, b3, 1000, 'JPY', [a3, b3]);
    await mk('R旅程中', D.m1, D.p1, [{ name: '龍山寺', day: 1 }, { name: '台北101', day: 2 }, { name: '士林夜市', day: 3 }], false);
    // v1.135.0 今天的站拍完了、今晚有住宿（第 3 天還有沒拍的）→ 下一站是飯店，不跳去明天
    const cIn = await mk('C今天拍完', D.m1, D.p1, [{ name: '龍山寺', day: 1 }, { name: '台北101', day: 2 }, { name: '士林夜市', day: 3 }], false);
    await finish(cIn, '龍山寺'); await finish(cIn, '台北101');
    await stay(cIn.t, 'C旅店戊', D.m1, D.p1, '合成市示範路 5 號');
    // 旅程中的航班：今天晚上那一班、明天早上那一班（班號自己造的）
    const cFly = await mk('C今天飛', D.m1, D.p1, [{ name: '台北101', day: 2 }], false);
    await s.put({ id: uuid(), type: 'flight', tripId: cFly.t, flightNo: 'ZZ701', depDate: D.today, depTime: '23:10', createdAt: Date.now() });
    const cFly2 = await mk('C明天飛', D.m1, D.p1, [{ name: '台北101', day: 2 }], false);
    await s.put({ id: uuid(), type: 'flight', tripId: cFly2.t, flightNo: 'ZZ702', depDate: D.p1, depTime: '08:20', createdAt: Date.now() });
    await stay(cFly2.t, 'C旅店己', D.m1, D.p1);
    // D 下一站以今天為準（2026-12-24）：站名自己造的、沒有任務；今天第 2 天、下午 1 點多
    const raw = async (title, end, list) => { const r = await mk(title, D.m1, end, [], false); let o = 0; for (const [name, day, startMin, stayMin] of list) await s.put({ id: uuid(), type: 'spot', tripId: r.t, name, day, order: o++, ...(startMin ? { startMin } : {}), ...(stayMin ? { stayMin } : {}) }); };
    await raw('D沒有任務', D.p1, [['D甲一', 1], ['D乙一', 2, 540, 60], ['D乙二', 2], ['D丙一', 3]]);
    await raw('D時間到了', D.p1, [['D時甲', 2, 720, 120], ['D時乙', 2, 960, 60]]);
    await raw('D都走完了', D.p1, [['D完甲', 1], ['D完乙', 2, 540, 60]]);
    await mk('R全部拍完', D.m1, D.p1, [{ name: '中正紀念堂', day: 1 }, { name: '永康街', day: 2 }], true);
    await mk('R已結束', D.m10, D.m9, [{ name: '象山', day: 1 }, { name: '龍山寺', day: 2 }], false);
    await mk('R沒結束日', D.m1, null, [{ name: '台北101', day: 1 }, { name: '士林夜市', day: 2 }], false);

    // ---- N 主頁補內容（v1.86.0；合成的名字與照片，不是真的行程）----
    // 照片是當場畫的小方塊（寬度各不相同，用寬度認是哪一張），存進本機的圖庫；'n缺' 那張沒有存圖（＝還沒同步下來、載不到）
    const db = await import('./js/db.js');
    const png = (w) => new Promise((res) => { const c = document.createElement('canvas'); c.width = w; c.height = 8; const x = c.getContext('2d'); x.fillStyle = '#c96'; x.fillRect(0, 0, w, 8); c.toBlob(res, 'image/png'); });
    const photo = async (hash, w) => { const b = await png(w); await db.putBlob({ hash, blob: b, w, h: 8, bytes: b.size, kind: 'photo' }); };
    const gN = uuid(), n1 = uuid(), n2 = uuid();
    await s.put({ id: gN, type: 'group', name: 'gN' });
    await s.put({ id: n1, type: 'member', groupId: gN, displayName: '小N' });
    await s.put({ id: n2, type: 'member', groupId: gN, displayName: '小M' });
    const shot = async (r, hash, at) => { const id = uuid(); await s.put({ id, type: 'submission', tripId: r.t, questId: r.quests[0].id, memberId: n1, photoHash: hash, thumbHash: hash, createdAt: at }); return id; };
    // N結束有照片：兩天、兩站、一筆 1200 元的花費；四張照片——讚數 2（載不到）、1（最舊）、0（較新）、0（最舊的那張 0 讚）
    const nEnd = await mk('N結束有照片', D.m10, D.m9, [{ name: '象山', day: 1 }, { name: '龍山寺', day: 2 }], false, gN, { baseCurrency: 'TWD' });
    await photo('n甲', 8); await photo('n乙', 9); await photo('n丙', 10);
    const T0 = Date.now() - 86400000;
    await shot(nEnd, 'n甲', T0 + 1000);
    await shot(nEnd, 'n乙', T0 + 2000);
    const sC = await shot(nEnd, 'n丙', T0);
    const sD = await shot(nEnd, 'n缺', T0 + 3000);
    await s.toggleReaction(sC, n1, '❤️');
    await s.toggleReaction(sD, n1, '❤️'); await s.toggleReaction(sD, n2, '❤️');
    await spend(nEnd.t, gN, n1, 1200, 'TWD', [n1, n2]);
    // N旅程中有照片：旅程中、一張照片（寬 11）
    const nRun = await mk('N旅程中有照片', D.m1, D.p1, [{ name: '象山', day: 1 }], false, gN);
    await photo('n丁', 11); await shot(nRun, 'n丁', T0);
    // N七天：還沒出發、七天各一站（站名自己造的，不用景點庫）
    const t7 = uuid();
    await s.put({ id: t7, type: 'trip', groupId: g, title: 'N七天', allowWiki: false, startDate: D.p3, endDate: D.p9 });
    for (let d = 1; d <= 7; d++) await s.put({ id: uuid(), type: 'spot', tripId: t7, name: `N站${d}`, emoji: '📍', day: d, order: d });
    // C都買好了（還沒出發）加一班航班
    await s.put({ id: uuid(), type: 'flight', tripId: cBuy.t, flightNo: 'ZZ123', depDate: D.p3, createdAt: Date.now() });
  }, { today: plus(0), m1: plus(-1), p1: plus(1), m10: plus(-10), m9: plus(-9), p3: plus(3), p5: plus(5), p9: plus(9) });

  // ================= H 主頁 =================
  console.log('\n— H 主頁 —');
  // R旅程中（昨天出發、明天回來＝今天第 2 天）
  let hk = await openTrip(page, 'R旅程中');
  const hHash = await page.evaluate(() => location.hash);
  const hTabs = hk ? await tabState(page) : [];
  yes(hk && /^#\/trip\/[^/]+\/home$/.test(hHash) && !!await page.$('.trip-home') && hTabs[0]?.name === '主頁' && hTabs[0]?.on
    && hTabs.filter((x) => x.on).length === 1,
    `H1 點旅程卡落在主頁（${hHash.replace(/[A-Za-z0-9-]{20,}/, '…')}）、底部第一格「主頁」亮著（${hTabs.map((x) => (x.on ? `［${x.name}］` : x.name)).join('、') || '沒讀到'}）`);
  let H = hk ? await homeLayout(page) : null;
  yes(!!H && H.day === '今天第 2 天' && H.cd === null && H.card && H.go && H.order.join('、') === '第幾天、下一站卡、常用三顆、天氣' && H.near && !H.crew,
    `H2 旅程中由上到下：今天是第幾天 → 下一站卡（帶我去）→ 常用三顆 → 天氣，沒有出發倒數、沒有旅伴列（2026-12-24 起天氣放在下一站卡下面；實得 ${H ? H.order.join(' → ') : '沒讀到'}；${JSON.stringify(H && { day: H.day, cd: H.cd, go: H.go, near: H.near, crew: H.crew })}）`);
  yes(!!H && H.quick.map((b) => b.t).join('｜') === '找附近｜記一筆｜待買' && H.quick.every((b) => b.w >= 44 && b.h >= 44) && new Set(H.quick.map((b) => b.y)).size === 1,
    `H12 常用三顆在同一排、每顆至少 44px（${H ? H.quick.map((b) => `${b.t} ${b.w}×${b.h}`).join('、') : '沒讀到'}）；沒有要買的就只寫「待買」、不寫 0`);
  yes(!!H && H.card && !H.shot && H.qline === 0 && !H.prog,
    `H3 主頁不放任務的跳轉：沒有「拍照解任務」、沒有任務列、沒有「已完成 X / Y」（下一站卡在才算數；${JSON.stringify(H && { card: H.card, shot: H.shot, qline: H.qline, prog: H.prog })}）`);

  // ---- M 舊位置 → 新位置（同一趟：主頁找得到 → 任務頁不再有）----
  console.log('\n— M 舊位置 → 新位置 —');
  yes(!!H && H.card && H.go && H.near && H.wx && /^今天第 \d+ 天$/.test(H.day || ''),
    `M1 主頁找得到：主角卡（下一站、帶我去）、找附近、天氣條的位置、今天第幾天（旅伴列 v1.87.0 搬到旅程設定，見 M4；${JSON.stringify(H && { card: H.card, go: H.go, near: H.near, wx: H.wx, day: H.day })}）`);
  hk = hk && await tabTo(page, '任務', '.qcollapse');
  const T = hk ? await taskPageLeftovers(page) : null;
  yes(!!T && T.spots > 0 && /^已完成 \d+ \/ \d+$/.test(T.prog || '') && T.found.length === 0 && Object.keys(T.left).length === 10,
    `M2 任務頁只做任務：一行進度「${T ? T.prog : '沒讀到'}」＋各站（${T ? T.spots : 0} 站）；原本上面那 ${T ? Object.keys(T.left).length : 0} 塊都不在（還在的：${T ? T.found.join('、') || '無' : '沒讀到'}）`);

  // H旅伴：同步的群組、這支手機還沒選「我是誰」→ 「旅伴還看不到你」在主頁、任務頁沒有
  hk = await openTrip(page, 'H旅伴');
  H = hk ? await homeLayout(page) : null;
  const nudgeBtn = hk ? await page.evaluate(() => [...document.querySelectorAll('.trip-home .claim-nudge button')].map((b) => b.textContent).join('')) : '';
  hk = hk && await tabTo(page, '任務', '.qcollapse');
  const T2 = hk ? await taskPageLeftovers(page) : null;
  yes(!!H && H.nudge && nudgeBtn === '選擇我是誰' && !!T2 && T2.spots > 0 && !T2.left['還看不到你'],
    `M3 「旅伴還看不到你」在主頁最上面（按鈕「${nudgeBtn || '沒有'}」）、任務頁沒有（任務頁 ${T2 ? T2.spots : 0} 站、還看不到你 ${T2 ? T2.left['還看不到你'] : '沒讀到'}）`);

  // M4 旅伴列（v1.87.0；Yolin 看 v1.86.0 實機）：主頁的「頭像＋N/M 位已加入」→ 旅程設定「旅伴與電話」名單最上面，
  //   每位旅伴前面放頭像、名字下面寫「已加入／還沒加入」。走使用者的路：首頁點旅程卡（落在主頁）→ 頁首右上「⚙️ 設定」；
  //   再點名單最上面那一排 → 跳出加入紀錄（👥 旅伴）。R旅程中＝一位旅伴（小美）、沒有人選過「這是誰的手機」→ 0/1、虛線圈
  //   （「已加入」那一種在 jointest 從真的認領走一遍）
  hk = await openTrip(page, 'R旅程中');
  const H4 = hk ? await homeLayout(page) : null;
  let MC = null, crewModal = null;
  if (hk && await soft(page.waitForFunction(() => { const b = document.getElementById('topActionBtn'); return b && !b.hidden && b.getAttribute('aria-label') === '旅程設定'; }, { timeout: 10000 }))) {
    const hit = await userClick(page, await page.$('#topActionBtn'), '頁首的旅程設定');
    if (!hit.ok) console.log('  [點不到]', hit.why);
    if (hit.ok && await soft(page.waitForFunction(() => /\/settings$/.test(location.hash) && document.querySelector('.member-list .member-row'), { timeout: 15000 }))) {
      MC = await page.evaluate(() => {
        const list = document.querySelector('.member-list');
        const btn = list.querySelector(':scope > .crew-btn');
        return {
          first: !!btn && list.firstElementChild === btn, label: btn ? btn.querySelector('.crew-label')?.textContent || '' : null,
          aria: btn ? btn.getAttribute('aria-label') : null,
          avatars: btn ? btn.querySelectorAll('.avatars .avatar').length : 0, ghosts: btn ? btn.querySelectorAll('.avatars .avatar.ghost').length : 0,
          rows: [...list.querySelectorAll(':scope > .member-row')].map((r) => ({
            name: r.querySelector('.member-row-main > div')?.textContent || '',
            avatarFirst: !!r.firstElementChild && r.firstElementChild.matches('.crew-wrap') && !!r.firstElementChild.querySelector('.avatar'),
            ghost: !!r.querySelector(':scope > .crew-wrap > .avatar.ghost'),
            joined: r.querySelector('.member-row-main > .member-joined')?.textContent ?? null })),
        };
      });
      const hb = MC.first ? await userClick(page, await page.$('.member-list > .crew-btn'), '名單最上面的旅伴列') : { ok: false, why: '沒有旅伴列' };
      if (hb.ok && await soft(page.waitForFunction(() => [...document.querySelectorAll('.modal-card .modal-title')].some((x) => x.textContent === '👥 旅伴'), { timeout: 10000 }))) {
        crewModal = await page.evaluate(() => [...document.querySelectorAll('.modal-card .crew-row .cr-name')].map((x) => x.textContent).join('、'));
        const x = await page.$('.modal-card .modal-x');
        if (x) await userClick(page, x, '加入紀錄的關閉');
        await soft(page.waitForFunction(() => !document.querySelector('.modal-card'), { timeout: 8000 }));
      } else if (!hb.ok) console.log('  [點不到]', hb.why);
    }
  }
  yes(!!H4 && !H4.crew && !!MC && MC.first && MC.label === '0/1 位已加入 ›' && MC.aria === '0/1 位已加入，看加入紀錄' && MC.avatars === 1 && MC.ghosts === 1
    && MC.rows.length === 1 && MC.rows[0].name === '小美' && MC.rows[0].avatarFirst && MC.rows[0].ghost && MC.rows[0].joined === '⏳ 還沒加入'
    && crewModal === '小美',
    `M4 旅伴列：主頁沒有（${H4 ? H4.crew : '沒讀到'}）→ 旅程設定名單最上面「${MC ? MC.label : '沒讀到'}」（頭像 ${MC ? MC.avatars : 0}、虛線圈 ${MC ? MC.ghosts : 0}、在最上面 ${MC ? MC.first : '—'}）；`
    + `每位前面頭像、名字下面寫加入了沒（${MC ? MC.rows.map((r) => `${r.name}：頭像在前 ${r.avatarFirst}、虛線 ${r.ghost}、「${r.joined}」`).join('；') : '沒讀到'}）；點了跳出加入紀錄（${crewModal ?? '沒跳出來'}）`);

  // H還沒出發
  hk = await openTrip(page, 'H還沒出發');
  H = hk ? await homeLayout(page) : null;
  yes(!!H && /^還有 \d+ 天出發$/.test(H.cd || '') && H.day === null && H.card && H.go && H.cdBeforeCard && H.near,
    `H4 還沒出發：最上面是出發倒數（「${H ? H.cd : '沒讀到'}」）、沒有「今天第幾天」、下一站卡照樣在、找附近在（${JSON.stringify(H && { day: H.day, card: H.card, cdBeforeCard: H.cdBeforeCard, near: H.near })}）`);

  // R已結束（10 天前出發、9 天前回來）
  hk = await openTrip(page, 'R已結束');
  const pkEnd = hk ? await endPeek(page) : { found: false };   // 一進主頁就量（探上來＋揮翅膀大約 2 秒）
  H = hk ? await homeLayout(page) : null;
  yes(!!H && H.end === '🎁 旅程結束了' && /^完成 0 \/ \d+ 個任務$/.test(H.endStats || '') && H.endGo === '去看回顧與回憶影片'
    && !H.card && !H.wx && H.day === null && H.cd === null && H.photos && H.near && H.endBeforeTools,
    `H5 結束後：「${H ? H.end : '沒讀到'}」＋「${H ? H.endStats : ''}」＋「${H ? H.endGo : ''}」；沒有下一站、天氣、第幾天、倒數；小工具有看大家的照片、找附近（${JSON.stringify(H && { card: H.card, wx: H.wx, day: H.day, cd: H.cd, photos: H.photos, near: H.near })}）`);
  const toMem = hk && await tap(page, '.th-end-go', '去看回顧')
    && await soft(page.waitForFunction(() => /\/memories$/.test(location.hash) && document.querySelector('.mem-card'), { timeout: 15000 }));
  const memOn = toMem ? (await tabState(page)).filter((x) => x.on).map((x) => x.name) : [];
  yes(toMem && memOn.join() === '行程', `H5 結束後點「去看回顧與回憶影片」到回顧頁、底部亮「行程」（${memOn.join('、') || '沒到'}）`);

  // R全部拍完（還沒結束）：下一站卡換成「任務全部完成了」
  hk = await openTrip(page, 'R全部拍完');
  const pkAll = hk ? await endPeek(page) : { found: false };
  H = hk ? await homeLayout(page) : null;
  yes(!!H && H.end === '🎉 任務全部完成了' && H.endGo === '去看回顧與回憶影片' && !H.card && H.day === '今天第 2 天' && H.near,
    `H6 全部拍完但還沒結束：沒有下一站，換成「${H ? H.end : '沒讀到'}」＋「${H ? H.endGo : ''}」（${JSON.stringify(H && { card: H.card, day: H.day, near: H.near })}）`);
  // H9／H10（v1.85.0）：那張卡上緣是小鳳打領結探頭、一進主頁就慢慢探上來在動
  yes(peekOk(pkEnd) && peekMoving(pkEnd),
    `H9 結束後「旅程結束了」那張卡：小鳳打領結從卡片上緣探頭（邊線對齊、整張在畫面裡、不壓到上面）、一進主頁就慢慢探上來在動（${peekBrief(pkEnd)}）`);
  // H9b／H10b（2026-11-19）：量「在動」的那兩次取位置之間，瀏覽器真的畫了新的格——這兩條紅表示這一次沒量到，不是動畫壞了
  yes(pkEnd.found && pkEnd.frameOk === true,
    `H9b 結束後「旅程結束了」那張卡量動作的時候瀏覽器有畫新的格：兩次取位置之間畫了至少 2 格、時間軸走了至少 150ms（最多等 3 秒）（${frameBrief(pkEnd)}）`);
  yes(peekOk(pkAll) && peekMoving(pkAll),
    `H10 全部拍完「任務全部完成了」那張卡：小鳳打領結從卡片上緣探頭、一進主頁就慢慢探上來在動（${peekBrief(pkAll)}）`);
  yes(pkAll.found && pkAll.frameOk === true,
    `H10b 全部拍完「任務全部完成了」那張卡量動作的時候瀏覽器有畫新的格：兩次取位置之間畫了至少 2 格、時間軸走了至少 150ms（最多等 3 秒）（${frameBrief(pkAll)}）`);
  // H11：主頁自己重畫（router 對外的 refreshPage——現在在哪一站變了、AI 文案回來時走這條）不是導覽：圖照樣在、停在靜止圖，不會再跳一次
  const again = hk ? await page.evaluate(async () => {
    const old = document.querySelector('.trip-home');
    (await import('./js/router.js')).refreshPage();
    const t0 = Date.now();
    while (document.querySelector('.trip-home') === old && Date.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 50));
    const el = document.querySelector('.trip-home .th-end > svg.gl-peek');
    return { redrawn: document.querySelector('.trip-home') !== old, found: !!el, cheer: el ? el.classList.contains('pk-cheer') : null, n: el ? el.getAnimations({ subtree: true }).length : null };
  }) : { redrawn: false, found: false };
  yes(again.redrawn && again.found && again.cheer === false && again.n === 0,
    `H11 主頁自己重畫時探頭圖照樣在、停在靜止圖（不會每重畫一次就再跳一次）（重畫了 ${again.redrawn}；圖 ${again.found}；pk-cheer ${again.cheer}；動畫 ${again.n} 段）`);

  // H沒有景點
  hk = await openTrip(page, 'H沒有景點');
  H = hk ? await homeLayout(page) : null;
  yes(!!H && H.empty && H.plan && !H.card && !H.end && H.near,
    `H7 沒有景點：「這個旅程還沒有景點」＋「＋ 去安排景點」、沒有下一站卡、找附近照樣在（${JSON.stringify(H && { empty: H.empty, plan: H.plan, card: H.card, end: H.end, near: H.near })}）`);

  // 主頁的子頁：找附近 → 底部亮「主頁」→ 返回回主頁
  hk = await openTrip(page, 'R旅程中');
  hk = hk && await tap(page, '.th-quick button', '找附近')
    && await soft(page.waitForFunction(() => /\/nearby$/.test(location.hash), { timeout: 15000 }));
  const nearOn = hk ? (await tabState(page)).filter((x) => x.on).map((x) => x.name) : [];
  const hb2 = hk ? await userClick(page, await page.$('#backBtn'), '頁首的返回鍵') : { ok: false };
  const backHome = hb2.ok && await soft(page.waitForFunction(() => /\/home$/.test(location.hash) && document.querySelector('.trip-home'), { timeout: 15000 }));
  yes(hk && nearOn.join() === '主頁' && backHome,
    `H8 主頁點「找附近」→ 找附近頁、底部亮「主頁」（${nearOn.join('、') || '沒到'}）→ 按返回回到主頁（${backHome}）`);

  // ================= R 回顧搬進「行程」分頁 =================
  console.log('\n— R 回顧搬進「行程」分頁 —');
  // R旅程中：底部分頁、最下面一列、點進去、返回
  let ok = await openTrip(page, 'R旅程中');
  const tabs = ok ? await tabState(page) : [];
  yes(tabs.map((x) => x.name).join('、') === TRIP_TABS.join('、') && !tabs.some((x) => x.name === '回顧'),
    `R1 旅程層的底部分頁是「${TRIP_TABS.join('、')}」、沒有「回顧」（讀到：${tabs.map((x) => x.name).join('、') || '沒讀到'}）`);
  ok = ok && await tabTo(page, '行程', '.itin-page');
  let L = ok ? await itinLayout(page) : null;
  yes(!!L && L.segFirst && L.on === '行程' && L.planShown && !L.memShown && L.days >= 1 && L.dayShown && L.planRows === 0
    && L.quickBeforeDays && L.quick.join('、') === '航班、住宿、待買、調整行程',
    `R2 旅程中：最上面一排「行程｜回顧」、預設亮「行程」；「行程」那一格是一排四顆（航班、住宿、待買、調整行程，沒有的不寫 0）→ 每天的行程，裡面沒有回顧；「回顧」那一格藏著（${JSON.stringify(L)}）`);
  ok = ok && await segTo(page, '回顧');
  L = ok ? await itinLayout(page) : null;
  yes(!!L && L.on === '回顧' && L.memShown && !L.planShown && L.memRowShown && !L.top
    && /回顧與成就/.test(L.rowText) && /影片與最終回顧旅程結束後開放/.test(L.rowText),
    `R3 點「回顧」：看得到那一列「回顧與成就」與「影片與最終回顧旅程結束後開放」、「行程」那一格藏起來（「${L ? L.rowText : '沒讀到'}」；${JSON.stringify(L && { on: L.on, memShown: L.memShown, planShown: L.planShown, top: L.top })}）`);
  ok = ok && await tap(page, '.itin-mem-row', '回顧與成就');
  ok = ok && await soft(page.waitForFunction(() => /\/memories$/.test(location.hash) && document.querySelector('.mem-card'), { timeout: 15000 }));
  const memTabs = ok ? await tabState(page) : [];
  const memCards = ok ? await page.evaluate(() => [...document.querySelectorAll('.mem-card .mem-card-title')].map((x) => x.textContent)) : [];
  yes(ok && memCards.includes('成就徽章') && memCards.includes('回憶影片與相簿') && memTabs.find((x) => x.on)?.name === '行程',
    `R8 點那一列進到回顧頁（卡片：${memCards.join('、') || '沒讀到'}）、底部亮的是「行程」（${memTabs.filter((x) => x.on).map((x) => x.name).join('、') || '沒有'}）`);
  const hb = ok ? await userClick(page, await page.$('#backBtn'), '頁首的返回鍵') : { ok: false };
  const backTo = hb.ok && await soft(page.waitForFunction(() => /\/itinerary$/.test(location.hash) && document.querySelector('.itin-page'), { timeout: 15000 }));
  L = backTo ? await itinLayout(page) : null;
  yes(backTo && !!L && L.on === '回顧' && L.memRowShown,
    `R9 回顧頁按返回 → 回到行程分頁、還停在「回顧」那一格（${await page.evaluate(() => location.hash.replace(/[A-Za-z0-9-]{20,}/, '…'))}；${JSON.stringify(L && { on: L.on, memRowShown: L.memRowShown })}）`);

  // R全部拍完：還沒結束就照舊預設「行程」
  ok = await openTrip(page, 'R全部拍完');
  ok = ok && await tabTo(page, '行程', '.itin-page');
  L = ok ? await itinLayout(page) : null;
  const allDoneDefault = !!L && L.on === '行程' && L.planShown && L.planRows === 0;
  ok = ok && await segTo(page, '回顧');
  const L4 = ok ? await itinLayout(page) : null;
  yes(allDoneDefault && !!L4 && L4.memRowShown && !L4.top && /回憶影片可以做了/.test(L4.rowText),
    `R4 全部拍完但旅程還沒結束：預設照舊亮「行程」（${JSON.stringify(L && { on: L.on, planShown: L.planShown, planRows: L.planRows })}）；點「回顧」是那一列、寫「回憶影片可以做了」（「${L4 ? L4.rowText : '沒讀到'}」）`);

  // R已結束：預設亮「回顧」（三張成品卡）、「行程」那一格藏著；點「行程」→ 一排四顆、每天的行程
  ok = await openTrip(page, 'R已結束');
  ok = ok && await tabTo(page, '行程', '.itin-page');
  L = ok ? await itinLayout(page) : null;
  const want = ['回憶影片與相簿', '最終回顧', '行程海報'];
  yes(!!L && L.segFirst && L.on === '回顧' && L.memShown && L.topShown && want.every((w) => L.topCards.includes(w)) && !L.memRow && !L.planShown && !L.dayShown,
    `R5 結束日過了：預設亮「回顧」、三張成品卡看得到；每天的行程藏著（${JSON.stringify(L && { on: L.on, memShown: L.memShown, topShown: L.topShown, topCards: L.topCards, memRow: L.memRow, planShown: L.planShown, dayShown: L.dayShown })}）`);
  ok = ok && await segTo(page, '行程');
  L = ok ? await itinLayout(page) : null;
  yes(!!L && L.on === '行程' && L.planShown && !L.memShown && L.dayShown && L.planRows === 0 && L.quickBeforeDays && L.quick.join('、') === '航班、住宿、待買、調整行程',
    `R6 點「行程」：跟旅程中同一個樣子——一排四顆 → 每天的行程、裡面沒有回顧（${JSON.stringify(L && { on: L.on, planShown: L.planShown, dayShown: L.dayShown, planRows: L.planRows, quick: L.quick, quickBeforeDays: L.quickBeforeDays })}）`);
  // 兩格都建過了（R5 預設回顧、R6 點了行程）才算數
  yes(!!L && L.planShown && L.days >= 1 && L.top && L.stray.length === 0,
    `R11 結束後兩格裡沒有多出來的字（例：null）（多出來的：${L ? JSON.stringify(L.stray) : '沒讀到'}；行程那一格 ${L ? L.days : 0} 天、回顧那一格有成品卡 ${L ? L.top : '?'}）`);
  const toAlbum = ok && await segTo(page, '回顧') && await tap(page, '.itin-mem .mem-card', '回憶影片與相簿')
    && await soft(page.waitForFunction(() => /\/album$/.test(location.hash), { timeout: 15000 }));
  const albumTabs = toAlbum ? await tabState(page) : [];
  yes(toAlbum && albumTabs.find((x) => x.on)?.name === '行程',
    `R10 結束後切回「回顧」點「回憶影片與相簿」到相簿頁、底部亮的是「行程」（${albumTabs.filter((x) => x.on).map((x) => x.name).join('、') || '沒到或沒有'}）`);

  // R沒結束日：預設「行程」
  ok = await openTrip(page, 'R沒結束日');
  ok = ok && await tabTo(page, '行程', '.itin-page');
  L = ok ? await itinLayout(page) : null;
  const noEndPlan = !!L && L.on === '行程' && L.planShown && L.planRows === 0 && L.quickBeforeDays;
  ok = ok && await segTo(page, '回顧');
  const L7 = ok ? await itinLayout(page) : null;
  yes(noEndPlan && !!L7 && L7.memRowShown && !L7.top,
    `R7 沒設結束日：預設亮「行程」（${JSON.stringify(L && { on: L.on, planShown: L.planShown, planRows: L.planRows, quickBeforeDays: L.quickBeforeDays })}）；「回顧」那一格是那一列、不是三張成品卡（${JSON.stringify(L7 && { memRowShown: L7.memRowShown, top: L7.top })}）`);

  // ================= C 主頁的新區塊（今天接下來、今晚住、待買、帳沒結清）=================
  console.log('\n— C 主頁的新區塊 —');
  let ck = await openTrip(page, 'C今天六站');
  let C = ck ? await homeLayout(page) : null;
  const tnNames = C && C.tn ? C.tn.items.map((x) => x.name) : [];
  // 2026-12-24 起（下午 1 點多）：台北101 拍過了 → 排在它前面、沒拍的龍山寺算走過了，下一站是後面的士林夜市（原本會一直停在龍山寺）
  yes(!!C && C.label === '下一站' && C.when === null && /士林夜市/.test(C.nextName) && !!C.tn && C.tn.label === '今天接下來' && C.tn.items.length === 2
    && /中正紀念堂/.test(tnNames[0] || '') && C.tn.items[0].time === '16:00' && /永康街/.test(tnNames[1] || '') && C.tn.items[1].time === '18:00'
    && !tnNames.some((n) => /台北101|士林夜市|龍山寺/.test(n)),
    `C1 旅程中、下一站在今天：下一站卡（${C ? C.nextName || '沒有' : '沒讀到'}）裡有「今天接下來」——後面還沒去的兩站（${C && C.tn ? C.tn.items.map((x) => `${x.time} ${x.name}`).join('／') : '沒有'}）；拍過的台北101、它前面沒拍的龍山寺不放`);
  yes(!!C && !!C.tn && C.tn.items.length === 2 && C.tn.items.every((x) => x.href.startsWith('https://www.google.com/maps/dir/?api=1&destination=') && x.tall >= 44)
    && decodeURIComponent(C.tn.items[0].href).includes('中正紀念堂'),
    `C18 「今天接下來」每一站整列都能按、直接用地圖帶過去（高 ${C && C.tn ? C.tn.items.map((x) => x.tall).join('、') : '沒讀到'}px；第一列帶到中正紀念堂）`);
  ck = ck && await tap(page, '.today-next .tn-all', '整天的行程')
    && await soft(page.waitForFunction(() => /\/itinerary$/.test(location.hash) && document.querySelector('.itin-page'), { timeout: 15000 }));
  const tnOn = ck ? (await tabState(page)).filter((x) => x.on).map((x) => x.name) : [];
  yes(ck && tnOn.join() === '行程', `C2 點「整天的行程 ›」到行程分頁、底部亮「行程」（${tnOn.join('、') || '沒到'}）`);

  // 不出現的兩種：還沒出發（沒有「今天」）、下一站不在今天
  hk = await openTrip(page, 'H還沒出發');
  const cPre = hk ? await homeLayout(page) : null;
  hk = await openTrip(page, 'R旅程中');
  const cOther = hk ? await homeLayout(page) : null;
  yes(!!cPre && cPre.card && /^還有 \d+ 天出發$/.test(cPre.cd || '') && cPre.tn === null && !!cOther && cOther.card && cOther.day === '今天第 2 天' && /台北101/.test(cOther.nextName) && cOther.tn === null,
    `C3 不出「今天接下來」：還沒出發（${cPre ? cPre.cd : '沒讀到'}，第 1 天有三站，下一站 ${cPre ? cPre.nextName : ''}）；今天只有一站（下一站 ${cOther ? cOther.nextName : '沒讀到'}）`);
  yes(!!cOther && cOther.label === '下一站' && cOther.when === null && /台北101/.test(cOther.nextName),
    `D1 今天第 2 天、第 1 天的龍山寺沒拍照：下一站是今天的台北101，不帶回第 1 天（${cOther ? cOther.nextName : '沒讀到'}；2026-12-24 以前是龍山寺）`);

  // 今晚住
  ck = await openTrip(page, 'C今天六站');
  C = ck ? await homeLayout(page) : null;
  const stayHref = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent('合成市示範路 1 號');
  yes(!!C && C.stays.length === 1 && C.stays[0].t === '🛏️ 今晚住：C旅店甲' && C.stays[0].s === '合成市示範路 1 號' && C.stays[0].href === stayHref
    && C.stays[0].n === '訂房編號 C-01，22:00 前入住' && C.stayAfterCard && C.stayBeforeTools,
    `C4 今晚住：今天落在入住～退房之間的那一間（${C ? C.stays.map((x) => `${x.t}｜${x.s}`).join('／') || '沒有' : '沒讀到'}）、點了用地圖帶到地址；訂房備註直接寫在下面（${C && C.stays[0] ? C.stays[0].n || '沒有' : '沒讀到'}）；明天才入住的、只填入住日（昨天）的不算；在下一站卡後面、小工具前面（${JSON.stringify(C && { stayAfterCard: C.stayAfterCard, stayBeforeTools: C.stayBeforeTools, hrefOk: C.stays[0]?.href === stayHref })}）`);
  hk = await openTrip(page, 'H旅伴');
  const cNoAddr = hk ? await homeLayout(page) : null;
  const nameHref = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent('C民宿');
  yes(!!cNoAddr && cNoAddr.stays.length === 1 && cNoAddr.stays[0].t === '🛏️ 今晚住：C民宿' && cNoAddr.stays[0].s === null && cNoAddr.stays[0].n === null && cNoAddr.stays[0].href === nameHref,
    `C5 今晚住沒填地址、沒寫備註：那兩行都不出現、用名稱帶路（${cNoAddr ? JSON.stringify(cNoAddr.stays.map((x) => ({ t: x.t, s: x.s, hrefOk: x.href === nameHref }))) : '沒讀到'}）`);

  // C19／C20（2026-12-24）：旅程中也提航班——今天的在下一站卡上面、明天的在今晚住下面
  hk = await openTrip(page, 'C今天飛');
  const cf1 = hk ? await homeLayout(page) : null;
  yes(!!cf1 && cf1.flight === '航班・ZZ701 今天 23:10 起飛' && cf1.order.join('、') === '第幾天、航班、下一站卡、常用三顆、天氣',
    `C19 今天要飛：「${cf1 ? cf1.flight || '沒有' : '沒讀到'}」放在下一站卡上面（${cf1 ? cf1.order.join(' → ') : '沒讀到'}）`);
  hk = await openTrip(page, 'C明天飛');
  const cf2 = hk ? await homeLayout(page) : null;
  yes(!!cf2 && cf2.flight === '航班・ZZ702 明天 08:20 起飛' && cf2.order.join('、') === '第幾天、下一站卡、常用三顆、天氣、今晚住、航班',
    `C20 明天要飛：「${cf2 ? cf2.flight || '沒有' : '沒讀到'}」放在今晚住下面（${cf2 ? cf2.order.join(' → ') : '沒讀到'}）`);

  // C13～C15（Yolin 2026-12-17：「「帶我去下一站」功能請自動加入當天的飯店」）
  hk = await openTrip(page, 'C今天拍完');
  const cDone = hk ? await homeLayout(page) : null;
  const stay5 = 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent('合成市示範路 5 號');
  yes(!!cDone && cDone.card && cDone.nextName === '🛏️ C旅店戊' && cDone.nextHref === stay5 && cDone.stays.length === 0,
    `C13 今天的站都拍完、今晚有住宿：「帶我去下一站」是飯店（${cDone ? cDone.nextName : '沒讀到'}）、帶到它的地址、不跳去第 3 天；同一間不再另外放一列「今晚住」（${JSON.stringify(cDone && { href: cDone.nextHref === stay5, stays: cDone.stays.length })}）`);
  yes(!!cDone && !!cDone.tn && cDone.tn.label === '明天先去' && cDone.tn.items.length === 1 && /士林夜市/.test(cDone.tn.items[0].name) && cDone.tn.all === '明天的行程 ›',
    `D2 今天走完、要回飯店了：下面列明天先去的站（${cDone && cDone.tn ? `${cDone.tn.label}：${cDone.tn.items.map((x) => x.name).join('／')}` : '沒有'}）`);
  hk = hk && await tap(page, '.today-next .tn-all', '明天的行程')
    && await soft(page.waitForFunction(() => /\/itinerary$/.test(location.hash) && document.querySelector('.itin-page .itin-day.open'), { timeout: 15000 }));
  const morrowDay = hk ? await page.evaluate(() => document.querySelector('.itin-page .itin-day.open')?.dataset.day || '') : '沒到';
  yes(morrowDay === '3', `D3 點「明天的行程 ›」：行程分頁直接停在明天（第 3 天；實得第 ${morrowDay} 天）`);
  // 照片還沒拍完就要回飯店：「換一站」裡挑得到；再按「自動」回到照順序
  const tapStay = async (label) => { const a = await tap(page, '.nextstn-switch', '換一站'); await sleep(400); const b = a && await tap(page, label[0], label[1]); await sleep(900); return b ? homeLayout(page) : null; };
  hk = await openTrip(page, 'C今天六站');
  const s0 = hk ? await homeLayout(page) : null;
  const s1 = hk ? await tapStay(['.here-stay', 'C旅店甲']) : null;
  const here1 = await page.evaluate(async () => (await import('./js/store.js')).getHereSpot(location.hash.split('/')[2]) || '');
  const s2 = s1 ? await tapStay(['.modal-actions .btn', '自動']) : null;
  yes(!!s0 && /士林夜市/.test(s0.nextName) && !!s1 && s1.nextName === '🛏️ C旅店甲' && s1.stays.length === 0 && here1 === '' && !!s2 && /士林夜市/.test(s2.nextName) && s2.stays.length === 1,
    `C14 「換一站」挑今晚住的飯店：下一站變成它（${s1 ? s1.nextName : '沒點到'}）、沒有寫進會同步的「現在這一站」；按「自動」回到 ${s2 ? s2.nextName : '沒點到'}`);
  yes(!!s1 && !!s1.tn && s1.tn.label === '今天接下來' && s1.tn.items.length === 2 && /士林夜市/.test(s1.tn.items[0]?.name || ''),
    `D4 今天還沒走完就先挑飯店：下面列的還是今天剩下的站（兩站），不是明天的（${s1 && s1.tn ? `${s1.tn.label}：${s1.tn.items.map((x) => x.name).join('／')}` : '沒有'}）`);
  const s3 = s2 ? await tapStay(['.here-pick', '龍山寺']) : null;
  const s3n = s3 && s3.tn ? s3.tn.items.map((x) => x.name) : [];
  const s4 = s3 ? await tapStay(['.modal-actions .btn', '自動']) : null;
  yes(!!s3 && s3.label === '現在這一站' && /龍山寺/.test(s3.nextName) && s3n.length === 2 && /士林夜市/.test(s3n[0]) && /中正紀念堂/.test(s3n[1]) && !!s4 && /士林夜市/.test(s4.nextName),
    `D11 自己挑了前面的站（${s3 ? s3.nextName : '沒點到'}）：「今天接下來」只列後面還沒去的兩站（${s3n.join('／') || '沒有'}），拍過的台北101 不列`);

  // ---- D 下一站以今天為準（2026-12-24；規則本身由 nextstoptest 驗，這裡走畫面上的入口）----
  console.log('\n— D 下一站以今天為準 —');
  // D沒有任務：站名自己造的、都沒有任務（用 Google 找的店家多半是這樣）；今天兩站，第一站 09:00 停 1 小時（下午 1 點早就離開）
  hk = await openTrip(page, 'D沒有任務');
  const dNo = hk ? await homeLayout(page) : null;
  yes(!!dNo && dNo.card && /D乙二/.test(dNo.nextName) && dNo.nextHref !== '',
    `D5 整趟都沒有任務：下一站是今天還沒去的那一站（${dNo ? dNo.nextName || '沒有下一站卡' : '沒讀到'}；09:00 那一站時間過了、昨天的不算）`);
  // 換一站的清單：今天排最前面，標出現在的下一站；挑昨天的一站 → 卡上寫是第幾天的
  await tap(page, '.nextstn-switch', '換一站'); await sleep(500);
  const pickList = await page.evaluate(() => ({
    days: [...document.querySelectorAll('.modal-body .section-label')].map((e) => e.textContent),
    tag: [...document.querySelectorAll('.here-pick')].filter((b) => b.querySelector('.here-pick-tag')).map((b) => b.querySelector('.here-pick-name').textContent),
    first: document.querySelector('.here-pick .here-pick-name')?.textContent || '', time: document.querySelector('.here-pick .here-pick-time')?.textContent || '' }));
  yes(pickList.days.join() === '今天・第 2 天,第 3 天,第 1 天' && pickList.first === 'D乙一' && pickList.time === '09:00' && pickList.tag.join() === 'D乙二',
    `D7 旅程中「換一站」：今天排最前面、再來是後面的日子、過去的放最後（${pickList.days.join('、') || '沒打開'}）；每站寫幾點到（${pickList.first} ${pickList.time}）、標出現在的下一站（${pickList.tag.join() || '沒標'}）`);
  await tap(page, '.here-pick', 'D甲一'); await sleep(900);
  const dPick = await homeLayout(page);
  yes(!!dPick && dPick.label === '現在這一站' && dPick.when === '第 1 天' && /D甲一/.test(dPick.nextName) && dPick.tn === null,
    `D8 挑了別天的站：卡上寫「${dPick ? dPick.label : '沒讀到'}・${dPick ? dPick.when || '沒寫哪一天' : ''}」${dPick ? dPick.nextName : ''}`);
  // 昨天挑的不算數：把那一筆的時間改成昨天（使用者隔天打開的樣子）
  const dNext = await page.evaluate(async () => {
    const s = await import('./js/store.js'), id = location.hash.split('/')[2], r = s.hereRecord(id);
    const db = await import('./js/db.js'); await db.putRecord({ ...r, updatedAt: r.updatedAt - 86400000 });
    return !!r;
  });
  await page.reload({ waitUntil: 'networkidle0' });
  await soft(page.waitForSelector('.trip-home', { timeout: 15000 }));
  const dStale = await homeLayout(page);
  yes(dNext && !!dStale && dStale.label === '下一站' && /D乙二/.test(dStale.nextName), `D9 昨天挑的那一站，今天打開不沿用：回到今天的下一站（${dStale ? `${dStale.label} ${dStale.nextName}` : '沒讀到'}）`);
  // 手機放口袋一陣子再打開：時間過了 14:00（現在這一站的離開時間），回到前景時自己換成下一站，不必重新進來
  hk = await openTrip(page, 'D時間到了');
  const w1 = hk ? await homeLayout(page) : null;
  await page.emulateTimezone(tzAt(14));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await sleep(900);
  const w2 = await homeLayout(page);
  await page.emulateTimezone(TZ);
  yes(!!w1 && /D時甲/.test(w1.nextName) && !!w2 && /D時乙/.test(w2.nextName), `D6 13 點多是 ${w1 ? w1.nextName : '沒讀到'}（12:00 停 2 小時），過了 14 點再回到 App 就是 ${w2 ? w2.nextName : '沒讀到'}`);
  // 今天走完、沒填住宿、後面也沒有站：講一聲，換一站照樣按得到
  hk = await openTrip(page, 'D都走完了');
  const dRest = hk ? await homeLayout(page) : null;
  yes(!!dRest && dRest.card && dRest.label === '今天沒有要去的站了' && dRest.switch && !dRest.go && dRest.end === null,
    `D10 今天走完、沒有住宿、後面沒有站：「${dRest ? dRest.label || '沒有卡' : '沒讀到'}」＋換一站（不帶回第 1 天沒拍完的站）`);

  // C16（v1.136.0，Yolin 2026-12-17：「換一站選項還是沒有當天飯店」）：還沒出發時，每一天的站後面列那一天晚上住的；挑得到
  hk = await openTrip(page, 'H還沒出發');
  const preId = await page.evaluate(async (a, b) => {
    const s = await import('./js/store.js'), id = location.hash.split('/')[2];
    await s.put({ id: 'stayC16', type: 'stay', tripId: id, name: 'C連住旅館', checkIn: a, checkOut: b, address: '', note: '' });
    return id;
  }, plus(3), plus(5));
  const b16 = await homeLayout(page);
  await tap(page, '.nextstn-switch', '換一站'); await sleep(500);
  const l16 = await page.evaluate(() => [...document.querySelectorAll('.modal-body .section-label, .modal-body .here-pick')].map((e) => (e.matches('.section-label') ? e.textContent : (e.matches('.here-stay') ? '住:' : '站:') + e.querySelector('.here-pick-name').textContent)));
  const i1 = l16.indexOf('第 1 天'), i2 = l16.indexOf('第 2 天');
  await page.evaluate(() => { const b = [...document.querySelectorAll('.here-stay')].pop(); if (b) b.click(); }); await sleep(900);
  await page.evaluate(() => document.getElementById('modalRoot').replaceChildren());   // 沒挑到時選單還開著，會擋住後面每一條
  const a16 = await homeLayout(page);
  yes(!!hk && !!b16 && !/C連住旅館/.test(b16.nextName || '') && i1 >= 0 && i2 > i1 + 3 && l16[i2 - 1] === '住:C連住旅館' && l16[i2 + 1] === '住:C連住旅館' && l16.filter((x) => x.startsWith('住:')).length === 2 && !l16.includes('回飯店') && !l16.includes('第 3 天'),
    `C16 還沒出發：「換一站」每一天的最後列那一天晚上住的飯店（退房那天不列）：${JSON.stringify(l16)}`);
  yes(!!a16 && a16.nextName === '🛏️ C連住旅館', `C17 挑了出發後才住的飯店：下一站變成它（${a16 ? a16.nextName : '沒讀到'}）`);
  await page.evaluate(async (id) => { localStorage.removeItem('tripquest.hereStay.' + id); await (await import('./js/store.js')).remove('stayC16'); }, preId);

  // 待買（出發前）
  hk = await openTrip(page, 'H還沒出發');
  const cB = hk ? await homeLayout(page) : null;
  yes(!!cB && cB.buy === '待買還有 2 項沒買' && cB.order.join('、') === '出發倒數、每天的行程、待買、天氣、下一站卡' && cB.near,
    `C6 出發前：「${cB ? cB.buy || '沒有' : '沒讀到'}」（三項裡一項買好了）；由上到下（2026-12-24 起先放排到哪了、還缺什麼，帶我去下一站放最後）：${cB ? cB.order.join(' → ') : '沒讀到'}`);
  hk = hk && await tap(page, '.trip-home .th-buy', '待買還有')
    && await soft(page.waitForFunction(() => /\/buy$/.test(location.hash) && document.querySelector('.buy-input'), { timeout: 15000 }));
  const buyOn = hk ? (await tabState(page)).filter((x) => x.on).map((x) => x.name) : [];
  yes(hk && buyOn.join() === '行程', `C7 點了到待買清單、底部亮「行程」（${buyOn.join('、') || '沒到'}）`);
  hk = await openTrip(page, 'C都買好了');
  const cAllBought = hk ? await homeLayout(page) : null;
  yes(!!C && C.card && C.buy === null && C.quick[2]?.t === '待買 1 項' && !!cAllBought && /^還有 \d+ 天出發$/.test(cAllBought.cd || '') && cAllBought.buy === null,
    `C8 不放「還有 N 項沒買」那一列：旅程中（C今天六站有一項沒買，寫在常用三顆裡：${C ? C.quick[2]?.t || '沒有' : '沒讀到'}）、出發前但全買好了（${cAllBought ? cAllBought.buy || '沒有' : '沒讀到'}）`);

  // 帳沒結清（結束後）
  ck = await openTrip(page, 'C帳沒清');
  C = ck ? await homeAfterMoney(page) : null;
  yes(!!C && C.moneyChecked && C.money === '💰 還有 1 筆帳沒結清' && C.moneyAfterEnd && C.moneyBeforeTools && C.stays.length === 0 && C.end === '🎁 旅程結束了',
    `C9 結束後帳還沒清：「${C ? C.money || '沒有' : '沒讀到'}」、在旅程結束卡後面、小工具前面；住宿日期蓋到今天也不出「今晚住」（旅程結束了；今晚住 ${C ? C.stays.length : '?'} 張）`);
  ck = ck && await tap(page, '.trip-home .th-money', '帳沒結清')
    && await soft(page.waitForFunction(() => /\/expenses$/.test(location.hash), { timeout: 15000 }));
  const moneyOn = ck ? (await tabState(page)).filter((x) => x.on).map((x) => x.name) : [];
  yes(ck && moneyOn.join() === '分帳', `C10 點了到分帳頁、底部亮「分帳」（${moneyOn.join('、') || '沒到'}）`);
  const noMoney = [];
  for (const title of ['C帳結清', 'C匯率查不到', 'R已結束']) {
    const okT = await openTrip(page, title);
    const X = okT ? await homeAfterMoney(page) : null;
    noMoney.push({ title, slot: !!X && X.moneySlot, checked: !!X && X.moneyChecked, money: X ? X.money : '沒讀到' });
  }
  yes(noMoney.length === 3 && noMoney.every((x) => x.slot && x.checked && x.money === null),
    `C11 結束後不放帳（算完了才判）：結清了、有一筆查不到匯率（算不準）、沒有花費（${JSON.stringify(noMoney)}）`);
  hk = await openTrip(page, 'C今天六站');
  const cRun = hk ? await homeLayout(page) : null;
  yes(!!cRun && cRun.card && !cRun.moneySlot && cRun.money === null,
    `C12 旅程還沒結束：主頁不放帳（C今天六站有一筆只算自己的花費；帳那一格 ${cRun ? cRun.moneySlot : '沒讀到'}）`);

  // ================= N 主頁補內容（v1.86.0）=================
  console.log('\n— N 主頁補內容 —');
  const money = await page.evaluate(async () => { const fx = await import('./js/fx.js'); await fx.loadCurrencies(); return [fx.fmtMoney(1200, 'TWD'), fx.fmtMoney(400, 'TWD')]; });
  // N結束有照片：這趟的數字、照片列
  let nk = await openTrip(page, 'N結束有照片');
  let N = nk ? await homeExtra(page) : null;
  const wantCells = ['2｜天', '2｜個景點', '4｜張照片', `${money[0]}｜花費`];
  yes(!!N && !!N.nums && N.nums.checked && N.nums.title === '這趟的數字' && JSON.stringify(N.nums.cells) === JSON.stringify(wantCells) && money[0].includes('1,200')
    && N.numsAfterEnd && N.numsBeforeTools,
    `N1 結束後「這趟的數字」：兩天、兩站、四張照片、花費 ${money[0]}（實得 ${N && N.nums ? N.nums.cells.join('／') : '沒有'}）；在旅程結束卡後面、小工具前面（${JSON.stringify(N && { numsAfterEnd: N.numsAfterEnd, numsBeforeTools: N.numsBeforeTools })}）`);
  yes(!!N && !!N.nums && N.nums.lines.length === 4 && N.nums.lines.every((n) => n === 1),
    `N12 這趟的數字每一格的數字都在同一行、不從中間斷開（390px 寬；各格幾行 ${N && N.nums ? JSON.stringify(N.nums.lines) : '沒讀到'}）`);
  yes(!!N && typeof N.endStats === 'string' && /^完成 \d+ \/ \d+ 個任務$/.test(N.endStats) && !N.endStats.includes('照片'),
    `N1 結束卡上只留任務數、不再寫「拍了 N 張照片」（同一個數字不講兩次；「${N ? N.endStats : '沒讀到'}」）`);
  yes(!!N && !!N.shots && N.shots.visible && N.shots.title === '📸 這趟的照片' && JSON.stringify(N.shots.widths) === '[10,9,8]'
    && N.shots.aria.includes('共 4 張') && N.numsBeforeShots && N.shotsBeforeTools,
    `N2 照片列：讚多的先（1 讚那張）、同讚數新的先；2 讚但載不到的那張不放（寬度順序 ${N && N.shots ? JSON.stringify(N.shots.widths) : '沒有'}，要 [10,9,8]；標題「${N && N.shots ? N.shots.title : ''}」；在這趟的數字後面、小工具前面）`);
  nk = nk && await tap(page, '.trip-home .th-shots', '這趟的照片')
    && await soft(page.waitForFunction(() => /\/people$/.test(location.hash), { timeout: 15000 }));
  const shotOn = nk ? (await tabState(page)).filter((x) => x.on).map((x) => x.name) : [];
  yes(nk && shotOn.join() === '照片', `N3 點照片列到照片分頁、底部亮「照片」（${shotOn.join('、') || '沒到'}）`);

  // 有才放：沒照片沒花費（R已結束）、查不到匯率（C匯率查不到）對照全部台幣（C帳結清）
  nk = await openTrip(page, 'R已結束');
  N = nk ? await homeExtra(page) : null;
  yes(!!N && !!N.nums && N.nums.checked && JSON.stringify(N.nums.cells) === JSON.stringify(['2｜天', '2｜個景點']) && N.slotChecked && N.slotEmpty && !N.shots,
    `N4 結束後沒照片、沒花費：數字只有天數與景點（${N && N.nums ? N.nums.cells.join('／') : '沒有'}）、不放 0 張照片與 0 元；照片列不放（算完了 ${N ? N.slotChecked : '?'}、空的 ${N ? N.slotEmpty : '?'}）`);
  nk = await openTrip(page, 'C匯率查不到');
  const nFx = nk ? await homeExtra(page) : null;
  nk = await openTrip(page, 'C帳結清');
  const nEven = nk ? await homeExtra(page) : null;
  yes(!!nFx && !!nFx.nums && nFx.nums.checked && JSON.stringify(nFx.nums.cells) === JSON.stringify(['2｜天', '1｜個景點'])
    && !!nEven && !!nEven.nums && nEven.nums.checked && JSON.stringify(nEven.nums.cells) === JSON.stringify(['2｜天', '1｜個景點', `${money[1]}｜花費`]),
    `N5 有一筆查不到匯率（日圓）→ 不放花費（${nFx && nFx.nums ? nFx.nums.cells.join('／') : '沒有'}）；對照：全部台幣的那一趟放（${nEven && nEven.nums ? nEven.nums.cells.join('／') : '沒有'}）`);

  // 照片列：載不到就不放（R全部拍完的照片都沒有存圖）；旅程中有照片就有（N旅程中有照片）；旅程中沒照片不放、沒有數字與預覽（R旅程中）
  nk = await openTrip(page, 'R全部拍完');
  N = nk ? await homeExtra(page) : null;
  yes(!!N && N.slot && N.slotChecked && N.slotEmpty && !N.shots && !N.nums && !N.plan,
    `N6 全部拍完但照片都載不到：照片列整段不放（算完了 ${N ? N.slotChecked : '?'}、空的 ${N ? N.slotEmpty : '?'}）；還沒結束、沒有這趟的數字（${N ? !!N.nums : '?'}）`);
  nk = await openTrip(page, 'N旅程中有照片');
  N = nk ? await homeExtra(page) : null;
  yes(!!N && !!N.shots && JSON.stringify(N.shots.widths) === '[11]' && !N.nums && !N.plan && !N.flight,
    `N7 旅程中有照片：照片列在（寬度 ${N && N.shots ? JSON.stringify(N.shots.widths) : '沒有'}）；旅程中不放這趟的數字、行程預覽、航班（${JSON.stringify(N && { nums: !!N.nums, plan: !!N.plan, flight: N.flight })}）`);
  nk = await openTrip(page, 'R旅程中');
  N = nk ? await homeExtra(page) : null;
  yes(!!N && N.slotChecked && N.slotEmpty && !N.nums && !N.plan && !N.flight,
    `N11 旅程中沒照片：照片列不放、沒有數字、預覽、航班（${JSON.stringify(N && { slotChecked: N.slotChecked, slotEmpty: N.slotEmpty, nums: !!N.nums, plan: !!N.plan, flight: N.flight })}）`);

  // 出發前：每天的行程預覽＋航班
  const md = (k) => { const [, m, d] = plus(k).split('-').map(Number); return `${m}/${d}`; };
  // 要的路線從資料讀（第 1 天排第一與最後的站名），不從畫面的函式算
  const preNames = await page.evaluate(async () => {
    const s = await import('./js/store.js');
    const rec = s.exportRecords().find((r) => r.type === 'trip' && r.title === 'H還沒出發');
    return rec ? s.spotsOf(rec.id).filter((x) => (x.day || 1) === 1).map((x) => x.name) : [];
  });
  nk = await openTrip(page, 'H還沒出發');
  N = nk ? await homeExtra(page) : null;
  const wantRoute = preNames.length > 1 ? `${preNames[0]} → ${preNames[preNames.length - 1]}` : null;
  yes(preNames.length === 3 && !!N && !!N.plan && N.plan.title === '每天的行程' && N.plan.days.length === 1
    && N.plan.days[0].n === '第 1 天' && N.plan.days[0].d === md(3) && N.plan.days[0].r === wantRoute && N.plan.more === '看全部 3 天 ›'
    && N.planAfterCd && N.planBeforeCard && N.flight === null && !N.nums,
    `N8 出發前：「每天的行程」預覽一列「${N && N.plan ? N.plan.days.map((d) => `${d.n} ${d.d} ${d.r}`).join('／') : '沒有'}」（要「第 1 天 ${md(3)} ${wantRoute}」）、右邊「${N && N.plan ? N.plan.more : ''}」、在出發倒數下面、下一站卡上面；沒有航班就不放航班（${N ? N.flight : '?'}）`);
  yes(!!N && !!N.plan && N.plan.gaps.map((g) => `${g.t}→${g.go}`).join('｜') === '第 2、3 天還沒排景點→去排｜還沒填住宿→去填' && N.plan.gaps.every((g) => g.h >= 44),
    `N13 出發前寫出還缺什麼：${N && N.plan ? N.plan.gaps.map((g) => `${g.t}（${g.go}，高 ${g.h}px）`).join('、') || '沒有' : '沒讀到'}`);
  // 點「去排」→ 調整行程直接停在沒排的那一天（日期列亮第 2 天、第 2 天的標題在日期列正下方）；點「去填」→ 住宿頁
  const gap1 = nk && await tap(page, '.trip-home .thp-gap', '還沒排景點')
    && await soft(page.waitForFunction(() => /\/plan\?day=2$/.test(location.hash) && document.querySelector('.plan-page .ds-day.on'), { timeout: 15000 }));
  await sleep(700);
  const gapAt = gap1 ? await page.evaluate(() => { const e = document.querySelector('.plan-divider[data-day="2"]').getBoundingClientRect(), s = document.querySelector('.plan-page .daystrip').getBoundingClientRect();
    return { on: document.querySelector('.plan-page .ds-day.on').dataset.day, off: Math.round(e.top - s.bottom) }; }) : null;
  nk = await openTrip(page, 'H還沒出發');
  const gap2 = nk && await tap(page, '.trip-home .thp-gap', '還沒填住宿') && await soft(page.waitForFunction(() => /\/stays$/.test(location.hash), { timeout: 15000 }));
  yes(!!gapAt && gapAt.on === '2' && gapAt.off >= -2 && gapAt.off <= 200 && gap2,
    `N14 點「去排」到調整行程、停在第 ${gapAt ? gapAt.on : '？'} 天（離日期列 ${gapAt ? gapAt.off : '？'}px）；點「去填」到住宿頁（${gap2}）`);
  nk = await openTrip(page, 'H還沒出發');
  nk = nk && await tap(page, '.trip-home .thp-head', '每天的行程')
    && await soft(page.waitForFunction(() => /\/itinerary$/.test(location.hash) && document.querySelector('.itin-page'), { timeout: 15000 }));
  const planOn = nk ? (await tabState(page)).filter((x) => x.on).map((x) => x.name) : [];
  L = nk ? await itinLayout(page) : null;
  yes(nk && planOn.join() === '行程' && !!L && L.on === '行程' && L.dayShown,
    `N8 點標題那一列到行程分頁、底部亮「行程」、那一排亮「行程」、看得到每天的行程（${planOn.join('、') || '沒到'}；${JSON.stringify(L && { on: L.on, dayShown: L.dayShown })}）`);
  nk = await openTrip(page, 'N七天');
  N = nk ? await homeExtra(page) : null;
  yes(!!N && !!N.plan && N.plan.days.map((d) => d.n).join() === '第 1 天,第 2 天,第 3 天,第 4 天,第 5 天' && N.plan.days.map((d) => d.r).join() === 'N站1,N站2,N站3,N站4,N站5'
    && N.plan.days[4].d === md(7) && N.plan.more === '看全部 7 天 ›' && N.plan.gaps.map((g) => g.t).join() === '還沒填住宿',
    `N9 七天的旅程：預覽只列前 5 天、標題寫「看全部 7 天」，每天都有站就不說還沒排（${N && N.plan ? N.plan.days.map((d) => `${d.n}｜${d.d}｜${d.r}`).join('／') : '沒有'}；${N && N.plan ? N.plan.more : ''}）`);
  nk = nk && await tap(page, '.trip-home .thp-day', 'N站3')
    && await soft(page.waitForFunction(() => /\/itinerary$/.test(location.hash) && document.querySelector('.itin-page .itin-day.open'), { timeout: 15000 }));
  const day3 = nk ? await page.evaluate(() => document.querySelector('.itin-page .itin-day.open').dataset.day) : '沒到';
  yes(day3 === '3', `N15 點預覽裡的第 3 天：行程分頁直接停在第 3 天（實得第 ${day3} 天）`);
  nk = await openTrip(page, 'C都買好了');
  N = nk ? await homeExtra(page) : null;
  yes(!!N && N.flight === '航班・ZZ123 還有 3 天起飛' && N.flightAfterPlan && N.flightBeforeCard,
    `N10 出發前有航班：「${N ? N.flight || '沒有' : '沒讀到'}」、在行程預覽後面、下一站卡前面（${JSON.stringify(N && { flightAfterPlan: N.flightAfterPlan, flightBeforeCard: N.flightBeforeCard })}）`);

  // ================= 記一筆、旅程清單、從手機桌面圖示打開（2026-12-24）=================
  console.log('\n— 記一筆、旅程清單、從桌面圖示打開 —');
  hk = await openTrip(page, 'C今天六站');
  hk = hk && await tap(page, '.th-quick button', '記一筆') && await soft(page.waitForSelector('.modal-card .numpad-display', { timeout: 10000 }));
  const form = hk ? await page.evaluate(() => ({ where: location.hash.split('/').pop(), day: [...document.querySelectorAll('.exp-dayrow .on')].map((b) => b.textContent).join(), save: (() => { const b = [...document.querySelectorAll('.modal-actions button')].find((x) => x.textContent === '儲存'); const r = b && b.getBoundingClientRect(); return !!r && r.bottom <= innerHeight; })() })) : null;
  for (const k of ['1', '2', '0']) await tap(page, '.modal-card .numpad button', k);
  await tap(page, '.modal-actions button', '儲存'); await sleep(900);
  const spent = await page.evaluate(async () => { const s = await import('./js/store.js'), id = location.hash.split('/')[2];
    const e = s.exportRecords().filter((r) => r.type === 'expense' && r.tripId === id).sort((a, b) => b.createdAt - a.createdAt); return { where: location.hash.split('/').pop(), n: e.length, amount: e[0]?.amount, day: e[0]?.day ?? null, open: !!document.querySelector('.modal-card') }; });
  yes(!!form && form.where === 'home' && form.day === '今天・第 2 天' && form.save && spent.where === 'home' && !spent.open && spent.n === 2 && spent.amount === 120 && spent.day === 2,
    `H13 主頁按「記一筆」：直接開表單（不換頁）、「哪一天」已經選好「${form ? form.day : '沒開'}」、「儲存」不用滑就看得到；打 120 存好留在主頁、記在第 ${spent.day} 天（${JSON.stringify({ form, spent })}）`);
  await toHome(page);
  const cards = await page.evaluate(() => [...document.querySelectorAll('.trip-card')].map((c) => ({ t: c.querySelector('.trip-card-title, h3, h2')?.textContent || c.textContent.slice(0, 12), now: [...c.querySelectorAll('.trip-card-now span')].map((x) => x.textContent).join('｜') })));
  const nowOf = (name) => cards.filter((c) => c.t.includes(name)).map((c) => c.now).join();
  const firstIdle = cards.findIndex((c) => !c.now), lastOn = cards.map((c) => !!c.now).lastIndexOf(true);
  yes(nowOf('C今天六站') === '今天第 2 天｜下一站 士林夜市' && nowOf('C今天拍完') === '今天第 2 天｜今晚住 C旅店戊' && nowOf('H還沒出發') === '' && nowOf('R已結束') === '' && lastOn >= 0 && firstIdle > lastOn,
    `H14 旅程清單：進行中的排最前面，卡上寫今天第幾天、下一站（C今天六站「${nowOf('C今天六站')}」、C今天拍完「${nowOf('C今天拍完')}」）；還沒出發、已結束的不寫`);

  // 從手機桌面圖示打開：另開一個乾淨的瀏覽器分身，假裝是從主畫面開的（同 installtest 的 standalone 模擬）
  const ctx = await browser.createBrowserContext();
  const app = await ctx.newPage();
  await app.emulateTimezone(TZ); await app.setViewport({ width: 390, height: 844 });
  await app.setRequestInterception(true);
  app.on('request', (r) => (r.url().startsWith(ORIGIN) ? r.continue() : r.respond({ status: 503, contentType: 'text/plain', body: '' })));
  app.on('pageerror', (e) => { console.log('  [pageerror]', e.message); process.exitCode = 1; });
  await app.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0' });
  await app.waitForSelector('.hero', { timeout: 20000 });
  const addTrip = (title, a, b) => app.evaluate(async (title, a, b) => { const s = await import('./js/store.js'); const g = 'g' + title, t = 't' + title;
    await s.put({ id: g, type: 'group', name: 'g' }); await s.put({ id: t, type: 'trip', groupId: g, title, allowWiki: false, startDate: a, endDate: b });
    await s.put({ id: 's' + title, type: 'spot', tripId: t, name: title + '站', day: 2, order: 0 }); }, title, a, b);
  await addTrip('pre', plus(3), plus(5)); await addTrip('now', plus(-1), plus(1));
  const openApp = async (hash = '', fresh = true) => {      // fresh：App 整個關掉再打開（分頁的 sessionStorage 是空的）
    if (fresh) await app.evaluate(() => sessionStorage.clear());
    await app.goto('about:blank'); await app.goto(`${ORIGIN}/${hash}`, { waitUntil: 'networkidle0' });
    await soft(app.waitForSelector('#view .page, .hero', { timeout: 15000 })); await sleep(400);
    return app.evaluate(() => `${location.hash || '#/'}｜${document.querySelector('.trip-home') ? '主頁' : document.querySelector('.trip-card') ? '清單' : '別頁'}`);
  };
  const inBrowser = await openApp();
  const fake = await app.evaluateOnNewDocument(() => { const mm = window.matchMedia.bind(window);
    window.matchMedia = (q) => (/display-mode:\s*standalone/.test(q) ? { matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q)); });
  const icon1 = await openApp(), again1 = await openApp('', false), deep = await openApp('#/trip/tpre/itinerary');
  yes(icon1 === '#/trip/tnow/home｜主頁', `H15 旅程中從手機桌面圖示打開：直接進今天的主頁（${icon1}）`);
  yes(inBrowser === '#/｜清單' && again1 === '#/｜清單' && deep.startsWith('#/trip/tpre/itinerary'),
    `H16 不搶路：一般瀏覽器打開（${inBrowser}）、同一次裡再載入清單（${again1}）照舊停在清單；網址本來就指到某一頁的照那一頁（${deep}）`);
  await openApp();                                          // 再從圖示打開一次，按返回：回得到清單（不會又被帶進主頁）
  const bk = await userClick(app, await app.$('#backBtn'), '頁首的返回鍵');
  const list = bk.ok && await soft(app.waitForFunction(() => (location.hash === '#/' || location.hash === '') && document.querySelector('.trip-card'), { timeout: 10000 }));
  yes(list, `H17 帶進主頁之後按返回：回到旅程清單（${list}）`);
  await addTrip('two', plus(-1), plus(2));
  const two = await openApp();
  yes(two === '#/｜清單', `H18 同時有兩趟在進行：不替他選，停在清單（${two}）`);
  await app.removeScriptToEvaluateOnNewDocument(fake.identifier);
  await ctx.close();

  console.log('\n主頁與回顧測試結束');
} catch (e) {
  console.log('✗ 例外：' + (e && e.stack || e));
  process.exitCode = 1;
} finally {
  await browser.close();
  web.kill();
}
console.log(`\n${pass} 項通過` + (process.exitCode ? '，有失敗' : ''));
