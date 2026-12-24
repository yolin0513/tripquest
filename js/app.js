// 進入點：註冊 SW、初始化 store、掛路由、管理頂列

import { route, setNotFound, startRouter, navigate, currentRoute, back, resetHistory, bootLoading, setTopbar } from './router.js';
import * as store from './store.js';
import { mount, h, toast, smoothScrollTo } from './ui.js';
import { uiIcon, UI_ICON_NAMES } from './uiicons.js';
import { apply as applyPrefs } from './prefs.js';
import { initIdentity } from './identity.js';
import { mascotHead, reducedMotion } from './glyphs.js';
import { TAB_MASCOT, tabBadge } from './tabicons.js';
import { isStandalone } from './install.js';
import { tripPhase } from './tripday.js';

const backBtn = document.getElementById('backBtn');
const topTitle = document.getElementById('topTitle');
const topActionBtn = document.getElementById('topActionBtn');

let _action = null;
backBtn.addEventListener('click', () => {
  const r = currentRoute();
  // 「主畫面」（旅程首頁、行程 / 照片牆 / 分帳分頁、設定）按返回 → 一步跳回「我的旅程」；
  // 其他都是小功能頁（景點、任務、海報、天氣、回顧影片、求助…），返回 = 回上一個實際畫面。
  if (r && isMainScreen(r.path)) { resetHistory('/'); return; }
  back(fallbackFor(r));
});

function isMainScreen(p) {
  if (p === '/' || p === '/settings') return true;
  if (/^\/trip\/[^/]+$/.test(p)) return true;                       // 旅程首頁（任務清單）
  if (/^\/trip\/[^/]+\/(home|itinerary|people|expenses)$/.test(p)) return true;  // 底部分頁（行程分頁 2026-11-13 加、主頁 v1.84.0 加）
  // 回顧（memories）v1.84.0 起不是底部分頁，是「行程」分頁裡的一頁：返回＝回上一個畫面（多半是行程分頁）
  return false;
}
topActionBtn.addEventListener('click', () => { if (_action) _action.onClick(); });

// 緊急求助浮動鈕：任何畫面都能一鍵進入。兩頁不放：SOS 那一頁本身；「調整行程」（Yolin 2026-12-24：它蓋住右下角那一站的 ▼）
const sosFab = document.getElementById('sosFab');
if (sosFab) {
  sosFab.addEventListener('click', () => {
    const r = currentRoute();
    const m = r && r.path.match(/^\/trip\/([^/]+)/);
    navigate(m ? `/trip/${m[1]}/sos` : '/sos');
  });
  const syncFab = () => {
    const p = (location.hash.replace(/^#/, '') || '/').split('?')[0];
    sosFab.hidden = /\/(sos|plan)$/.test(p);
  };
  window.addEventListener('hashchange', syncFab);
  syncFab();
}

// 只有「直接深連結進來、沒有可退歷史」時才會用到：退去合理的上一層
function fallbackFor(r) {
  if (!r) return '/';
  const p = r.path;
  if (p.startsWith('/quest/')) {
    const q = store.getRaw(r.params.id);
    return q ? `/trip/${q.tripId}` : '/';
  }
  const m = p.match(/^\/trip\/([^/]+)\//);
  // 回顧頁的入口在「行程」分頁、天氣頁與找附近的入口在主頁（v1.84.0）
  if (m && /\/memories$/.test(p)) return `/trip/${m[1]}/itinerary`;
  if (m && /\/(weather|nearby)$/.test(p)) return `/trip/${m[1]}/home`;
  if (m) return `/trip/${m[1]}`;
  return '/';
}

// 不匯出：畫面改頂列一律用路由器給的 setTop（綁著那一次換頁，過期的不准改，見 router.js）
function setTop({ title, back = true, action = null }) {
  // 標題左邊放雪納瑞的頭（吉祥物，2026-11-13 取代背包、一樣高；見 js/glyphs.js）；字放在自己的 span 裡，長了照樣截斷
  topTitle.replaceChildren(mascotHead(), h('span', { class: 'top-title-text' }, title || 'TripQuest'));
  document.title = title ? `${title}｜TripQuest` : 'TripQuest 旅圖任務';
  backBtn.hidden = !back;
  _action = action;
  if (action) {
    topActionBtn.hidden = false;
    // 2026-11-13 頁首右上改成有字的按鈕（風格提案第 11 項）：圖示＋短字；讀螢幕的軟體照舊讀完整的 label
    topActionBtn.replaceChildren(
      h('span', { 'aria-hidden': 'true' }, UI_ICON_NAMES.includes(action.icon) ? uiIcon(action.icon, 22) : (action.icon || '＋')),
      h('span', { class: 'top-act-text', 'aria-hidden': 'true' }, action.short || action.label || ''));
    topActionBtn.setAttribute('aria-label', action.label || '');
  } else {
    topActionBtn.hidden = true;
  }
}

// 主畫面不在這裡畫：畫面函式用路由器給的 drawPage(node)、setTop(opts)，重畫自己用 refreshPage()（見 router.js）
setTopbar(setTop);

// ---- 底部功能列（依所在位置切換：首頁層 vs 旅程層）----
const tabbar = document.getElementById('tabbar');

function currentPath() { return (location.hash.replace(/^#/, '') || '/').split('?')[0]; }

function tripIdOfPath(p) {
  let m = p.match(/^\/trip\/([^/]+)/);
  if (m) return m[1];
  m = p.match(/^\/quest\/([^/]+)/);
  if (m) { const q = store.getRaw(m[1]); return q ? q.tripId : null; }
  return null;
}

// v1.96.0 旅程那一層的五格換成吉祥物圓形頭像（js/tabicons.js；docs/DESIGN_吉祥物融入介面.md 3.12）：照分頁的字對哪一隻，
// 表上沒有的（「我的旅程」「設定」那一層）照舊用表情符號。選中 30px、未選中 26px。
// 切到別格時，新選中那一格的那隻跳一下（只動 transform）：renderTabs 算好這一次要不要跳，放在 tabHop。
let tabHop = false;
function tabItem(icon, label, href, active) {
  const kind = TAB_MASCOT[label];
  let ti;
  if (kind) {
    const b = tabBadge(kind, active ? 30 : 26);
    if (active && tabHop) b.classList.add('tab-hop');
    ti = h('span', { class: 'ti ti-mc' }, b);
  } else {
    // v1.115.0 批四：首頁層兩格（我的旅程、設定）換成介面圖示（js/uiicons.js）；不是圖示名字的照舊當字
    ti = h('span', { class: 'ti' }, UI_ICON_NAMES.includes(icon) ? uiIcon(icon, active ? 30 : 26) : icon);
  }
  const el = h('a', { class: 'tab' + (active ? ' active' : ''), href: '#' + href }, ti, h('span', {}, label));
  // 已經在這一頁時再按同一個分頁 → 回到最上面。
  //
  // 判斷「已經在這一頁」一定要比對**完整網址**，不能用 active。
  // active 的意思是「現在在這個分頁的區域裡」—— 在景點頁、任務詳情、調整行程、
  // 海報、天氣頁時，「任務」都是 active，但那時候按「任務」是要**回到任務清單**。
  // 用 active 判斷會把那些頁面的返回路徑整個擋掉，人就被困在子頁面出不來。
  el.addEventListener('click', (e) => {
    if ((location.hash || '#/') !== '#' + href) return;   // 不是同一頁 → 照常導覽
    e.preventDefault();
    if (window.scrollY <= 4) return;     // 已經在最上面就什麼都不做，不要莫名跳一下
    smoothScrollTo(0);
  });
  return el;
}

// 上一次畫的分頁列：哪一層、哪一趟、亮著哪一格（v1.96.0）。
//   一樣就不重畫——同一格裡進子頁面（景點頁、任務、海報……）不必整列重建，剛開始跳的那一隻也不會被換掉；
//   不一樣、而且不是第一次畫（開 App、重新整理不跳）、新的那一格有亮、沒開減少動態效果 → 新亮的那一隻跳一下。
let tabSig = null;
function tabsFor(sig, on) {
  if (sig === tabSig) return false;
  tabHop = tabSig !== null && !!on && !reducedMotion();
  tabSig = sig;
  return true;
}

function renderTabs() {
  if (!tabbar) return;
  // 設定精靈（js/wizard.js，網址帶 setup=1）：流程中把底部導覽列藏起來，不會一路亮不同分頁
  document.body.classList.toggle('in-wizard', /[?&]setup=1(&|$)/.test(location.hash));
  const p = currentPath();
  const tid = tripIdOfPath(p);

  if (tid && store.get(tid)) {
    const base = `/trip/${tid}`;
    // 2026-11-13「行程」分頁（Yolin 11-11 提、11-13 守夜做）：航班、住宿、待買、調整每天的行程、每天的行程與地圖都在這一格。
    // 任務頁只留一行進度、日期列與各站的任務（v1.84.0；帶我去下一站在主頁，拍照解任務拿掉）。
    // v1.84.0 主頁（Yolin 2026-11-13 方案二）：第一格。天氣頁、找附近從主頁進，算主頁。
    const isHome = /^\/trip\/[^/]+\/(home|weather|nearby)$/.test(p);
    const isTasks = p === base || p.startsWith('/quest/');
    // 回顧（memories 與它底下的相簿、成就、最終回顧、海報）v1.84.0 搬進「行程」分頁：底部少了「回顧」一格
    // 行程海報（itinposter，v1.88.0）從「行程」那一格進來，也算行程分頁
    const isItin = /^\/trip\/[^/]+\/(itinerary|plan|findspot|spot\/[^/]+|flights|stays|buy|memories|album|badges|recap|poster|itinposter)$/.test(p);
    const isPhotos = p === `${base}/people`;
    const isSplit = p === `${base}/expenses`;
    const on = isHome ? '主頁' : isTasks ? '任務' : isItin ? '行程' : isPhotos ? '照片' : isSplit ? '分帳' : '';
    if (!tabsFor(`trip|${tid}|${on}`, on)) return;
    mount(tabbar,
      tabItem('🏠', '主頁', `${base}/home`, isHome),
      tabItem('📋', '任務', base, isTasks),
      tabItem('🗓️', '行程', `${base}/itinerary`, isItin),
      tabItem('📸', '照片', `${base}/people`, isPhotos),
      tabItem('💰', '分帳', `${base}/expenses`, isSplit),
    );
  } else {
    const home = p === '/' || p === '/new' || p === '/join';
    if (!tabsFor(`top|${home ? 'home' : p === '/settings' ? 'settings' : ''}`, '')) return;
    mount(tabbar,
      tabItem('suitcase', '我的旅程', '/', home),
      tabItem('gear', '設定', '/settings', p === '/settings'),
    );
  }
  tabHop = false;
}
window.addEventListener('hashchange', renderTabs);

// ---- 路由表 ----
// 每個畫面最後一個參數是 { drawPage, setTop }：路由器給的、綁著這一次換頁的畫筆與頂列（見 router.js）
route('/', async ({ fresh, drawPage, setTop }) => (await import('./views/home.js')).default({ fresh, drawPage, setTop }));
route('/new', async ({ drawPage, setTop }) => (await import('./views/create.js')).default({ drawPage, setTop }));
route('/join', async ({ query, drawPage, setTop }) => (await import('./views/join.js')).default(query, { drawPage, setTop }));
// fresh 只有「真的導覽到這一頁」時才是 true —— 頁面內部自己重繪（補完景點圖、AI 文案
// 回來，走 refreshPage）不算，不然畫面會在使用者看到一半時又自己捲一次。
route('/trip/:id', async ({ params, fresh, drawPage, setTop }) => (await import('./views/trip.js')).default(params.id, { fresh, drawPage, setTop }));
route('/trip/:id/home', async ({ params, fresh, drawPage, setTop }) => (await import('./views/trip.js')).tripHome(params.id, { fresh, drawPage, setTop }));
route('/trip/:id/itinerary', async ({ params, drawPage, setTop }) => (await import('./views/trip.js')).itinerary(params.id, { drawPage, setTop }));
route('/trip/:id/settings', async ({ params, drawPage, setTop }) => (await import('./views/trip.js')).settings(params.id, { drawPage, setTop }));
route('/trip/:id/people', async ({ params, drawPage, setTop }) => (await import('./views/people.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/album', async ({ params, drawPage, setTop }) => (await import('./views/album.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/poster', async ({ params, drawPage, setTop }) => (await import('./views/poster.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/itinposter', async ({ params, drawPage, setTop }) => (await import('./views/itinposter.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/plan', async ({ params, query, fresh, drawPage, setTop }) => (await import('./views/plan.js')).default(params.id, { drawPage, setTop, query, fresh }));
route('/trip/:id/findspot', async ({ params, query, drawPage, setTop }) => (await import('./views/findspot.js')).default(params.id, query, { drawPage, setTop }));
route('/trip/:id/sos', async ({ params, drawPage, setTop }) => (await import('./views/sos.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/flights', async ({ params, query, drawPage, setTop }) => (await import('./views/flights.js')).default(params.id, { drawPage, setTop, query }));
route('/trip/:id/stays', async ({ params, query, drawPage, setTop }) => (await import('./views/stays.js')).default(params.id, { drawPage, setTop, query }));
route('/trip/:id/buy', async ({ params, drawPage, setTop }) => (await import('./views/buy.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/nearby', async ({ params, drawPage, setTop }) => (await import('./views/nearby.js')).default(params.id, { drawPage, setTop }));
route('/sos', async ({ drawPage, setTop }) => (await import('./views/sos.js')).default(null, { drawPage, setTop }));
route('/trip/:id/weather', async ({ params, drawPage, setTop }) => (await import('./views/weather.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/expenses', async ({ params, drawPage, setTop }) => (await import('./views/expenses.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/badges', async ({ params, drawPage, setTop }) => (await import('./views/badges.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/recap', async ({ params, drawPage, setTop }) => (await import('./views/recap.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/memories', async ({ params, drawPage, setTop }) => (await import('./views/memories.js')).default(params.id, { drawPage, setTop }));
route('/trip/:id/spot/:spotId', async ({ params, drawPage, setTop }) => (await import('./views/spot.js')).default(params.id, params.spotId, { drawPage, setTop }));
route('/quest/:id', async ({ params, drawPage, setTop }) => (await import('./views/quest.js')).default(params.id, { drawPage, setTop }));
route('/settings', async ({ drawPage, setTop }) => (await import('./views/settings.js')).default({ drawPage, setTop }));
setNotFound(() => {
  // 版本混搭的保險絲：/trip/<id>/ 底下對不上的路，退回該行程頁而不是首頁——
  // 新版畫面配舊版路由表的空窗期（SW 換版當下），點到新入口至少留在原地附近。
  const m = location.hash.match(/^#\/trip\/([A-Za-z0-9-]{8,})/);
  // v1.73.6：**不要無聲無息**。使用者看到的是「按了就被踢走」，
  // 而這條保險絲的觸發條件其實很明確（載入中的程式是舊版），
  // 那正好是一句他做得到的指示。沒有這句話，他只會覺得 App 壞了。
  toast('畫面還沒更新，先回上一層；重開 App 就好', 5000);
  navigate(m ? `/trip/${m[1]}` : '/', { replace: true });
});

// 旅程中從主畫面圖示打開：直接進今天那趟的主頁（2026-12-24；以前永遠先到「我的旅程」，每天每次都多按一下）。
//   · 剛好一趟進行中才跳；兩趟重疊就留在清單讓人選。左上返回照舊回「我的旅程」。
//   · 網址已經指到某一頁（重新整理、邀請連結）不動；同一次開 App 只跳一次——換新版會自己重新載入，那時人可能已經回到清單了。
const OPENED_KEY = 'tripquest.opened';
function openToday() {
  if (!isStandalone() || !/^#?\/?$/.test(location.hash)) return;
  try { if (sessionStorage.getItem(OPENED_KEY)) return; sessionStorage.setItem(OPENED_KEY, '1'); } catch { return; }
  const on = store.trips().filter((t) => tripPhase(t.startDate, t.endDate).phase === 'during');
  if (on.length === 1) history.replaceState(null, '', `#/trip/${on[0].id}/home`);
}

// ---- 啟動 ----
(async function boot() {
  applyPrefs();
  // 換頁時 view 函式 250ms 還沒畫出東西就補轉圈圈，由 router.js 自己處理
  bootLoading();
  await store.init();
  await initIdentity();       // 讓裝置身分與 localStorage / IndexedDB 一致
  openToday();
  startRouter();
  renderTabs();

  // 離線同步佇列：網路一好就自動補傳 / 補收
  import('./outbox.js').then((o) => o.startAutoDrain()).catch(() => {});

  // v1.146.0：首頁畫好、閒下來時先把旅程那幾頁的程式載進來，打開 App 後第一次點旅程卡就不用等
  // （模擬手機約 0.4 → 0.25～0.3 秒）。只在檔案已經存在手機裡時做（SW 接手之後，SHELL 只讀快取、不上網）；載不到就算了，點進去照舊會載。
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 800));   // iPhone 沒有 requestIdleCallback
    // v1.148.0：順便把存滿 30 天的路線形狀刪掉（Google 條款；不等使用者再打開那趟的地圖）
    idle(() => { import('./views/trip.js').catch(() => {}); import('./legshape.js').then((m) => m.purgeShapes()).catch(() => {}); }, { timeout: 3000 });
  }

  if ('serviceWorker' in navigator) {
    // 注意：這裡在 boot() 的兩個 await 之後才執行，load 事件很可能早就發生過了。
    // 只掛 listener 的話會永遠不觸發 —— 那就整個沒註冊：不能離線、也收不到更新。
    const register = () => navigator.serviceWorker.register('./sw.js').then(setupUpdates).catch(() => {});
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }
})();

// ---------- 更新流程 ----------
// 原本只跳一句「已更新，下次開啟生效」，使用者得自己滑掉 App 重開；
// 現在改成：安全的時候直接無感換好，否則底下出現一條「有新版本」，按一下就好。
const bootAt = Date.now();
const AUTO_KEY = 'tripquest.autoUpdated';
let interacted = false;
for (const ev of ['pointerdown', 'keydown']) {
  window.addEventListener(ev, () => { interacted = true; }, { once: true, passive: true });
}

// 正在做事就不要自作主張重載 —— 重載會把打到一半的字、拍到一半的照片弄丟
function appBusy() {
  if (document.getElementById('modalRoot')?.childElementCount) return true;    // 對話框開著
  if (document.querySelector('.upload-prog, .celebrate, .record-overlay, .tagger, .stop-sheet')) return true;
  return false;
}

// 只有「剛打開、還沒動任何東西」才自動換：這時候重載使用者根本感覺不到
function canAutoUpdate() {
  try { if (sessionStorage.getItem(AUTO_KEY)) return false; } catch { return false; }
  return !interacted && !appBusy() && Date.now() - bootAt < 12000;
}

function setupUpdates(reg) {
  let applying = false;      // 使用者（或自動）已經要求換版
  let reloading = false;
  let firstControl = !navigator.serviceWorker.controller;   // 這一頁一開始沒有 SW 在控制

  const reload = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // 第一次安裝接手：沒有舊程式的問題，不用重載
    if (firstControl) { firstControl = false; return; }
    // 到這裡代表控制權換成新版 SW 了。可能是我們自己按的，**也可能是別的分頁按的**
    // ——後者最容易出事：這一頁會變成「舊的 JS ＋ 新的 SW」，而 controllerchange
    // 只會來這一次，不重載就永遠停在舊版，而且之後按「點一下更新」也不會有反應
    // （已經沒有 waiting 的 SW 可以叫了）。
    if (applying || canAutoUpdate()) { reload(); return; }
    showUpdateBar(() => applyNow(null));
    // v1.116.1：使用者沒按更新、直接換頁的話，路由器會動態載入畫面檔——那時拿到的是新版快取裡的檔，
    // 跟這一頁還在跑的舊 app.js 混在一起（實機：舊 app.js 不認得新 trip.js 傳的圖示名字，頁首露出「gear 設定」）。
    // 所以換頁的那一刻直接重載成新版；留在這一頁不動就不打斷（正在填的表單不會不見）。
    window.addEventListener('hashchange', () => reload(), { once: true });
  });

  // 按下更新之後一定要有結果：先好好講，講不聽就硬來
  function applyNow(worker) {
    applying = true;
    const w = worker && worker.state === 'installed' ? worker : reg.waiting;
    if (!w) { reload(); return; }         // 沒有等待中的版本 → 直接重載就會拿到新的
    try { w.postMessage('SKIP_WAITING'); } catch { /* noop */ }

    // 2.5 秒還沒換好 → 再推一次
    setTimeout(async () => {
      if (reloading) return;
      try {
        const r = await navigator.serviceWorker.getRegistration();
        if (r && r.waiting) r.waiting.postMessage('SKIP_WAITING');
      } catch { /* noop */ }

      // 再 1.5 秒還是不行 → 最後手段：解除註冊後重載，一定拿得到新版。
      // 只在有網路時才解除註冊 —— 沒網路又沒 SW 的話，App 會整個打不開。
      setTimeout(async () => {
        if (reloading) return;
        if (navigator.onLine) {
          try {
            const r = await navigator.serviceWorker.getRegistration();
            if (r) await r.unregister();
          } catch { /* noop */ }
        }
        reload();
      }, 1500);
    }, 2500);
  }

  const ready = (worker) => {
    if (canAutoUpdate()) {
      try { sessionStorage.setItem(AUTO_KEY, '1'); } catch { /* noop */ }
      applying = true;
      applyNow(worker);
      return;
    }
    showUpdateBar(() => applyNow(worker));
  };

  if (reg.waiting) ready(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const nw = reg.installing;
    if (!nw) return;
    nw.addEventListener('statechange', () => {
      if (nw.state === 'installed' && navigator.serviceWorker.controller) ready(nw);
    });
  });

  // PWA 常常一直開著，回到前景時再問一次有沒有新版
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {});
  });
}

function showUpdateBar(onApply) {
  if (document.getElementById('updateBar')) return;
  const text = h('span', { class: 'update-text' }, '有新版本');
  const go = h('button', { class: 'update-go' }, '點一下更新');
  const later = h('button', { class: 'update-later', 'aria-label': '稍後再說', onclick: () => bar.remove() }, '✕');
  const bar = h('div', { id: 'updateBar', class: 'update-bar' }, text, go, later);

  go.addEventListener('click', () => {
    // 按下去要馬上看得出「有在做事」。不要把整條收掉 —— 收掉會像沒反應，
    // 使用者就會開始亂按或乾脆去滑掉 App。
    if (bar.dataset.busy) return;
    bar.dataset.busy = '1';
    text.textContent = '更新中…';
    go.textContent = '請稍候';
    go.disabled = true;
    later.remove();
    onApply();
  });
  document.body.append(bar);
}
