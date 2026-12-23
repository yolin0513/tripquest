import * as store from '../store.js';
import { h, busyIco, toast, mount, confirmDialog, promptDialog, formDialog, modal, fmtDate, avatar, smoothScrollTo, KIND_META, qty, mountPeek, mountPose, unmountPeek, hintMore } from '../ui.js';
import { uiIcon, iconText } from '../uiicons.js';
import { navigate, back, navRestoredScroll, refreshPage, refreshPageHeld } from '../router.js';
import { getPrefs } from '../prefs.js';
import { uuid, hashHue, deviceId } from '../ids.js';
import { shooterOf, earnedBadges } from '../badges.js';
import { shareURL, exportBundle, downloadBlob, nativeShare } from '../share.js';
import * as pos from '../pos.js';
import { askShare } from './posconsent.js';
import { generateForTrip, themedQuestsForSpot, photoQuestId, loadPlaceLookup, placeLookupSync } from '../quests/generate.js';
import { blobURL } from '../photos.js';
import { enrichTrip, refImageFor, creditLine } from '../enrich.js';
import { addPhotoButtons } from '../addphoto.js';
import { activeMemberId, ensureMember } from '../claim.js';
import { myName } from '../identity.js';
import { pickDateRange, rangeLabel } from '../daterange.js';
import { loadThemes, themeForSpot, themeMeta, themePlaceholder, trustedTheme, stayForSpot } from '../theme.js';
import { placeIconForSpot, placeIconImg, placeEmojiForSpot, spotMark } from '../placeicon.js';
import { loadEmergency } from '../emergency.js';
import { aiWriting, autoQuestNote, autoQuestTargets } from '../aicontent.js';
import { aiConfigCard, mapsConfigCard, keyNotice, AI_WHY } from './ai-config.js';
import { mapsDirUrl, mapsSearchUrl, googlePlaceIdOf } from '../maps.js';
import { runAutoLegs, pairsToQuery, legOnDemand, altLegs, minutesFor, round5, storedLegMin } from '../autolegs.js';
import { spotTimes, stayText, etaChain, fmtHHMM, dayStartOf } from '../spottime.js';
import { tripPhase, countdownText, defaultDay, weekdayLabel, dayRoute, timelineStates, takeDayJump } from '../tripday.js';
import { paperPlane, mascotBadge, reducedMotion } from '../glyphs.js';
import { sayRow, departLine, endLine, weatherLine, WHO_PX } from '../says.js';
import { dayRealMap } from '../realmap.js';
import { tripOverviewMap } from '../overmap.js';
import { isGoogleTrip, googleDayMap, googleOverviewMap } from '../gtrip.js';
import { legShapes } from '../legshape.js';
import { LEG_MODES, LEG_LABEL, LEG_ART, LEG_NO_DURATION, legModeOf } from '../legs.js';
import { buyCounts } from '../buylist.js';
import { staysOf, stayMapUrl, prevNightOf } from '../stays.js';
import { flightsOf, nextFlight, flightCountdown } from '../flights.js';

// v1.74：沒有任務的地點**不算未完成** —— 留白之後這種地點是常態（對不上策展資料庫的
// 餐廳、民宿、店家），把 total === 0 當成未完成的話，「現在這一站／帶我去下一站」
// 會永遠卡在第一個沒有任務的地點上。
function nextIncompleteSpot(tripId) {
  for (const s of store.spotsOf(tripId)) {
    const p = store.spotProgress(s.id);
    if (p.total > 0 && p.done < p.total) return s;
  }
  return null;
}

// 「現在這一站」：使用者手動指定的優先，沒指定就照順序找第一個還沒完成的。
// 會這樣做是因為：人到了景點常常不會當下就上傳照片，那個景點就一直算「沒完成」，
// 機械式地找第一個未完成的話，「帶我去下一站」會永遠卡在同一個地方。
function currentSpot(tripId) {
  const manual = store.getHereSpot(tripId);      // 完成後會自動失效，不會困住
  if (manual) return store.get(manual);
  return nextIncompleteSpot(tripId);
}

// 「帶我去」要帶去哪（v1.135.0；Yolin 2026-12-17：「請自動加入當天的飯店」）：回 { spot } 或 { stay } 或 null。
//   1. 在「換一站」挑了飯店（v1.136.0 起每一天住的都能挑）→ 飯店（只記在這支手機、只管今天；不寫進會同步的 here 記錄——那一筆存的是景點編號）
//   2. 手動指定了現在這一站 → 那一站
//   3. 今天的站都拍完了（或今天沒有要拍的站）、今晚有住宿 → 飯店，不跳去別天
//   4. 其餘照舊：照順序第一個還沒完成的站
// 整趟全部拍完時回 null（主頁換成「任務全部完成了」那張，飯店照舊在下面「今晚住」那一列）。
const hereStayKey = (tripId) => 'tripquest.hereStay.' + tripId;
function pickedStay(tripId) {
  try {
    const v = JSON.parse(localStorage.getItem(hereStayKey(tripId)) || 'null');
    return v && v.day === todayIso() ? staysOf(tripId).find((s) => s.id === v.id) || null : null;
  } catch { return null; }
}
function nextStop(tripId, t) {
  const spots = store.spotsOf(tripId);
  const undone = spots.filter((s) => { const p = store.spotProgress(s.id); return p.total > 0 && p.done < p.total; });
  const picked = tripEnded(t) ? null : pickedStay(tripId);
  if (picked) return { stay: picked };
  const spot = currentSpot(tripId);
  if (store.getHereSpot(tripId)) return spot ? { spot } : null;
  const today = dayForToday(t);
  const tonight = today > 0 ? tonightStays(tripId)[0] : null;
  const allDone = !undone.length && spots.some((s) => store.spotProgress(s.id).total > 0);
  if (tonight && !allDone && !undone.some((s) => (s.day || 1) === today)) return { stay: tonight };
  return spot ? { spot } : null;
}

// 畫面要展開哪一個景點。跟 currentSpot 的差別：**以「今天」為錨**。
// 「帶我去下一站」指向下一個未完成的（不管哪一天）是對的；但展開不一樣 ——
// 人在第 2 天，卻因為第 1 天有一張沒補拍就把畫面拉回第 1 天，那是幫倒忙。
function focusSpot(tripId, todayDay) {
  const manual = store.getHereSpot(tripId);
  if (manual) return store.get(manual);
  const spots = store.spotsOf(tripId);
  const undone = spots.filter((s) => {
    const p = store.spotProgress(s.id);
    return p.total > 0 && p.done < p.total;         // 0 任務的地點不算未完成（見 nextIncompleteSpot）
  });
  if (!undone.length) return null;
  if (todayDay === -1) return null;               // 旅程結束了：全部收合，把回顧推到最上面
  if (todayDay > 0) {
    const today = undone.find((s) => (s.day || 1) === todayDay);
    if (today) return today;                      // 今天還有沒拍完的 → 就是它
    if (spots.some((s) => (s.day || 1) === todayDay)) return null;  // 今天全拍完了 → 不強迫展開別天
  }
  return undone[0];
}

const COUNTRY_NAMES = {};
function countryName(code) { return code ? (COUNTRY_NAMES[code] || code) : ''; }
async function pickCountry(tripId) {
  const D = await loadEmergency();
  Object.entries(D.countries || {}).forEach(([k, v]) => { COUNTRY_NAMES[k] = v.name; });
  const entries = Object.entries(D.countries || {});
  const actions = entries.map(([code, v]) => ({ label: `${v.name}（報警 ${v.police || v.all}）`, value: code }));
  actions.push({ label: '取消', value: null });
  const pick = await modal({ title: '目的地國家', body: h('p', { class: 'sm muted' }, '用來顯示正確的當地緊急電話。'), actions });
  if (pick) { await store.patch(tripId, { country: pick }); toast('已設定'); refreshPage(); }
}

// 這次打開 App 以來看過任務頁的旅程（只在記憶體裡；關掉 App 再開就清空）。用來分「回來」與「新打開」，見 trip() 的 selKey。
const taskSeen = new Set();

// v1.95.0 任務頁進度條的前端放山雀的圓形頭像（吉祥物融入介面第一版，規劃 docs/DESIGN_吉祥物融入介面.md 3.2 節 T1）。
// 什麼時候滑：只有自己完成任務、慶祝畫面按「繼續下一個」之後那一次重畫（addPhotoButtons 的 onDone）。
//   起點＝畫出那顆拍照按鈕時的進度（使用者按下時畫面上看到的那個）：慶祝畫面開著時旅伴同步進來，任務頁會先在底下重畫一次，
//   所以不能拿「上一次畫的比例」當起點，也不能讓任何一次重畫都去讀——只有 onDone 那一次設 tpSlide、畫的時候讀掉。
//   旅伴同步、切分頁回來、第一次進來：沒有 tpSlide，頭像直接停在現在的進度、不滑。
//   全部完成時慶祝畫面的兩顆按鈕都換頁（不呼叫 onDone），所以「到終點」那一下不會有滑動——規劃原本寫的「蹦一下」拿掉。
// 只動 transform（.tp-run 的 translateX，百分比對著它自己的寬＝軌道可走的長度）；減少動態效果時不滑。
// 頭像不影響那一行的高度：絕對定位、不佔版面（任務頁不准變高，Yolin 2026-11-13）。
let tpSlide = null;
function slideOnDone(tripId) {
  const from = store.tripProgress(tripId).ratio;
  return () => { tpSlide = { tripId, from }; refreshPage(); };
}
const pct = (r) => `${(Math.max(0, Math.min(1, r)) * 100).toFixed(2)}%`;
function progBar(tripId, ratio) {
  const s = tpSlide && tpSlide.tripId === tripId ? tpSlide : null;
  tpSlide = null;
  const run = h('span', { class: 'tp-run', 'aria-hidden': 'true' }, mascotBadge('tit', 26));
  run.style.setProperty('--tp-to', pct(ratio));
  if (s && pct(s.from) !== pct(ratio) && !reducedMotion()) {
    run.style.setProperty('--tp-from', pct(s.from));
    run.classList.add('tp-slide');
  }
  return h('div', { class: 'tp-bar' },
    h('div', { class: 'progress-track' }, h('i', { style: `width:${Math.round(ratio * 100)}%` })),
    run);
}

export default async function trip(tripId, { fresh = false, drawPage, setTop } = {}) {
  const t = store.get(tripId);
  if (!t) { navigate('/', { replace: true }); return; }
  await loadThemes().catch(() => {});
  await loadPlaceLookup().catch(() => {});   // 標題列的類別字要從景點庫重算；載不到就不印（placeLookupSync 回 null）

  setTop({
    title: t.title,
    action: { icon: uiIcon('gear', 22), label: '旅程設定', short: '設定', onClick: () => navigate(`/trip/${tripId}/settings`) },
  });

  const prog = store.tripProgress(tripId);
  const spots = store.spotsOf(tripId);
  const allDone = prog.total > 0 && prog.done === prog.total;

  const byDay = new Map();
  for (const s of spots) {
    const d = s.day || 1;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(s);
  }

  // v1.84.0 主頁上線：任務頁只做任務——一行進度、日期列、各站的任務。
  // 原本在上面的出發倒數、進度卡、新旅伴橫幅、旅伴列、「旅伴還看不到你」、位置分享、回顧大按鈕、今天主角卡、找附近、天氣條
  // 搬到主頁（tripHome）或行程分頁；「拍照解任務」不搬（Yolin：主頁不放任務的跳轉；拍照就在每一列）。對照表在 STATUS。
  // 歡迎卡與同步列留在這裡：加入後落在這一頁（join.js），歡迎卡教的就是這一頁；拍完上傳的進度也在拍照的這一頁看。
  const container = h('div', { class: 'page' },
    welcomeCard(tripId),
    syncBanner(tripId, t),
    prog.total > 0 ? h('div', { class: 'task-prog', role: 'status' },
      h('span', { class: 'tp-title' }, allDone ? '全部完成了！🎉' : `已完成 ${prog.done} / ${prog.total}`),
      progBar(tripId, prog.ratio)) : null,
  );

  if (spots.length === 0) {
    // 簡易的「景點名稱」對話框不好用（實機回報）—— 統一帶去「調整每天的行程」，
    // 那裡有完整的加景點、搜尋加入、時間停留設定
    const go = h('button', { class: 'btn btn-primary', onclick: () => navigate(`/trip/${tripId}/plan`) }, '＋ 去安排景點');
    // 新姿勢（規劃 T3）：阿灰從這顆按鈕上緣探頭、指向它（跟主頁同一張），導覽進來時跳上來。這一格沒有進度那一行、
    // 也沒有任務列，不受「任務頁不准變高」的限制（那條管的是有任務時資訊被擠下去）。圖載不到：按鈕照舊。
    const pk = await import('../peeks.js').catch(() => null);
    if (pk) { const el = pk.pose('point', 'c'); mountPose(go, el); if (fresh) pk.cheer(el); }   // 空白區塊置中排、按鈕窄：圖也置中
    container.append(h('div', { class: 'empty' }, h('p', {}, '這個旅程還沒有景點'), go));
  } else {
    const dayNums = [...byDay.keys()].sort((a, b) => a - b);
    const todayDay = dayForToday(t);

    // 全部展開 / 全部收合 小工具（景點多於一個時顯示）
    // v1.74.11 起一次只顯示一天（上面的日期列切換），所以這兩顆只管景點；
    // 天不再有「收合」——收起來就是空白，長輩會以為行程不見了。
    if (spots.length > 1) {
      const setAll = (open) => {
        for (const el of container.querySelectorAll('.qcollapse')) {
          el.classList.toggle('open', open);
          const chv = el.querySelector('.qc-chev');
          if (chv) chv.textContent = open ? '▾' : '▸';
          el.querySelector('.qc-toggle')?.setAttribute('aria-expanded', String(open));
          // 跟個別點擊寫的是同一個 key，之後他自己再點哪一個就以那次為準
          try { localStorage.setItem('tripquest.spotOpen.' + el.dataset.spot, open ? '1' : '0'); } catch { /* noop */ }
        }
      };
      container.append(h('div', { class: 'day-tools' },
        h('button', { class: 'day-tool-btn', onclick: () => setAll(true) }, '全部展開'),
        h('button', { class: 'day-tool-btn', onclick: () => setAll(false) }, '全部收合'),
      ));
    }

    const hereId = store.getHereSpot(tripId);
    // 「現在這一站」＝手動指定的，沒指定就是第一個未完成的。
    // 展開規則一律以它為準（天與景點兩層都是），畫面才會只聚焦在一個地方。
    const focus = focusSpot(tripId, todayDay);
    const focusId = focus ? focus.id : null;
    const focusDay = focus ? (focus.day || 1) : null;

    // 「現在這一站」換了（他自己改的，或前一站拍完自動往下走）→ 把記住的折疊狀態清掉，
    // 新的預設才生效。不清的話，之前按過一次「全部展開」就等於永遠全部展開 ——
    // 使用者實機看到的「第二天的全部任務都是展開的」就是這樣來的。
    const selKey = 'tripquest.daySel.' + tripId;
    const seen = taskSeen.has(tripId);
    taskSeen.add(tripId);
    try {
      const fk = 'tripquest.focus.' + tripId;
      if (localStorage.getItem(fk) !== String(focusId)) {
        for (const s of spots) localStorage.removeItem('tripquest.spotOpen.' + s.id);
        localStorage.removeItem(selKey);
        localStorage.setItem(fk, String(focusId));
      }
      // 新打開這趟行程＝「帶我到今天」：一律回到預設的那一天，不沿用上次看到哪一天。
      // 返回、底部分頁切回來才沿用——他剛剛在看第 3 天，回來還是第 3 天。
      // 不能只看 fresh：router 每一次導覽（包括返回）都給 fresh。
      // 分「回來」原本看 navRestoredScroll()，但 router 只在捲動事件時記位置：整頁沒捲過，回來也算第一次進來。
      // v1.86.0 任務頁拿掉天的標題卡之後常常不用捲，collapsetest 撞到（選第 2 天 → 切到照片再切回來 → 變回第 1 天）。
      // 改看 taskSeen（這次打開 App 以來看過這一趟的任務頁沒有）；不改 router——它一改，測試範圍會放大成全套。
      if (fresh && !seen) localStorage.removeItem(selKey);
    } catch { /* noop */ }

    // 選中哪一天：手動選的（還在這趟的天數裡）> 現在這一站那天 > 今天 > 第一天
    let sel = defaultDay({ dayNums, todayDay, focusDay });
    try {
      const stored = Number(localStorage.getItem(selKey));
      // 「總覽」（第 0 格）2026-11-13 跟地圖一起搬到「行程」分頁，任務頁不再接受 0
      if (dayNums.includes(stored)) sel = stored;
      // 剛在景點設定頁改過某一站 → 停在那一站那一天（spot.js 存的，只用一次）
      const jump = takeDayJump(localStorage, tripId, dayNums);
      if (jump != null) {
        sel = jump;
        localStorage.setItem(selKey, String(sel));
      }
    } catch { /* noop */ }

    const daySecs = new Map();
    const strip = dayStrip(dayNums, byDay, t, { todayDay, sel, onPick: (d) => pick(d), overview: false });
    function pick(d, { scroll = true } = {}) {
      for (const [n, sec] of daySecs) sec.classList.toggle('open', n === d);
      strip.select(d);
      try { localStorage.setItem(selKey, String(d)); } catch { /* noop */ }
      // 換天之後把那一天的開頭帶到日期列下面；本來就看得到就不動
      // v1.86.0 起任務頁沒有天的標題卡了，「開頭」是第一站（dayStart：有時間就是那一行時間，沒有就是第一站的標題列）
      const head = scroll && daySecs.get(d) ? dayStart(daySecs.get(d)) : null;
      if (head) {
        const stripH = strip.el.getBoundingClientRect().bottom;
        const r = head.getBoundingClientRect();
        if (r.top < stripH || r.top > window.innerHeight * 0.6) smoothScrollTo(Math.max(0, window.scrollY + r.top - stripH - 8));
      }
    }
    // 「📷 拍照解任務」跳到那一站（jumpToSpot）v1.84.0 拿掉：它在今天主角卡上，主角卡搬到主頁、主頁不放任務的跳轉（Yolin）。
    // 只有一天就不需要日期列（只有一格，沒東西可以切）
    // 日期列放在「全部展開／收合」上面：它是這一區的目錄
    if (dayNums.length > 1) container.insertBefore(strip.el, container.querySelector('.day-tools'));
    // 「總覽」地圖 2026-11-13 搬到「行程」分頁（overviewSection()），跟每天的地圖放一起
    for (const day of dayNums) {
      const sec = dayCollapse(day, byDay.get(day), tripId, t, { todayDay, focusId, hereId, open: day === sel });
      daySecs.set(day, sec);
      container.append(sec);
    }
    // 新增景點在「調整每天的行程」裡；這裡不再重複放
  }

  // 每天的天氣摘要原本填在「天」的標題卡上；v1.86.0 標題卡拿掉了（天氣在主頁的天氣條與天氣頁），任務頁不再抓天氣。
  drawPage(container);
  // 這時還沒掛上畫面，所以從 container 找。下面 warmTripContent 沒寫東西時會再填一次，兩道互為備援：
  // 這一道讓字一進來就在，單獨移除不會讓任何測試紅
  paintAutoNotes(tripId, container).catch(() => {});

  // 進來時把「今天」帶到眼前。原本要等天氣摘要填完（最多 700ms）再捲；任務頁不抓天氣之後，畫完就捲
  // （跟以前沒有座標的旅程同一個時機）。
  if (fresh) {
    Promise.resolve()
      .then(() => scrollToToday(container, dayForToday(t), store.getHereSpot(tripId)))
      .catch(() => {});
  }

  watchHere(tripId);
  // 剛打開行程頁就是最想看到最新狀態的時候 —— 立刻拉一次，不等下一輪排程
  import('../outbox.js').then((o) => o.refreshNow()).catch(() => {});



  // 背景補示意圖。抓好一張就把那一張換上去，不整頁重畫 —— 大行程要抓一分鐘，
  // 整頁重畫會讓使用者看到一半的畫面突然跳掉。
  // 一律呼叫：enrichTrip 自己會判斷有沒有事要做，而且它還要修「同步過來但本機沒圖」的情況
  // （那個從記錄看不出來，得去 IndexedDB 查有沒有 blob）。
  if (t.allowWiki !== false) startEnrich(tripId);

  // 有開 AI → 背景自動產生 / 更新行程表與任務文案（有快取就秒回、沒開就不會進來）
  if (t.aiEnabled && spots.length) {
    import('../aicontent.js').then(async ({ warmTripContent }) => {
      const changed = await warmTripContent(tripId);
      if (!changed && onTripPage(tripId)) paintAutoNotes(tripId).catch(() => {});
      // v1.73.6：這裡跟 watchHere 是同一個病，而且黑名單更短（只有四個）。
      // warmTripContent 要等 AI 回應、幾秒鐘才回來，這期間使用者早就換頁了 ——
      // 回來就把人家的畫面畫掉。改用同一個白名單判斷：網址正好是行程頁本身才重畫。
      // 2026-11-11：選項開著時一樣先不重畫，記下來等收起來再補（見 watchHere 上面）
      if (changed && onTripPage(tripId)) { if (legPickOpen()) hereDirty = true; else refreshInPlace(); }
    }).catch(() => {});
  }
}

function tripEnded(t) {
  if (!t.endDate) return false;
  return new Date(t.endDate + 'T23:59:59') < new Date();
}

// ---------- 進入旅程頁時自動捲到「今天」 ----------
// 刻意保守，長輩最怕畫面自己亂跳：
//   1. 只有旅程「進行中」才動（還沒出發、已結束都不動）
//   2. 回到看過的畫面不動（返回、底部分頁切回來）—— router 已經還原他原本捲到哪裡
//   3. 今天那一列本來就看得到就不動
//   4. 只捲到那一天的開頭，不捲進任務深處，他才知道自己在哪一天（第幾天看上面的日期列，選中的就是那一天）
//   5. 設定可以整個關掉
// 捲動目標是「那一天的開頭」（v1.86.0 之前是天的標題卡；標題卡拿掉之後是第一站，見 dayStart）。
// 有指定「現在這一站」就用它所屬的那一天（那天會展開、而且只有那一站是展開的，
// 所以捲到那一天的開頭就看得到它）；沒指定就用今天。
// 例外：如果捲到那一天的開頭之後，那一站仍然落在畫面外（那天景點很多時會這樣），
// 就改捲到那一站，因為「看到我要去的那一站」才是真正的目的。
// 那一天的開頭（v1.86.0）：第一站有填時間 → 那一行時間（它在第一站卡片上方）；沒填 → 第一站的標題列；連站都沒有 → 整個區塊。
// 不用整個第一站（.tl-item）：展開的那一站很高，「本來就看得到就不動」看的是下緣，會變成永遠不成立、每次都捲。
function dayStart(daySec) {
  const li = daySec.querySelector('.tl-item');
  if (!li) return daySec;
  const tm = li.querySelector('.tl-time');
  return (tm && tm.textContent) ? tm : (li.querySelector('.qc-head') || li);
}
function scrollToToday(container, todayDay, hereId) {
  if (!hereId && !(todayDay > 0)) return;
  if (navRestoredScroll()) return;
  if (getPrefs().autoScroll === false) return;

  // v1.74.11：一次只顯示一天，捲的目標是**正在顯示的那一天**（日期列已經選中今天或現在這一站那天）。
  // 不能照日期去找：沒顯示的那幾天量出來位置是 0，會把畫面捲到不對的地方。
  const daySec = container.querySelector('.daycollapse.open');
  const spotSec = hereId && daySec ? daySec.querySelector(`.qcollapse[data-spot="${CSS.escape(hereId)}"]`) : null;
  const dayHead = daySec && dayStart(daySec);
  const spotHead = spotSec && (spotSec.querySelector('.qc-head') || spotSec);
  const head = dayHead || spotHead;
  if (!head) return;

  // 日期列黏在標題列下面，被它蓋住的那一段也算看不到
  const stripEl = container.querySelector('.daystrip');
  const topH = (document.getElementById('topbar')?.offsetHeight || 60) + (stripEl ? stripEl.offsetHeight : 0);
  const tabH = document.getElementById('tabbar')?.offsetHeight || 76;
  const bottom = window.innerHeight - tabH;
  const r = head.getBoundingClientRect();

  // 本來就看得到（連那一站也看得到）就別動
  const spotVisibleNow = !spotHead || (() => {
    const q = spotHead.getBoundingClientRect();
    return q.top >= topH && q.bottom <= bottom;
  })();
  if (r.top >= topH && r.bottom <= bottom && spotVisibleNow) return;

  let target = Math.max(0, window.scrollY + r.top - topH - 10);

  // 捲到天的標題列之後，那一站還是看不到 → 改捲到那一站
  if (spotHead && head !== spotHead) {
    const q = spotHead.getBoundingClientRect();
    const spotTopAfter = q.top - (target - window.scrollY);
    if (spotTopAfter > bottom - 60) target = Math.max(0, window.scrollY + q.top - topH - 10);
  }

  if (Math.abs(target - window.scrollY) < 24) return;
  smoothScrollTo(target);
}


// 「用地圖帶我去下一站」＋「換一站」
function nextStationButton(tripId, stop) {
  // 不看「旅程結束了沒」——回程日過了但照片還沒補完是很常見的，人也可能還在路上。
  // 只要還有下一站（自動推導或使用者指定，見 nextStop）就給按鈕。
  if (!stop) return null;
  const next = stop.spot;
  const manual = !!next && !!store.getHereSpot(tripId);
  const url = next ? mapsDirUrl(next) : stayMapUrl(stop.stay, 'dir');
  // 站名前面的符號／圖示從景點庫重算（v1.94.0；tripHome 先載好景點庫）
  const nameEl = h('span', { class: 'nextstn-name' }, next ? spotMark(next, placeLookupSync()) : '🛏️', ' ', next ? next.name : stop.stay.name);

  const nav = url ? h('a', {
    class: 'btn btn-primary btn-block btn-big nextstn-btn',
    href: url, target: '_blank', rel: 'noopener', style: 'text-decoration:none',
  },
    h('span', {}, manual ? '🧭 用地圖帶我去這一站' : '🧭 用地圖帶我去下一站'),
    nameEl,
  ) : h('div', { class: 'nextstn-plain' },
    h('span', {}, manual ? '📍 現在這一站' : '📍 下一站'),
    nameEl,
  );

  return h('div', { class: 'nextstn', style: 'margin-top:8px' },
    nav,
    h('button', { class: 'nextstn-switch', onclick: () => pickHereSpot(tripId) },
      manual ? '不是這一站？換一站' : '換一站'),
  );
}

// 2026-11-13「今天」主角卡（風格提案第 10 項）：下一站的時間（有填才寫，大數字；沒填不補猜的）＋帶路＋換一站。
// 帶路那顆與「換一站」照舊是 nextStationButton（文字與行為都沒變）；這張卡把它們包起來、加上時間。
// v1.84.0 從任務頁搬到主頁，「📷 拍照解任務・還有 N 個」拿掉（Yolin：主頁不放任務的跳轉，任務維持在自己的頁籤）。
function todayCard(tripId, t) {
  const stop = nextStop(tripId, t);
  const nav = nextStationButton(tripId, stop);
  if (!nav) return null;
  const next = stop.spot || null;           // null＝下一站是今晚住的飯店（沒有時間欄位，也沒有「接下來」）
  const label = next && store.getHereSpot(tripId) ? '現在這一站' : '下一站';
  const time = next ? spotTimes(next).startTime || '' : '';
  const later = upNextToday(tripId, t, next);
  return h('section', { class: 'today-card', 'aria-label': label },
    h('div', { class: 'today-head' },
      h('span', { class: 'today-label' }, label),
      time ? h('span', { class: 'today-time' }, time) : null),
    nav,
    // v1.84.0「今天接下來」（規劃 5.1，Yolin「都照建議做」）：主頁不放整天的時間軸（那是行程分頁的），只放後面兩站＋去行程分頁
    later.length ? h('div', { class: 'today-next' },
      h('div', { class: 'tn-label' }, '今天接下來'),
      h('ol', { class: 'tn-list' }, ...later.map((s) => {
        const st = spotTimes(s).startTime || '';
        return h('li', { class: 'tn-item' },
          st ? h('span', { class: 'tn-time' }, st) : null,
          h('span', { class: 'tn-name' }, spotMark(s, placeLookupSync()), ' ', s.name));
      })),
      h('button', { class: 'tn-all', onclick: () => navigate(`/trip/${tripId}/itinerary`) }, '整天的行程 ›')) : null);
}

// 今天接下來：今天的行程裡排在下一站後面、還沒拍完的最多兩站（0 任務的地點照排，跟「下一站」同一個規矩）。
// 只講今天：旅程中、而且下一站就在今天，才有；下一站在別天（手動指定、或今天全拍完了）就不出現。沒有就不出現（不猜）。
function upNextToday(tripId, t, next) {
  // 還沒出發 todayDay 是 0、結束了是 -1：沒有哪一站的 day 是它，today 自然是空的——所以只要一道「下一站在不在今天」就夠
  const todayDay = dayForToday(t);
  const today = next ? store.spotsOf(tripId).filter((s) => (s.day || 1) === todayDay) : [];
  const i = today.findIndex((s) => s.id === next.id);
  if (i < 0) return [];                 // 下一站不在今天（在別天、還沒出發、結束了）→ 不出現
  return today.slice(i + 1).filter((s) => {
    const p = store.spotProgress(s.id);
    return !(p.total > 0 && p.done === p.total);
  }).slice(0, 2);
}

// 今晚住（規劃 5.1）：今天落在 [入住, 退房) 的住宿；只填了入住日的，只有入住那天算。點了用地圖帶過去（有地址用地址、沒有用名稱）。
// 住宿沒有「入住時間」這個欄位，所以不寫時間（規劃寫的「・入住時間」做不到，照實不寫）。日期是使用者填的，不從站名推。
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const tonightStays = (tripId) => staysOn(tripId, todayIso());
function staysOn(tripId, today) {
  return !today ? [] : staysOf(tripId).filter((s) => s.checkIn && (s.checkOut ? s.checkIn <= today && today < s.checkOut : s.checkIn === today));
}

// 旅程結束後「💰 還有 N 筆帳沒結清」（規劃 5.1）：跟分帳頁同一套算法（settleTrip 的結清方案筆數）；
// 結清了（0 筆）、沒有花費、有查不到匯率的花費（算不準）都不出現——不猜。背景算（匯率可能要上網查），算完才放上去。
async function fillUnsettled(slot, tripId, t) {
  try {
    const [ex, fx] = await Promise.all([import('../expenses.js'), import('../fx.js')]);
    const list = ex.tripExpenses(tripId);
    if (!list.length) return;
    await fx.loadCurrencies();
    const base = t.baseCurrency || fx.currencyForCountry(t.country) || 'TWD';
    const rates = list.every((e) => e.currency === base) ? null : await fx.getRates();
    const s = ex.settleTrip(tripId, base, rates);
    if (s.missingRate || !s.transfers.length || !slot.isConnected) return;
    slot.replaceChildren(h('button', { class: 'btn btn-soft btn-block th-money', onclick: () => navigate(`/trip/${tripId}/expenses`) },
      `💰 還有 ${s.transfers.length} 筆帳沒結清`));
  } catch { /* 算不出來就不出現（不顯示 0、不猜） */ }
  finally { slot.dataset.checked = '1'; }   // 算完了（不管有沒有放東西）：測試等這個，才分得出「沒出現」與「還沒算完」
}

// ---- v1.86.0 主頁補內容（守夜模式照建議做；決定與替代方案見 STATUS）----
// 這趟的數字（結束後）：天數、景點、照片、花費總額。每一格都是「有才放」：
//   天數＝出發～結束日（含頭尾；兩個日期都有、而且結束不早於出發才放）；照片＝有照片的投稿張數（0 不放）；
//   花費＝跟分帳頁同一套算法的合計（背景算；沒有花費、有任何一筆查不到匯率〔合計算不準〕、合計是 0 都不放）。
const numCell = (v, k, cls = '') => h('div', { class: 'thn-cell' + (cls ? ' ' + cls : '') }, h('span', { class: 'thn-v' }, v), h('span', { class: 'thn-k' }, k));
function tripDays(t) {
  if (!t.startDate || !t.endDate) return 0;
  const a = new Date(t.startDate + 'T00:00:00'), b = new Date(t.endDate + 'T00:00:00');
  const n = Math.round((b - a) / 86400000) + 1;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function endNums(tripId, t, spots) {
  const photos = store.submissionsOfTrip(tripId).filter((x) => x.photoHash || x.thumbHash).length;
  const days = tripDays(t);
  const grid = h('div', { class: 'thn-grid' },
    days ? numCell(String(days), '天') : null,
    spots.length ? numCell(String(spots.length), '個景點') : null,
    photos ? numCell(String(photos), '張照片') : null);
  const el = h('section', { class: 'th-nums', 'aria-label': '這趟的數字' }, h('div', { class: 'th-sec-t' }, '這趟的數字'), grid);
  fillSpent(el, grid, tripId, t);
  return el;
}
async function fillSpent(el, grid, tripId, t) {
  try {
    const [ex, fx] = await Promise.all([import('../expenses.js'), import('../fx.js')]);
    const list = ex.tripExpenses(tripId);
    if (!list.length) return;
    await fx.loadCurrencies();
    const base = t.baseCurrency || fx.currencyForCountry(t.country) || 'TWD';
    const rates = list.every((e) => e.currency === base) ? null : await fx.getRates();
    const s = ex.settleTrip(tripId, base, rates);
    if (s.missingRate || !(s.totals.grand > 0) || !grid.isConnected) return;
    grid.append(numCell(fx.fmtMoney(s.totals.grand, base), '花費', 'thn-money'));   // 金額長，自己佔一整列（不然在窄格子裡從數字中間斷開）
  } catch { /* 算不出來就不放那一格 */ }
  finally { el.dataset.checked = '1'; }   // 算完了：測試等這個，才分得出「沒放」與「還沒算完」
}

// 照片列：最多 6 張縮圖，讚多的先、同讚數新的先。圖載不到的那張不放（還沒同步下來、壞掉的檔）；一張都沒有就整段不放。
// 標題寫「這趟的照片」不寫「精選」——沒有人真的挑過。整段是一顆按鈕，點了到照片分頁。
// 最多試 12 張：前面幾張載不到就往後補，但不為了湊滿一直往後抓（每一張載不到的都可能要上網問一次）。
async function fillShots(slot, tripId) {
  try {
    const subs = store.submissionsOfTrip(tripId).filter((x) => x.thumbHash || x.photoHash);
    if (!subs.length) return;
    const likes = new Map(subs.map((x) => [x.id, store.likesOf(x.id).count]));
    const when = (x) => x.takenAt || x.createdAt || 0;
    const ranked = subs.slice().sort((a, b) => (likes.get(b.id) - likes.get(a.id)) || (when(b) - when(a)));
    const urls = [];
    for (const x of ranked.slice(0, 12)) {
      const u = (await blobURL(x.thumbHash).catch(() => '')) || (await blobURL(x.photoHash).catch(() => ''));
      if (u) urls.push(u);
      if (urls.length === 6) break;
    }
    if (!urls.length || !slot.isConnected) return;
    const row = h('span', { class: 'th-shots-row', 'aria-hidden': 'true' });
    for (const u of urls) {
      const img = h('img', { class: 'th-shot', src: u, alt: '' });
      // 有網址但解不開（壞掉的檔）：那一張拿掉；全部拿掉了整段收起來
      img.addEventListener('error', () => { img.remove(); if (!row.querySelector('img')) slot.replaceChildren(); });
      row.append(img);
    }
    slot.replaceChildren(h('button', { class: 'th-shots', type: 'button', 'aria-label': `這趟的照片，共 ${subs.length} 張，看全部照片`,
      onclick: () => navigate(`/trip/${tripId}/people`) },
      h('span', { class: 'th-sec-t' }, '📸 這趟的照片'), row));
  } catch { /* 載不到就不放 */ }
  finally { slot.dataset.checked = '1'; }
}

// 出發前：每天的行程預覽。一天一列「第 N 天 日期 · 第一站 → 最後一站」（使用者排的站名，不另外編），最多 5 天、多的寫「還有 N 天」。
// 整張是一顆按鈕，點了到行程分頁。
function planPreview(tripId, t, spots) {
  const byDay = new Map();
  for (const s of spots) { const d = s.day || 1; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(s); }
  const dayNums = [...byDay.keys()].sort((a, b) => a - b);
  const shown = dayNums.slice(0, 5);
  return h('button', { class: 'th-plan', type: 'button', onclick: () => navigate(`/trip/${tripId}/itinerary`) },
    h('span', { class: 'th-sec-t' }, ...iconText('map', '每天的行程')),
    ...shown.map((d) => h('span', { class: 'thp-day' },
      h('span', { class: 'thp-n' }, `第 ${d} 天`),
      dayDate(t, d) ? h('span', { class: 'thp-d' }, dayDate(t, d)) : null,
      h('span', { class: 'thp-r' }, dayRoute(byDay.get(d))))),
    dayNums.length > shown.length ? h('span', { class: 'thp-more' }, `還有 ${dayNums.length - shown.length} 天 ›`) : null);
}

// 出發前：下一班航班（有才放；字跟行程分頁旅途資訊卡那一列一樣），點了到航班頁
function flightRow(tripId) {
  const nf = nextFlight(tripId);
  if (!nf) return null;
  return h('button', { class: 'btn btn-soft btn-block th-flight', onclick: () => navigate(`/trip/${tripId}/flights`) },
    ...iconText('plane', `航班・${nf.flightNo ? nf.flightNo + ' ' : ''}${flightCountdown(nf)}`));
}

// 同步的旅程、還沒說「我是誰」→ 提示（點一下就好，非強制）
// 還沒說「這是誰的手機」→ 旅伴那邊會看到你「還沒加入」，而且你開了位置分享也
// 傳不出去（v1.63/v1.64 實機踩過：建立者從來沒走過這一步）。原本是一顆軟性按鈕，
// 實機回報「被忽略了」；改成講清楚後果的提示卡。**不用彈窗**——彈窗會蓋住別的
// 對話框，900 毫秒後突然跳出來對長輩也不友善。v1.84.0 從任務頁搬到主頁（通知那一格）。
function claimNudge(tripId, t, members) {
  if (!(store.getRaw(t.groupId)?.syncSecret && !activeMemberId(tripId) && members.length > 1)) return null;
  return h('div', { class: 'claim-nudge' },
    h('div', { class: 'claim-nudge-t' }, '👋 旅伴還看不到你'),
    h('p', { class: 'claim-nudge-p' }, '先告訴大家「這是誰的手機」，你拍的照片才會算在你名下，旅伴也才看得到你已經加入。'),
    h('button', {
      class: 'btn btn-primary btn-block',
      onclick: async () => { const got = await ensureMember(tripId, { force: true }); if (got) toast('好了，旅伴現在看得到你了'); refreshPage(); },
    }, '選擇我是誰'));
}

// ---------- 主頁（v1.84.0）----------
// Yolin 2026-11-13：「會有一個主頁，可以很直覺的看到這些提示以及導航到下一站」→ 選方案二、改兩處
// （主頁不放任務的跳轉；回顧搬去行程分頁），之後「可以 都照建議做」＝docs/DESIGN_主頁規劃.md 第 5 節（示意圖 4、5）。
// 主頁只講「現在」：通知（一次一張）→ 出發倒數／今天第幾天 → 天氣條 → 下一站（帶我去、換一站）→ 小工具。
// 旅程結束後（結束日 23:59:59 過了）：旅程結束了＋去看回顧 → 小工具。沒有天氣、沒有下一站。
// 任務的數字與拍照在「任務」分頁。舊位置 → 新位置的對照表在 STATUS。
export async function tripHome(tripId, { fresh = false, drawPage, setTop } = {}) {
  const t = store.get(tripId);
  if (!t) { navigate('/', { replace: true }); return; }
  const wxMods = tripEnded(t) ? null : weatherMods();      // 天氣條要用的：跟下面兩份一起載，不另外多等
  // 下一站卡、今天接下來的符號／圖示從景點庫重算（v1.94.0，js/placeicon.js 的 spotMark）——跟任務頁（trip()）同一套先載好；
  // 載不到就是 📍（placeLookupSync 回 null），不露出存著的、可能是照名字猜的符號
  await loadThemes().catch(() => {});
  await loadPlaceLookup().catch(() => {});
  setTop({
    title: t.title,
    action: { icon: uiIcon('gear', 22), label: '旅程設定', short: '設定', onClick: () => navigate(`/trip/${tripId}/settings`) },
  });
  const spots = store.spotsOf(tripId);
  const members = store.membersOf(t.groupId);
  const prog = store.tripProgress(tripId);
  const allDone = prog.total > 0 && prog.done === prog.total;
  const ended = tripEnded(t);
  const todayDay = dayForToday(t);
  // 出發倒數：只在「還沒出發」時出現；沒設出發日就不出現（不顯示 0、不猜）
  const cd = countdownText(t.startDate, t.endDate);

  // 通知一次只放一張、放最上面：有人新加入 > 旅伴還看不到你（規劃「會讓主頁太長的東西」那一節）
  const note = joinBanner(tripId, members) || claimNudge(tripId, t, members);

  const goMem = () => navigate(`/trip/${tripId}/memories`);
  let main = null, cardStayId = null;       // cardStayId：下一站卡帶去的是哪一間飯店（是景點就 null）
  if (!spots.length) {
    main = h('div', { class: 'empty th-empty' }, h('p', {}, '這個旅程還沒有景點'),
      h('button', { class: 'btn btn-primary', onclick: () => navigate(`/trip/${tripId}/plan`) }, '＋ 去安排景點'));
  } else if (ended) {
    // 旅程結束後：合成一張（原本進度卡「全部完成了」跟回顧大按鈕同一句話講兩次）
    // v1.86.0「拍了 N 張照片」搬到下面「這趟的數字」（同一個數字不講兩次）；卡上只留任務數
    const stats = [prog.total ? `完成 ${prog.done} / ${prog.total} 個任務` : null].filter(Boolean);
    main = h('section', { class: 'th-end' },
      h('div', { class: 'th-end-t' }, '🎁 旅程結束了'),
      // 每一段自己不換行（layouttest 抓到：320／360px 寬時「拍了 51」換行「張照片」，數字和量詞被拆開）；要換行只換在「・」後面
      stats.length ? h('div', { class: 'th-end-s' }, ...stats.flatMap((s, i) => [i ? '・' : null, h('span', { class: 'th-end-part' }, s)])) : null,
      h('button', { class: 'btn btn-primary btn-block btn-big th-end-go', onclick: goMem }, '去看回顧與回憶影片'));
  } else {
    // 下一站卡；全部拍完了（又沒指定現在這一站）就沒有下一站——換成「全部完成」那一張，回顧影片這時已經開放
    main = todayCard(tripId, t);
    if (main) cardStayId = (nextStop(tripId, t)?.stay || {}).id || null;
    main = main || (allDone ? h('section', { class: 'th-end' },
      h('div', { class: 'th-end-t' }, '🎉 任務全部完成了'),
      h('button', { class: 'btn btn-primary btn-block btn-big th-end-go', onclick: goMem }, '去看回顧與回憶影片')) : null);
  }
  // 「旅程結束了」「任務全部完成了」那張卡：小鳳打領結從卡片上緣探頭、揮翅膀（v1.85.0 新的出場處；圖載不到：卡片照樣出）。
  // 只有真的導覽到主頁（fresh）才動；主頁自己重畫（現在在哪一站變了、AI 文案回來）時停在靜止圖，不會每重畫一次就再跳一次。
  // 0.3＝顯示縮放（畫布 1 單位畫成幾 px）：比天氣頁的提醒卡小一點，卡片上面空出來的高度少一些（主頁一打開就要看到這張卡）
  // v1.95.0 出發那一句也用探頭圖（下面）：圖這兩處都要時才載一次
  // 新姿勢（Yolin 2026-11-18 晚上）起主頁幾乎每一種狀態都有一張探頭圖（下一站卡、倒數卡、沒有景點），圖一律載
  const endCard = !!(main && main.classList.contains('th-end'));
  const pk = await import('../peeks.js').catch(() => null);
  let endPeek = null;
  if (endCard && pk) {
    // 新姿勢起縮放跟其他探頭圖一樣（peeks.js 的 POSE_K；第一版是 0.3）——Yolin 要比第一版大、顯眼。九宮格沒有這一格的新姿勢，圖照舊是打領結那張
    endPeek = pk.peek(pk.DONE_PEEK, pk.POSE_K);
    mountPeek(main, endPeek);
    if (fresh) pk.cheer(endPeek, { soft: true });
  }
  // 新姿勢：這個旅程還沒有景點 → 阿灰從「＋ 去安排景點」上緣探頭、一隻翅膀指向按鈕（融入九宮格第 7 格），導覽進來時跳上來
  let noSpotPeek = null;
  if (!spots.length && pk && main) {
    const go = main.querySelector('.btn');
    if (go) { noSpotPeek = pk.pose('point', 'c'); mountPose(go, noSpotPeek); if (fresh) pk.cheer(noSpotPeek); }   // 同任務頁：置中
  }

  // v1.87.0 吉祥物講一句（js/says.js；誰說、什麼時候講的表在 STATUS）。主頁一次最多一句，放在它講的那一塊旁邊：
  //   旅程結束 → 「旅程結束了」那張卡；出發當天早上 → 「今天是第 1 天」那一行下面；
  //   都沒有（或已經關掉）才輪到天氣那一句（天氣條下面，fillWeather 背景載完才知道）。
  // v1.95.0（吉祥物融入介面第一版，Yolin 2026-11-18 同意）：
  //   結束那一句改由卡片上探頭的小鳳講（says.js 的 onCard）——對話框放在卡片上緣、小鳳左邊，北北不再站在卡片下面。
  //     卡上沒有小鳳（peeks.js 載不到）：照舊是北北站在卡片下面那一行。
  //   出發那一句：鬍鬍不再站在對話框左邊，改拿相機從對話框上緣探頭（跟下雨那一句同一種擺法），導覽進來時探上來、閃一下
  //     （閃光是動作線那一層，跟所有動作線一樣只在和紙畫）。這一句因此多約 44px 高（並排變上下疊）。圖載不到：照舊站在左邊。
  const sayEnd = ended && spots.length
    ? sayRow(tripId, endLine(true), endPeek ? { animate: fresh, onCard: main } : { animate: fresh })
    : null;
  let departPeek = null;
  // 新姿勢：出發那一句換成鬍鬍探頭揮手（融入九宮格第 8 格；第一版是拿相機那張），縮放跟其他新姿勢一樣
  if (!sayEnd && todayDay === 1 && pk) departPeek = pk.pose('hello', 'l');
  const sayDepart = !sayEnd && todayDay === 1 ? sayRow(tripId, departLine(t), { animate: fresh, peek: departPeek }) : null;
  // 那一句沒出來（出發當天 12 點以後、或按 ✕ 關掉了）：鬍鬍那張沒掛上去，不算「畫面上有別張探頭圖」，下一站卡的阿灰照放。
  // （v1.95.1 修：v1.95.0 照樣做出 departPeek、只是沒掛，下面那條判斷因此不放阿灰——跟「看畫面上有沒有」的規則不一致）
  if (!sayDepart) departPeek = null;
  if (sayDepart && departPeek && fresh) pk.cheer(departPeek, { soft: true });

  // 新姿勢 H3／H4（規劃 3.1）：出發前的倒數卡＝湯圓坐在卡片上緣（第 4 格照描述畫）；其餘有下一站時的下一站卡＝阿灰拿望遠鏡（第 2 格，甲）。
  // 規劃第 2 節的規矩（Yolin 同意）：新加的探頭圖只在畫面上沒有別張探頭圖時出現，一個畫面也只放一張新的——
  //   已經有「旅程結束了／任務全部完成了」卡上的小鳳、出發那一句的鬍鬍、或「還沒有景點」按鈕上的阿灰，就都不放；
  //   倒數卡跟下一站卡同時在時只放倒數卡。
  //   下雨／下雪那一句的探頭圖是天氣背景載完才知道有沒有：放上去的那一刻把這一張拿掉（fillWeather；已上線的組合不動、新的讓位）。
  // 導覽進來才慢慢探上來（跟卡上的小鳳同一條規矩）；主頁自己重畫停在靜止圖。
  const cdCard = cd ? h('div', { class: 'countdown', role: 'status' },
    h('span', { class: 'cd-big' }, cd),
    h('span', { class: 'cd-sub' }, rangeLabel(t.startDate, t.endDate))) : null;
  if (pk && !endPeek && !departPeek && !noSpotPeek) {
    const host = cdCard || (main && main.classList.contains('today-card') ? main : null);
    if (host) {
      const el = pk.pose(cdCard ? 'perch' : 'scout', 'r');
      mountPose(host, el);
      if (fresh) pk.cheer(el, { soft: true });
    }
  }

  // v1.86.0 主頁補內容（守夜模式照建議做；決定與替代方案見 STATUS）。都是「有才放」，沒有的不放、不顯示 0、不猜；不放任務的跳轉。
  //   結束後：這趟的數字（天數・景點・照片・花費）；出發前：每天的行程預覽＋下一班航班；照片列：有照片就有（不分哪個階段）
  const shotsSlot = spots.length ? h('div', { class: 'th-shots-slot' }) : null;
  const page = h('div', { class: 'page trip-home' },
    note,
    cdCard,
    todayDay > 0 ? h('div', { class: 'th-day' },
      h('span', { class: 'th-day-n' }, `今天是第 ${todayDay} 天`),
      t.startDate ? h('span', { class: 'th-day-d' }, `${dayDate(t, todayDay)} ${weekdayLabel(t.startDate, todayDay)}`.trim()) : null) : null,
    sayDepart,
    main,
    sayEnd && sayEnd.parentNode !== main ? sayEnd : null,   // 掛在卡片上的那一句（onCard）已經在卡片裡，不再放一次
    ended && spots.length ? endNums(tripId, t, spots) : null,
    todayDay === 0 && spots.length ? planPreview(tripId, t, spots) : null,
    todayDay === 0 ? flightRow(tripId) : null,
    // 今晚住（旅程沒結束才有；今天落在某一間住宿的日期裡才有）。上面那張卡已經是它的話就不再放一列
    ...(ended ? [] : tonightStays(tripId).filter((s) => s.id !== cardStayId).map((s) => h('a', {
      class: 'th-stay', href: stayMapUrl(s, 'dir'),
      target: '_blank', rel: 'noopener',
    },
      h('span', { class: 'th-stay-t' }, `🛏️ 今晚住：${s.name}`),
      s.address ? h('span', { class: 'th-stay-s' }, s.address) : null))),
    // 出發前：待買還剩幾項（規劃 5.1「出發前」；0 項或沒有清單就不出現），點了到待買清單（行程分頁裡）
    cd && buyCounts(tripId).left > 0 ? h('button', { class: 'btn btn-soft btn-block th-buy', onclick: () => navigate(`/trip/${tripId}/buy`) },
      ...iconText('bag', `待買還有 ${buyCounts(tripId).left} 項沒買`)) : null,
    // 照片列（背景載縮圖，fillShots 填進來；一張都載不到就是空的）
    shotsSlot,
    // 結束後：還有幾筆帳沒結清（背景算，fillUnsettled 填進來；結清了就是空的）
    ended ? h('div', { class: 'th-money-slot' }) : null,
    // 小工具：找附近、（結束後）照片、位置分享（分享中才有；分享期過了自己不顯示，見 posBanner）
    // v1.87.0 旅伴列（頭像＋「N/M 位已加入」）搬進旅程設定「旅伴與電話」的名單（memberEditor）；Yolin 看 v1.86.0 實機。
    // 有人新加入、旅伴還看不到你這兩張通知照舊在主頁最上面（那是要你現在知道的事）。
    h('div', { class: 'stack th-tools' },
      h('button', { class: 'btn btn-soft btn-block', onclick: () => navigate(`/trip/${tripId}/nearby`) }, ...iconText('nearby', '找附近：停車場・廁所・超商')),
      ended ? h('button', { class: 'btn btn-soft btn-block th-photos', onclick: () => navigate(`/trip/${tripId}/people`) }, '📸 看大家的照片') : null,
      posBanner(tripId)),
  );

  // 天氣條（有座標景點、旅程還沒結束才有——結束了預報是別的日子的）：放在下一站卡上面（第幾天那一行下面）。
  // v1.146.0：3 小時內查過的跟整頁一次出來；沒查過的先放一條一樣高的「正在查」，查到了原地換上。
  // 之前是整頁畫完才開始查、還要等手機定位（最久 5 秒），天氣條晚 5～6 秒才冒出來，把下一站卡往下推 276px——正要按「帶我去」就按到別的。
  if (spots.some((s) => s.lat != null) && !ended) {
    const wxSlot = h('div', { class: 'wx-slot' });
    page.insertBefore(wxSlot, main && main.parentNode === page ? main : page.querySelector('.th-tools'));
    await fillWeather(wxSlot, page, tripId, t, await wxMods, { say: !sayDepart && !sayEnd, animate: fresh });
  }

  const moneySlot = page.querySelector('.th-money-slot');
  if (moneySlot) fillUnsettled(moneySlot, tripId, t);
  if (shotsSlot) fillShots(shotsSlot, tripId);

  drawPage(page);
  watchHere(tripId);
  import('../outbox.js').then((o) => o.refreshNow()).catch(() => {});
}

// 選「現在在哪一站」。也提供「自動」把手動狀態關掉，不會被困住。
async function pickHereSpot(tripId) {
  const spots = store.spotsOf(tripId);
  // v1.136.0（Yolin 2026-12-17：「換一站選項還是沒有當天飯店」）：每一天的站後面列那一天晚上住的。以前只列「真正的今晚」，出發前打開就一間都沒有
  const t = store.get(tripId);
  const nights = new Map();
  for (let d = 1; d <= Math.max(tripSpanDays(t), ...spots.map((s) => s.day || 1)); d++) {
    const list = staysOn(tripId, dayIso(t, d));
    if (list.length) nights.set(d, list);
  }
  const listed = new Set([...nights.values()].flat().map((s) => s.id));
  const stays = tonightStays(tripId).filter((s) => !listed.has(s.id));      // 今晚住的落在行程日期外（或行程沒填日期）：照舊放最上面
  if (!spots.length && !stays.length && !nights.size) return;
  // 每一站前面的符號／圖示從景點庫重算（v1.94.0）：先載好；主頁與任務頁已經載過，這裡通常是立刻好
  await loadThemes().catch(() => {});
  await loadPlaceLookup().catch(() => {});
  const lookup = placeLookupSync();
  const manual = store.getHereSpot(tripId);
  const byDay = new Map();
  for (const s of spots) {
    const d = s.day || 1;
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(s);
  }
  for (const d of nights.keys()) if (!byDay.has(d)) byDay.set(d, []);

  const res = await new Promise((resolve) => {
    const ov = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === ov) close(null); } });
    const close = (v) => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };

    const body = h('div', {},
      h('p', { class: 'sm muted', style: 'margin:0 0 12px' },
        '到了景點還沒拍照也沒關係，直接告訴 App 你現在在哪裡就好。'));
    // v1.135.0 今晚住的飯店也能挑（照片沒拍完就要回飯店）：排最上面
    if (stays.length) body.append(h('div', { class: 'section-label', style: 'margin:14px 2px 8px' }, '回飯店'));
    const stayOn = pickedStay(tripId);
    let ticked = false;                            // 同一間連住好幾天會列好幾次：勾只打在第一個
    const stayRow = (s) => {
      const on = !ticked && !!stayOn && stayOn.id === s.id;
      if (on) ticked = true;
      return h('button', { class: 'here-pick here-stay' + (on ? ' on' : ''), onclick: () => close({ stay: s }) },
        h('span', { class: 'here-pick-emoji' }, '🛏️'), h('span', { class: 'here-pick-name' }, s.name),
        on ? h('span', { class: 'here-pick-tick' }, '✓') : null);
    };
    body.append(...stays.map(stayRow));
    for (const [day, list] of [...byDay.entries()].sort((a, b) => a[0] - b[0])) {
      body.append(h('div', { class: 'section-label', style: 'margin:14px 2px 8px' }, `第 ${day} 天`));
      for (const s of list) {
        body.append(h('button', {
          class: 'here-pick' + (manual === s.id ? ' on' : ''),
          onclick: () => close(s.id),
        },
          h('span', { class: 'here-pick-emoji' }, spotMark(s, lookup)),
          h('span', { class: 'here-pick-name' }, s.name),
          manual === s.id ? h('span', { class: 'here-pick-tick' }, '✓') : null,
        ));
      }
      body.append(...(nights.get(day) || []).map(stayRow));
    }

    ov.append(h('div', { class: 'modal-card', role: 'dialog', 'aria-modal': 'true' },
      h('h2', { class: 'modal-title' }, '你現在在哪一站？'),
      h('div', { class: 'modal-body' }, body),
      h('div', { class: 'modal-actions' },
        h('button', { class: 'btn', onclick: () => close('auto') }, '自動（照順序）'),
        h('button', { class: 'btn', onclick: () => close(null) }, '取消'),
      ),
    ));
    document.getElementById('modalRoot').append(ov);
    document.addEventListener('keydown', onKey);
  });
  if (res === null) return;
  if (res.stay) {
    try { localStorage.setItem(hereStayKey(tripId), JSON.stringify({ id: res.stay.id, day: todayIso() })); } catch { /* 存不了就照自動的 */ }
    toast(`下一站：${res.stay.name}`);
    refreshPage();
    return;
  }
  try { localStorage.removeItem(hereStayKey(tripId)); } catch { /* noop */ }

  // 換站時把折疊狀態清掉，新的預設（只展開這一站）才會生效 ——
  // 不然使用者會覺得「我明明選了，畫面卻沒反應」
  try {
    for (const s of spots) localStorage.removeItem('tripquest.spotOpen.' + s.id);
    localStorage.removeItem('tripquest.daySel.' + tripId);   // 日期列回到新那一站所在的那一天
  } catch { /* noop */ }

  // 帶上是誰改的。離線也會先在本機生效，outbox 會在連線恢復後推出去。
  const meId = activeMemberId(tripId);
  const actor = { id: meId, name: (meId && store.getRaw(meId)?.displayName) || myName() || '' };

  if (res === 'auto') { await store.clearHereSpot(tripId, actor); toast('改成自動照順序'); }
  else { await store.setHereSpot(tripId, res, actor); toast(`現在這一站：${store.get(res)?.name || ''}`); }
  // 不傳 fresh：選完通常是接著要點導航，畫面這時候跳走反而礙事。
  // 自動捲動留到「下一次重新打開這趟行程」再做。
  refreshPage();
}

// 今天是這趟的第幾天：0 = 還沒開始、-1 = 已結束、null = 沒設日期、正整數 = 進行中
function dayForToday(t) {
  const p = tripPhase(t.startDate, t.endDate);
  return { none: null, before: 0, after: -1, during: p.day }[p.phase];
}

// 第幾天 → YYYY-MM-DD（沒有開始日就 null）。住宿、航班存的是實際日期（js/stays.js、js/flights.js 檔頭）
function dayIso(t, day) {
  if (!t.startDate) return null;
  const d = new Date(t.startDate + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + (day - 1));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
// 2026-12-10 Yolin 實機（第 4 點選甲）：住宿、航班照日期出現在每天的行程裡——從住宿、航班的資料算出來顯示，
// 不是景點（不排序、不能刪、不存任何東西）。住宿：入住日 ≤ 這天 < 退房日（只填入住日的，只有入住那天）。
function dayFlights(tripId, iso) {
  if (!iso) return [];
  const out = [];
  // v1.133.0（Yolin 2026-12-16 實機：「航班起飛及抵達資訊可以合併在一起，如『JX850 起飛09:36-抵達13:36』…也可以在方框內適當加上吉祥物小圖」）：
  // 一班一張卡（以前起飛、抵達各一行）。上面一行班號，下面左邊起飛、右邊抵達，中間一條虛線；右上角一顆吉祥物圓頭像（鷹）。
  // 這一天只碰到其中一頭（隔天才抵達、或前一天起飛）：另一頭照樣寫出來，前面標它自己的日期（M/D）。
  // 另一頭的日期、時間都沒填＝不寫那一頭（不從這一頭推）。
  const md = (d) => { const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${+m[1]}/${+m[2]}` : ''; };
  const end = (label, date, time, place) => h('div', { class: 'if-end' },
    h('span', { class: 'if-time' }, date && date !== iso ? h('span', { class: 'if-date' }, md(date) + ' ') : null, time || '—'),
    h('span', { class: 'if-lbl' }, place ? `${label}・${place}` : label));
  for (const f of flightsOf(tripId)) {
    if (f.depDate !== iso && f.arrDate !== iso) continue;
    const hasDep = f.depDate === iso || !!(f.depDate || f.depTime), hasArr = f.arrDate === iso || !!(f.arrDate || f.arrTime);
    out.push(h('div', { class: 'itin-extra itin-flight' },
      h('div', { class: 'if-head' }, uiIcon('plane', 20, true), h('span', { class: 'if-no' }, f.flightNo || '航班'), mascotBadge('hawk', 36)),
      h('div', { class: 'if-body' },
        hasDep ? end('起飛', f.depDate, f.depTime, f.depPlace) : null,
        hasDep && hasArr ? h('span', { class: 'if-line', 'aria-hidden': 'true' }) : null,
        hasArr ? end('抵達', f.arrDate, f.arrTime, f.arrPlace) : null)));
  }
  return out;
}
function dayStays(tripId, iso) {
  if (!iso) return [];
  return staysOf(tripId).filter((s) => s.checkIn && (s.checkOut ? s.checkIn <= iso && iso < s.checkOut : s.checkIn === iso))
    .map((s) => h('a', { class: 'itin-extra itin-stay-night', target: '_blank', rel: 'noopener',
      href: stayMapUrl(s, 'search') }, ...iconText('hotel', `今晚住 ${s.name}`)));
}

// 行程有幾天（開始到結束，含頭尾）；缺日期或倒過來就 0
function tripSpanDays(t) {
  if (!t.startDate || !t.endDate) return 0;
  const a = new Date(t.startDate + 'T00:00:00'), b = new Date(t.endDate + 'T00:00:00');
  const n = Math.round((b - a) / 86400000) + 1;
  return Number.isFinite(n) && n > 0 && n < 400 ? n : 0;
}

function dayDate(t, day) {
  if (!t.startDate) return '';
  const d = new Date(t.startDate + 'T00:00:00');
  d.setDate(d.getDate() + (day - 1));
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function dayProgress(daySpots) {
  let done = 0, total = 0;
  for (const s of daySpots) { const p = store.spotProgress(s.id); done += p.done; total += p.total; }
  return { done, total };
}

// 日期列：所有天數排成一列、一直看得到（不是下拉選單、也不是上一天／下一天的箭頭——
// 那兩種會把「這趟有幾天」藏起來，長輩不知道還有別天）。天數多時橫向捲，選中的那格會捲進畫面。
function dayStrip(dayNums, byDay, t, { todayDay, sel, onPick, overview = false }) {
  const cells = new Map();
  // 第 0 格＝總覽（整趟所有天畫在同一張地圖；Yolin 2026-11-05 選 A）。放最前面：它是「全部」，各天是它的細目。
  if (overview) {
    cells.set(0, h('button', { class: 'ds-day ds-all', dataset: { day: '0' }, 'aria-label': `總覽，全部 ${dayNums.length} 天的地圖`, onclick: () => onPick(0) },
      h('span', { class: 'ds-num' }, '總覽'),
      h('span', { class: 'ds-sub' }, `全部 ${dayNums.length} 天`)));
  }
  for (const d of dayNums) {
    const dp = dayProgress(byDay.get(d));
    const done = dp.total > 0 && dp.done === dp.total;
    const dstr = dayDate(t, d);
    const wk = weekdayLabel(t.startDate, d);
    const isToday = todayDay === d && todayDay > 0;
    // 2026-11-05 Yolin：日期列不列站名（原本第三行是當天第一站）。讀屏的 aria-label 照樣念得到第一站。
    const first = dayRoute(byDay.get(d).slice(0, 1));
    cells.set(d, h('button', {
      class: 'ds-day' + (isToday ? ' is-today' : '') + (done ? ' done' : ''),
      dataset: { day: String(d) },
      'aria-label': `第 ${d} 天${dstr ? '，' + dstr + (wk ? ' ' + wk : '') : ''}${isToday ? '，今天' : ''}${first ? '，從' + first + '開始' : ''}${done ? '，全部完成' : ''}`,
      onclick: () => onPick(d),
    },
      h('span', { class: 'ds-num' }, `第 ${d} 天`),
      // 2026-11-05 Yolin 挑版本一：「第 N 天」大字＋小字日期，**不顯示星期**（讀屏的 aria-label 照樣念星期）
      h('span', { class: 'ds-sub' }, isToday ? '今天' : (dstr || (done ? '✓ 完成' : `${byDay.get(d).length} 站`))),
    ));
  }
  // 紙飛機（原創圖形，js/glyphs.js）：停在選中那一格正上方、機頭朝右（下一天）；換天時飛過去（減少動態時直接跳）
  const plane = h('span', { class: 'ds-plane', 'aria-hidden': 'true' }, paperPlane());
  // v1.135.0（Yolin 2026-12-17：「橫軸請加上一個滾輪進度條，讓使用者看得出來那邊可以滑動」）：自己畫一條——
  // iPhone 的原生捲軸只在捲的時候閃一下、樣式也改不了。看得完整排（不能捲）就不出現。放在日期列原本的下邊距裡，高度不變。
  const track = h('div', { class: 'ds-track' }, plane, ...cells.values());
  const thumb = h('i'), bar = h('div', { class: 'ds-bar', 'aria-hidden': 'true', hidden: true }, thumb);
  const el = h('nav', { class: 'daystrip', 'aria-label': `共 ${dayNums.length} 天，選一天看行程` }, track, bar);
  const paintBar = () => {
    const all = track.scrollWidth, see = track.clientWidth;
    bar.hidden = !(see > 0 && all > see + 1);
    if (bar.hidden) return;
    thumb.style.width = (see / all) * 100 + '%';
    thumb.style.left = Math.max(0, Math.min(1 - see / all, track.scrollLeft / all)) * 100 + '%';
  };
  track.addEventListener('scroll', paintBar, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(paintBar).observe(track);
  const select = (d) => {
    for (const [n, c] of cells) {
      c.classList.toggle('on', n === d);
      c.setAttribute('aria-pressed', String(n === d));
    }
    const c = cells.get(d);
    if (c) plane.style.left = (c.offsetLeft + c.offsetWidth / 2) + 'px';
    // 選中的那一格捲進日期列中央（只捲日期列，不捲整頁）
    if (c && el.isConnected) {
      const tr = el.querySelector('.ds-track');
      const target = c.offsetLeft - (tr.clientWidth - c.offsetWidth) / 2;
      tr.scrollTo({ left: Math.max(0, target), behavior: document.documentElement.classList.contains('reduce-motion') ? 'auto' : 'smooth' });
    }
  };
  select(sel);
  // 第一次畫上去時還沒有版面，等掛上之後再把選中那格捲進來。
  // 黏住的位置照標題列**實際**的高度：它是 min-height，還加了 iPhone 瀏海的安全區、字級大時也會長高，
  // 寫死 --topbar-h 的話日期列會滑進標題列底下被蓋住。
  requestAnimationFrame(() => {
    const tb = document.getElementById('topbar');
    if (tb) el.style.top = tb.offsetHeight + 'px';
    select(sel);
    paintBar();
  });
  return { el, select };
}

// 「同行夥伴」那一列（每一天時間軸的開頭）v1.86.0 拿掉：旅伴在主頁的旅伴列（crewButton）就看得到、點了有完整清單。

// 當日地圖的照片圖釘：這一站所有任務裡最新的一張投稿（沒照片的投稿不算）
function latestSpotSub(s) {
  const qids = new Set(store.questsOf(s.id).map((q) => q.id));
  return store.submissionsOfTrip(s.tripId)
    .filter((x) => qids.has(x.questId) && (x.thumbHash || x.photoHash))
    .sort((a, b) => (b.takenAt || b.createdAt || 0) - (a.takenAt || a.createdAt || 0))[0] || null;
}

// 「天」這一層：v1.74.11 起是日期列選中的那一天（class open ＝ 正在顯示），景點排成時間軸
// v1.86.0 拿掉天的標題卡（第 N 天／今天／第一站 → 最後一站／日期・N 個景點・完成 x/y／天氣摘要），各東西的新位置：
//   第 N 天與日期 → 上面的日期列（選中的那一格；只有一天的旅程沒有日期列，也就沒有天的字——只有一天不用分）；
//   第一站 → 最後一站、景點數 → 行程分頁每天的標題（本來就有）；天氣摘要 → 主頁的天氣條＋天氣頁；
//   完成 x/y → 任務頁最上面那一行（整趟的）；日期列那一格全部完成照舊打勾、讀屏念「全部完成」。對照表在 STATUS。
function dayCollapse(day, daySpots, tripId, t, ctx) {
  const open = !!ctx.open;
  const isToday = ctx.todayDay === day && ctx.todayDay > 0;
  const states = timelineStates(daySpots.map((s) => s.id), { live: isToday, nowId: ctx.focusId });

  return h('section', { class: 'daycollapse' + (open ? ' open' : ''), dataset: { day: String(day) } },
    h('div', { class: 'dc-body' },
      h('div', { class: 'dc-inner' },
        // 當日地圖（查看路線）2026-11-13 搬到「行程」分頁（itinerary() 的 dayMap()）：它畫的是計畫中的景點，屬於行程。
        // 時間軸：左邊一條虛線、每站一個點；有填時間的在那一站卡片上方寫幾點，沒填就只有點（不補猜的時間）。
        // 進行中而且看的是今天，才分「已到／現在／未到」（現在這一站之後的淡一點）；其餘不分，不猜他走到哪。
        // v1.87.0 兩站之間的「怎麼去」（🚗 搭車 ▸ 甲 → 乙 約 N 分）不放在任務頁、只在行程分頁（Yolin 看 v1.86.0 實機）：
        // 任務頁只講「每一站要拍什麼」。設定、顯示都在行程分頁那一份（itinerary() 的 legTimeline）。
        h('ol', { class: 'timeline' }, ...daySpots.map((s) => h('li', { class: 'tl-item' + (states[s.id] ? ' tl-' + states[s.id] : '') },
            h('span', { class: 'tl-time' }, spotTimes(s).startTime || ''),
            h('span', { class: 'tl-dot', 'aria-hidden': 'true' }),
            spotSection(s, tripId, ctx.focusId, ctx.hereId)))))),
  );
}


const weatherMods = () => Promise.all([import('./weather.js'), import('../weather.js')]).catch(() => null);
// 第一次查（3 小時內沒查過）：先放一條一樣高、寫著「正在查」的，查到了原地換上，下面的東西不會被推下去
const wxWait = () => h('div', { class: 'wx-wait', role: 'status' },
  h('div', { class: 'wx-strip-days', 'aria-hidden': 'true' }, ...Array.from({ length: 5 }, () => h('span', { class: 'wx-strip-day' },
    h('span', {}, 'D1'), h('span', { class: 'wx-strip-ic' }, '☁️'), h('span', { class: 'wx-strip-t' }, '0°')))),
  h('div', { class: 'wx-wait-tip muted' }, '正在查目的地的天氣…'));

// 回傳的 Promise 完成時格子裡已經有東西了（天氣條，或「正在查」）：叫的人等它好了才把整頁放上去。
// mods＝weatherMods() 載好的兩支；載不到（離線又沒存過）就不放，天氣是加分項
async function fillWeather(slot, container, tripId, trip, mods, opts) {
  const dc = mods && mods[0].destCoords(tripId);
  if (!dc) return;
  const show = (f) => drawWeather(slot, container, tripId, trip, mods, f, opts);
  const got = mods[1].cachedForecast(dc.lat, dc.lng);
  if (got) { await show(got); return; }
  slot.replaceChildren(wxWait());
  mods[1].forecast(dc.lat, dc.lng).then(show);
}

// say：可以放吉祥物那一句（主頁上沒有別句的時候）——下雨／下雪那天放在天氣條下面（js/says.js 的 weatherLine）
async function drawWeather(slot, container, tripId, trip, [{ tripForecastDays, outOfForecast, hereNow, within }, wx], f, { say = false, animate = true } = {}) {
  try {
    const days = f ? tripForecastDays(trip, f.days) : [];
    if (!days.length) { slot.replaceChildren(); return; }    // 查不到：把「正在查」收掉，照舊不出現
    const off = outOfForecast(trip, f.days);
    // v1.86.0 之前這裡還把每天的天氣摘要塞進任務頁「天」的標題卡；標題卡拿掉了，現在只有主頁呼叫（畫天氣條）

    // 「那一天」會下雨／下雪（旅程中看今天、還沒出發看出發那天）：提示那一行換成那一天、有數字的一句（全部的提醒在天氣頁）。
    // 2026-11-13 第四段，Dispatch 定 A：只用這裡本來就有的預報，不多送任何資料。
    // 天氣條上不放探頭圖、也不加高（Yolin 2026-11-13：任務頁東西一多，任務就被擠到下面）；探頭圖只在天氣頁的出門提醒卡。
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const alert = off ? null : wx.dayAlert(trip, days, today);   // 還早：預報裡的是別的日子，不能說「今天可能下雨」

    // 其餘的日子那一行寫「跟這裡差幾度、要帶什麼」。這裡幾度常常要等手機定位幾秒：先畫，問到了只換那一行的字；
    // 那一行用不到這裡幾度（講的是會下雨的那一天、或還看不到那幾天）就不問定位。
    const tipOf = (here) => {
      const tips = off ? [] : wx.buildAdvice({ dest: { elevation: f.elevation }, destDays: days, hereTemp: here ? here.temp : null, hereName: here ? here.name : '出發地' });
      return tips.length ? h('div', { class: 'wx-strip-tip' }, '🧳 ' + tips[0].text)
        : h('div', { class: 'wx-strip-tip muted' }, off ? '出發日還早，這是目的地這幾天的天氣' : '天氣還算舒服');
    };
    const asking = alert || off ? null : hereNow().catch(() => null);
    const here = asking ? await within(asking, 0) : null;        // undefined＝還在問
    const tip = alert ? h('div', { class: 'wx-strip-tip', 'data-wx': alert.kind }, alert.text) : tipOf(here);
    const btn = h('button', {
      class: 'wx-strip', onclick: () => navigate(`/trip/${tripId}/weather`),
    },
      h('div', { class: 'wx-strip-days' }, ...days.slice(0, 5).map((d) => h('span', { class: 'wx-strip-day' },
        h('span', {}, d._tripDay ? `D${d._tripDay}` : (d.date.slice(5).replace('-', '/'))),
        h('span', { class: 'wx-strip-ic' }, wx.wxIcon(d.code)),
        h('span', { class: 'wx-strip-t' }, `${d.tmax}°`),
      ))),
      tip,
    );
    // 天氣條跟吉祥物那一句同一次放上去（只動一次版面）。那一句不放進天氣條的按鈕裡：✕ 才不會被當成「點天氣條」
    // v1.87.1（Yolin 看 v1.87.0 實機）：講話的換成天氣頁那一張探頭圖——下雨＝鬍鬍撐傘、下雪＝山雀踩雪板——從對話框上緣探頭，
    // 邊線以上跟原本那一隻一樣高（WHO_PX）；動作跟天氣頁一樣慢慢探上來（減少動態效果、或主頁自己重畫時不動）。圖載不到：照舊是左邊那一隻。
    const wl = say ? weatherLine(alert, today) : null;
    const pk = wl && wl.peek ? await import('../peeks.js').catch(() => null) : null;
    const pkEl = pk && pk.WEATHER_PEEK[wl.peek] ? pk.peekFit(pk.WEATHER_PEEK[wl.peek], WHO_PX) : null;
    const line = wl ? sayRow(tripId, wl, { animate, peek: pkEl }) : null;
    if (line && pkEl && animate) pk.cheer(pkEl, { soft: true });
    // 新姿勢的下一站卡／倒數卡那一張（tripHome 的 H3／H4）讓位：畫面上已經有這一句的探頭圖就拿掉（已上線的組合不動、新的讓位）。
    // 跟天氣條同一次放上去，版面只動一次。
    // container＝主頁那一頁（呼叫的一方傳 page）。11-18 新姿勢第一版這裡寫成 page（這個函式裡沒有這個名字），丟出的錯被下面的 catch 吞掉，
    // 下雨／下雪那天整條天氣條都不見——A 場 peektest P1～P6、saytest S6～S10 抓到。
    if (line && pkEl) for (const x of container.querySelectorAll('.pose-host > .gl-peek.pose')) unmountPeek(x);
    slot.replaceChildren(...[btn, line].filter(Boolean));
    if (asking && here === undefined) asking.then((got) => { const next = tipOf(got); if (next.textContent !== tip.textContent) tip.replaceWith(next); });
  } catch { slot.replaceChildren(); /* 靜默：天氣是加分項 */ }
}

// 兩站之間「怎麼去」的那一列。prev＝現在排在前面的那一站；顯示與否完全交給 legModeOf：
// 記下的前一站不是現在這一站（重排、刪站、換天）就當成沒設定——舊選擇不套到沒人選過的路段上。
// 沒設定就寫「還沒設定」，不預選任何一種（不拿最常見的去填）。
// 2026-11-13 同類合成一張卡（風格提案第 9 項）：航班、住宿、待買三列放同一張卡，每列一顆按鈕（≥56px，觸控底線沒動）。
// 每列的字跟原本那三顆按鈕一樣（2026-11-05 投票：有東西才寫數量，沒有就只寫名字，不寫 0）。
function infoCard(tripId) {
  const nf = nextFlight(tripId);
  const flSub = nf ? `・${nf.flightNo ? nf.flightNo + ' ' : ''}${flightCountdown(nf)}` : (flightsOf(tripId).length ? `・${flightsOf(tripId).length} 段` : '');
  const { total, left } = buyCounts(tripId);
  const buySub = total === 0 ? '' : (left === 0 ? '・全部買齊了' : `・還有 ${left} 項沒買`);
  const n = staysOf(tripId).length;
  // 右邊的「›」用偽元素畫（css .info-row::after）：按鈕的字是「（圖示）航班・…」（v1.115.0 起圖示是 js/uiicons.js、aria-hidden），讀螢幕的軟體也不會多念一個符號
  const row = (cls, name, sub, path) => h('button', { class: 'info-row ' + cls, type: 'button', onclick: () => navigate(`/trip/${tripId}/${path}`) },
    h('span', { class: 'info-name' }, name), sub ? h('span', { class: 'info-sub' }, sub) : null);
  return h('div', { class: 'info-card' },
    row('fl-entry', iconText('plane', '航班'), flSub, 'flights'),
    row('stay-entry', iconText('hotel', '住宿'), n ? `・${n} 間` : '', 'stays'),
    row('buy-entry', iconText('bag', '待買清單'), buySub, 'buy'));
}

// 當日地圖（查看路線；js/realmap.js）：有座標的站才畫得上去，沒座標的在圖下列出來；沒網路退回示意圖（js/daymap.js）。
// 2026-11-13 從任務頁搬到「行程」分頁。
// 這一天前一晚住哪（js/stays.js prevNightOf）、今晚住哪（跟行程頁「今晚住」那一列同一份 staysOn）；行程沒填日期、那一晚沒有住宿 → null
const stayOnMap = (st) => (st ? { name: st.name, placeId: st.placeId || '', lat: st.lat, lng: st.lng } : null);
function originStayOf(tripId, day) {
  const t = store.get(tripId);
  return stayOnMap(t ? prevNightOf(staysOf(tripId), dayIso(t, day)) : null);
}
function tonightStayOf(tripId, day) {
  const t = store.get(tripId);
  return stayOnMap(t ? staysOn(tripId, dayIso(t, day))[0] : null);
}
const staysByDay = (tripId, days, of) => new Map(days.map((d) => [d, of(tripId, d)]).filter(([, st]) => st));
// 行程頁那一段現在寫的「約 N 分」（存著的、或路線服務補上的，都寫在那顆按鈕裡）：地圖上點那一段時照著寫，兩邊不會不一樣
const legTimeText = (a, b) => [...document.querySelectorAll('.tl-leg-min')].find((x) => x.dataset.from === a.id && x.dataset.to === b.id)?.textContent || '';
function dayMap(daySpots, tripId, day) {
  // v1.112：有開 Google 的行程畫在 Google 地圖上（js/gtrip.js）；沒開的照舊
  const google = isGoogleTrip(store.get(tripId), store.spotsOf(tripId));
  const draw = google ? (sp, tf, o) => googleDayMap(tripId, sp, tf, o) : dayRealMap;
  return draw(daySpots, (s) => spotTimes(s).startTime || '', {
    day,
    originStay: originStayOf(tripId, day),   // v1.129.0：路線圖從前一晚的住宿出發（不用自己多排一站）
    tonightStay: tonightStayOf(tripId, day),   // v1.148.0：最後一站接回今晚的住宿
    legTime: legTimeText,
    shapes: legShapes(tripId, google, store.spotsOf(tripId)),   // v1.148.0：線沿著路畫（js/legshape.js）
    playKey: `${tripId}:${day}`,   // 播放中整頁重畫（同步進來）時，新畫出來的播放器接著播
    hasPhoto: (s) => !!latestSpotSub(s),
    // 縮圖優先（同步保證會到的那一份），拿不到再試全圖；都拿不到回空字串 → 圖釘維持圓點
    photoOf: async (s) => { const sub = latestSpotSub(s); return sub ? ((await blobURL(sub.thumbHash)) || (await blobURL(sub.photoHash))) : ''; },
  });
}

// v1.134.0 使用者選方式時補查一次約略時間：只有開了 Google 共用的行程（跟 autoLegsFor 同一個條件）
const LEG_ASK = ['walk', 'car', 'train', 'bus', 'boat'];
async function askLeg(prev, s) {
  const t = store.get(s.tripId);
  if (!t || t.mapsShared !== true) return null;
  try {
    const mp = await (await import('../mapsproxy.js')).live();
    return await legOnDemand(t.id, prev, s, { pidOf: googlePlaceIdOf, legs: (id, from, to, dep) => mp.legs(id, from, to, dep), departOf: (a) => departOf(t, a) });
  } catch { return null; }
}
// 吉祥物交通圖示（js/legs.js LEG_ART）：裝飾用，字在旁邊，所以 alt 空、aria-hidden
// v1.135.0（Yolin 2026-12-17：「每調整一次移動方式畫面都會跳掉，請調整成會停在原位」）
// 為什麼會跳：整頁重畫是先掛空的頁、再一天一天放進去，中途量版面（日期列）的時候頁面還很短，瀏覽器就把捲動位置往上夾；
// iPhone 又不會自己把內容對回來。做法：重畫期間先撐住原本的高度，畫完把「原本看著的那一列」放回螢幕上同一個高度，
// 之後 0.6 秒內上面的東西又長高（推算的時間填進來）就再對一次；使用者自己一捲就不管了。
const IN_PLACE_MS = 600;
const inPlaceSel = (el) => `${el.matches('.tl-leg') ? '.tl-leg' : '.qcollapse'}[data-spot="${CSS.escape(el.dataset.spot)}"]`;
async function refreshInPlace(row = null) {
  const hash = location.hash, y = window.scrollY;
  const barH = document.getElementById('topbar')?.offsetHeight || 0;
  const shown = (el) => { const r = el.getBoundingClientRect(); return r.height > 0 && r.bottom > barH && r.top < window.innerHeight; };
  const el = row && row.isConnected ? row : [...document.querySelectorAll('.tl-leg[data-spot], .qcollapse[data-spot]')].find(shown);
  const sel = el ? inPlaceSel(el) : '';
  let top = el ? el.getBoundingClientRect().top : 0;
  // 按「儲存」時那一列的上緣可能已經捲到日期列後面（面板很高）：收起來之後那一列要看得到，所以最高只放到日期列下面
  if (el && el === row) top = Math.max(top, barH + ([...document.querySelectorAll('.daystrip')].find((x) => x.offsetHeight)?.offsetHeight || 0) + 8);
  if (y <= 0) { await refreshPage(); return; }          // 本來就在最上面：沒有位置要留
  await refreshPageHeld(() => { if (location.hash === hash) window.scrollTo(0, y); });
  if (location.hash !== hash) return;
  let last = window.scrollY;
  const align = () => {
    const now = sel ? document.querySelector(sel) : null;
    if (!now || !now.getBoundingClientRect().height) return;
    const off = now.getBoundingClientRect().top - top;
    if (Math.abs(off) >= 1) window.scrollBy(0, off);
    last = window.scrollY;
  };
  align();
  const t0 = performance.now();
  const tick = () => {
    if (location.hash !== hash || Math.abs(window.scrollY - last) > 2 || performance.now() - t0 > IN_PLACE_MS) return;
    align();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

const legArt = (k, px) => h('img', { class: 'tl-leg-art', src: LEG_ART[k], alt: '', width: px, height: px, 'aria-hidden': 'true', decoding: 'async', draggable: 'false' });

function legRow(prev, s, i) {
  const cur = legModeOf(prev, s);
  const name = (x) => x.name || '（沒有名字）';
  const pick = h('div', { class: 'tl-leg-pick', role: 'group', 'aria-label': `第 ${i} 站到第 ${i + 1} 站怎麼去` });
  pick.hidden = true;
  // v1.135.0（Yolin 2026-12-17：「調整移動方式後原本查到或自行輸入的時間會消失，且輸入時間後還是需要一個儲存按鈕」）：
  // 點方式只改這個面板，不寫進行程、面板不關；按「儲存」才一起寫（方式＋分鐘）並收起來。沒儲存就收起來＝維持原本的。
  // 分鐘欄填什麼（choose）：使用者這次自己打的 → 現在這一種存著的 → Google 查過的那一種 → 原本的數字（寫明要確認，不清空）。
  // 這一段 Google 還沒查過、選的又是查得到的方式 → 背景查一次（js/autolegs.js legOnDemand；沒開共用就零請求），
  // 回來時他已經自己打了、或換成別種，就不填；已經按了儲存，就只在他沒自己打過、而且記錄還是那一筆時補。
  // legAutoFrom 不動（查過就不再自動查，清掉也不會被填回來）。
  const stored = storedLegMin(prev, s);
  const googleMin = (k) => { const m = minutesFor(altLegs.get(`${prev.id}>${s.id}`), k); return m != null ? round5(m) : null; };
  let draft = cur, src = '', asking = null;              // src：'' 沒動過｜typed 自己打的｜stored｜google｜kept 換方式留下的原本數字
  const opts = LEG_MODES.map((k) => h('button', {
    class: 'tl-leg-opt', type: 'button', dataset: { mode: k },
    onclick: () => choose(k),
  }, h('span', { class: 'tl-leg-ic', 'aria-hidden': 'true' }, legArt(k, 48)), h('span', { class: 'tl-leg-name' }, LEG_LABEL[k]), h('span', { class: 'tl-leg-alt' })));
  const inp = h('input', { class: 'field tl-leg-mininp', type: 'number', inputmode: 'numeric', min: '1', max: '1440', step: '1',
    'aria-label': `${name(prev)} 到 ${name(s)} 大約幾分鐘`,
    oninput: () => { src = 'typed'; note.textContent = ''; },
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } } });
  const note = h('p', { class: 'form-hint tl-leg-note', role: 'status' });
  const edit = h('div', { class: 'tl-leg-edit' },
    h('div', { class: 'tl-leg-minedit' }, h('span', { class: 'tl-leg-minlbl' }, '約'), inp, h('span', { class: 'tl-leg-minlbl' }, '分鐘')),
    note,
    h('div', { class: 'tl-leg-acts' },
      cur ? h('button', { class: 'btn btn-soft tl-leg-clear', type: 'button', onclick: () => clear() }, '清除') : null,
      h('button', { class: 'btn btn-primary tl-leg-save', type: 'button', onclick: () => save() }, '儲存')));
  const paint = () => {
    for (const b of opts) {
      const k = b.dataset.mode, g = googleMin(k);
      b.classList.toggle('is-on', k === draft);
      b.setAttribute('aria-pressed', String(k === draft));
      const a = b.querySelector('.tl-leg-alt');
      a.textContent = g != null ? `約 ${fmtLegMin(g)}` : '';
      a.hidden = g == null;
    }
    edit.hidden = !draft;                                // 還沒選方式：沒有時間可以填
  };
  const reset = () => { draft = cur; src = ''; asking = null; inp.value = stored ?? ''; note.textContent = ''; paint(); };
  const fillGoogle = (k) => { inp.value = googleMin(k); src = 'google'; note.textContent = 'Google 查到的約略時間，可以改。'; };
  function choose(k) {
    draft = k;
    paint();
    if (src === 'typed') return;                         // 自己打的數字：換方式照樣留著
    note.textContent = '';
    if (k === cur && stored != null) { inp.value = stored; src = 'stored'; return; }
    if (googleMin(k) != null) { fillGoogle(k); return; }
    src = inp.value !== '' ? 'kept' : '';
    const keep = src ? '這是原本的時間，換了方式記得確認。' : '';
    note.textContent = keep;
    const t = store.get(s.tripId);
    if (altLegs.has(`${prev.id}>${s.id}`) || !LEG_ASK.includes(k) || !t || t.mapsShared !== true) return;
    note.textContent = `${keep}向 Google 查時間中…`;
    note.prepend(busyIco('scope', 24));
    asking = askLeg(prev, s).then(() => {
      paint();
      if (draft !== k || src === 'typed') return;
      if (googleMin(k) != null) fillGoogle(k); else note.textContent = keep;
    });
  }
  async function save() {
    const k = draft, raw = inp.value.trim(), n = Math.round(Number(raw));
    const okN = raw !== '' && Number.isFinite(n) && n >= 1 && n <= 1440;
    if ((raw !== '' && !okN) || inp.validity.badInput) { note.textContent = '分鐘要填 1～1440，或留空。'; return; }
    const min = okN ? n : null, how = src, wait = asking;
    await store.patch(s.id, { legFrom: prev.id, legMode: k, legMin: min, legMinOf: okN ? `${prev.id}>${k}` : null });
    await refreshInPlace(row);
    if (!wait || how === 'typed' || how === 'google') return;
    await wait;
    const got = googleMin(k), now = store.get(s.id);
    if (got == null || !now || now.legFrom !== prev.id || now.legMode !== k || (now.legMin ?? null) !== min) return;
    await store.patch(s.id, { legMin: got, legMinOf: `${prev.id}>${k}` });
    // 不自己重畫：這一筆寫進去，watchHere 就會畫（選單開著時等收起來）；兩邊都畫會閃兩次
  }
  async function clear() {                               // 方式與時間一起清；只有設過才有這顆
    await store.patch(s.id, { legFrom: null, legMode: null, legMin: null, legMinOf: null, legAutoFrom: prev.id });   // legAutoFrom：自己清掉的，不要又自動填回來
    refreshInPlace(row);
  }
  // 2026-11-11 Yolin 選 A：點開後是兩欄格子，最上面一行寫「甲 → 乙 怎麼去？」；每格圖示在上、名字在下（名字一律一行，見 css）。
  // 顯示的名字（LEG_LABEL）與存進去的代號（dataset.mode）是兩件事：改名只動 LEG_LABEL，代號一律用 k。
  pick.append(h('div', { class: 'tl-leg-ttl' }, `${name(prev)} → ${name(s)} 怎麼去？`), ...opts, edit);
  reset();
  // v1.134.0（Yolin 2026-12-16：「上方走路圖示及約一小時這兩個資訊整合在一起」）：時間寫進按鈕裡（fillLegMinutes 填），不另起一行。
  // 存著的分鐘當場就寫：等 fillLegMinutes 非同步補的話，每次重畫時間都會先消失一下
  const minEl = cur ? h('span', { class: 'tl-leg-min', dataset: { from: prev.id, to: s.id, mode: cur } }, stored != null ? `約 ${fmtLegMin(stored)}` : '') : null;
  const label = cur
    ? [legArt(cur, 36), h('span', { class: 'tl-leg-lbl' }, LEG_LABEL[cur]), minEl]
    : ['怎麼去：還沒設定'];
  const btn = h('button', {
    class: 'tl-leg-btn' + (cur ? '' : ' is-unset'), type: 'button', 'aria-expanded': 'false',
    ...(cur ? { dataset: { mode: cur } } : {}),   // 和紙主題照選的方式上色（css .tl-leg-btn[data-mode]）
    'aria-label': `從「${name(prev)}」到「${name(s)}」怎麼去：${cur ? LEG_LABEL[cur] : '還沒設定'}，點一下設定`,
    onclick: () => {
      pick.hidden = !pick.hidden; btn.setAttribute('aria-expanded', String(!pick.hidden));
      if (pick.hidden && (draft !== cur || src === 'typed')) { reset(); toast('沒有儲存，維持原本的設定'); }
      if (pick.hidden && flushHere) flushHere();     // 收起來：選項開著時擋下的背景重畫補上（見 watchHere 上面）
    },
  }, ...label, h('span', { class: 'tl-leg-chev', 'aria-hidden': 'true' }, ' ▸'));
  // 分鐘數（按鈕裡的 .tl-leg-min）：存著的約略時間優先；沒有存的只在走路／開車、而且路線服務真的算出來（src 'osrm'）時才補上（fillLegMinutes）；
  // 電車、公車、船、飛機沒有班次資料——不拿開車時間冒充，就不寫分鐘。
  // v1.133.0（Yolin 2026-12-16）：站與站中間不寫「甲 → 乙」——上下兩張卡就是甲和乙。v1.134.0 起連那一行也沒有了，時間在按鈕裡。
  const row = h('li', { class: 'tl-leg', dataset: { spot: s.id, mode: cur || '' } }, btn, pick);
  return row;
}

// v1.113「約 N 分」「約 1 小時 5 分」
function fmtLegMin(v) { const hh = Math.floor(v / 60), mm = v % 60; return hh ? `${hh} 小時${mm ? ` ${mm} 分` : ''}` : `${mm} 分`; }

// v1.113 自動帶交通方式與時間（js/autolegs.js）。沒開 Google 共用的行程零請求（mapsShared 不是 true 就不載代理）。
// 出發時間：前一站預定離開的時刻（到達＋停留），沒有就用到達時刻、再沒有就用當天幾點出發；當天日期算不出來就不帶。
function departOf(t, a) {
  const iso = dayIso(t, a.day || 1);
  if (!iso) return '';
  const st = spotTimes(a);
  const m = st.startMin != null ? st.startMin + (st.stayMin || 0) : dayStartOf(t, a.day || 1);
  if (!Number.isFinite(m) || m >= 1440) return '';
  const d = new Date(`${iso}T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}
// v1.136.0（Yolin 2026-12-17：「剛開啟APP只要地圖資訊有新的查找，畫面會一直跳」）：
// 以前每查到一段就寫一次、watchHere 就整頁重畫一次（一批 8 段），畫完又接著查下一批。現在整趟查完才重畫一次：
//   · 查的期間自己寫進去的不觸發重畫（legWriting，見 watchHere）；使用者自己的動作照樣馬上重畫。
//   · 停的條件是「這一批一段都沒寫進去」（查完了、沒網路、額度到了、每分鐘太頻繁），不看還剩幾段——那幾種情況不記查過，看剩幾段會一直轉。
//   · 最後那一次重畫會再叫一次 autoLegsFor：legSkip 擋掉，不然沒網路時遮罩會再閃一次。
//   · 離開行程分頁就停（剩下的下次進來再查）。
let legBusy = false, legWriting = false, legSkip = false;
async function autoLegsFor(tripId) {
  if (legSkip) { legSkip = false; return; }
  const t = store.get(tripId);
  // 這一道與 mapsproxy.query 的 shared() 互為備援（都讀 mapsShared），單獨移除不會讓任何測試紅，移除前要確認另一道仍在
  if (!t || t.mapsShared !== true || legBusy) return;
  const todo = pairsToQuery(store.spotsOf(tripId), googlePlaceIdOf).length;
  if (!todo) return;
  const here = () => location.hash.split('?')[0] === `#/trip/${tripId}/itinerary`;
  legBusy = true;
  let cover = null, done = 0;
  const leave = () => { if (!here() && cover) cover.close(); };
  window.addEventListener('hashchange', leave);
  try {
    const mp = await (await import('../mapsproxy.js')).live();
    if (todo > 1) cover = (await import('../busycover.js')).busyCover('資料載入中');
    for (let before = -1; before !== done && here();) {
      before = done;
      await runAutoLegs(tripId, { spots: store.spotsOf(tripId), pidOf: googlePlaceIdOf,
        legs: (id, from, to, dep) => (here() ? mp.legs(id, from, to, dep) : { ok: false, reason: 'offline' }),
        patch: async (id, ch) => {
          legWriting = true;
          try { await store.patch(id, ch); } finally { legWriting = false; }
          done++;
          if (cover) cover.progress(`正在查交通時間（${Math.min(done, todo)}／${todo} 段）`);
        },
        departOf: (a) => departOf(t, a), now: (id) => store.get(id) });
    }
  } finally {
    legBusy = false;
    window.removeEventListener('hashchange', leave);
    if (cover) cover.close();
  }
  if (!done || !here()) return;
  // 使用者正開著「怎麼去」選單：先不重畫（會把選單關掉），收起來時 flushHere 補
  if (legPickOpen()) { hereDirty = true; return; }
  legSkip = true;
  await refreshInPlace();
  setTimeout(() => { legSkip = false; }, 50);      // 重畫沒走到行程分頁的話別留著，下次進來才會查
}

function legTimeline(daySpots, item) {
  const ol = h('ol', { class: 'timeline' }, ...daySpots.flatMap((s, i) => [i > 0 ? legRow(daySpots[i - 1], s, i) : null, item(s)]).filter(Boolean));
  queueMicrotask(() => { fillLegMinutes(ol, daySpots).then((mins) => fillEta(ol, daySpots, mins)).catch(() => {}); });
  return ol;
}

// 走路／開車那幾段補「約 N 分鐘」。一天一種方式一次路線矩陣（route.js 有快取與節流）；
// 降級成直線估算（src 'est'）就不寫——那是猜的。跨區長途也不寫。
// 回傳真的寫上去的那幾段：「甲 id>乙 id」→ 分鐘（跟畫面上「約 N 分」同一個取整），給 fillEta 推下一站幾點到。
// 哪幾種方式查、哪一段能寫、寫幾分：route.js 的 LEG_ROUTE_MODE／legUsable／legMinutes（行程海報用同一套，v1.89）。
async function fillLegMinutes(ol, daySpots) {
  const mins = new Map();
  let route;
  try { route = await import('../route.js'); } catch { return mins; }
  const LEG_ROUTE_MODE = route.LEG_ROUTE_MODE;
  // v1.113：存著的約略時間（第一次自動查的，或使用者改的）優先，任何方式都寫；路線服務只補沒有存的那幾段
  const byId = new Map(daySpots.map((s) => [s.id, s]));
  for (const x of ol.querySelectorAll('.tl-leg-min')) {
    const a = byId.get(x.dataset.from), b = byId.get(x.dataset.to);
    const v = a && b ? storedLegMin(a, b) : null;
    if (v == null) continue;
    x.textContent = `約 ${fmtLegMin(v)}`;
    x.title = b.legAutoFrom === a.id ? '第一次自動查的約略時間，可以在「怎麼去」裡改' : '你填的大約時間';
    x.dataset.src = 'saved';
    mins.set(`${a.id}>${b.id}`, v);
  }
  const slots = [...ol.querySelectorAll('.tl-leg-min')].filter((x) => LEG_ROUTE_MODE[x.dataset.mode] && x.dataset.src !== 'saved');
  if (!slots.length) return mins;
  const placed = daySpots.filter((s) => s.lat != null && s.lng != null);
  const at = new Map(placed.map((s, i) => [s.id, i]));
  for (const mode of new Set(slots.map((x) => LEG_ROUTE_MODE[x.dataset.mode]))) {
    const mine = slots.filter((x) => LEG_ROUTE_MODE[x.dataset.mode] === mode && at.has(x.dataset.from) && at.has(x.dataset.to));
    if (!mine.length || placed.length < 2) continue;
    let m;
    try { m = await route.travelMatrix(placed.map((s) => ({ lat: s.lat, lng: s.lng })), mode); } catch { continue; }
    if (!m || m.src !== 'osrm' || !ol.isConnected) continue;
    for (const x of mine) {
      const a = placed[at.get(x.dataset.from)], b = placed[at.get(x.dataset.to)];
      const sec = m.sec[at.get(x.dataset.from)][at.get(x.dataset.to)];
      if (!route.legUsable(a, b, sec)) continue;
      x.textContent = `約 ${route.fmtDur(sec)}`;
      x.title = mode === 'walk' ? '路線服務算的步行時間' : '路線服務算的開車時間（不含塞車）';
      mins.set(`${x.dataset.from}>${x.dataset.to}`, route.legMinutes(sec));
    }
  }
  return mins;
}

// 沒填「幾點到」的站，推得出來就在時間那一格寫「約 HH:MM 到」（規則見 spottime.js 的 etaChain）；
// 只差上一站的停留時間就推得出來的，寫一句「上一站沒設停留時間」——讓人知道是哪一塊沒填，不是壞了；
// 斷在選了鐵路／公車的那一段（沒有車程資料，legs.js 的 LEG_NO_DURATION），寫「鐵路／公車沒有車程資料…」（v1.87.1）。還沒選怎麼去的那一段留白。
// 使用者自己填了時間的站，etaChain 一律回 est:false（用他填的），這裡就不會寫——「不覆蓋」只靠那一條規則，不在這裡另擋一道
// （另擋一道的話單獨拿掉也不會有任何測試紅，§5.12）。時間那一格是每一站 li 的第一個 .tl-time（跟 daySpots 同一個順序）。
function fillEta(ol, daySpots, mins) {
  if (!ol.isConnected) return;
  const cells = [...ol.children].filter((li) => li.classList.contains('tl-item')).map((li) => li.querySelector(':scope > .tl-time'));
  if (cells.length !== daySpots.length) return;
  // 2026-12-11（SPEC §0-4）：上一站沒設停留就用推算的停留（stayForSpot，類別對照表）接著推，那一格講明是推算的；推算值不存
  // 鐵路／公車有存約略時間（v1.113）就照它推，不算「沒有車程資料」
  etaChain(daySpots, (a, b) => mins.get(`${a.id}>${b.id}`) ?? null, (a, b) => LEG_NO_DURATION.includes(legModeOf(a, b)) && !mins.has(`${a.id}>${b.id}`), (s) => stayForSpot(s)).forEach((c, i) => {
    const cell = cells[i];
    if (!cell) return;
    if (c.est && c.stayGuess) { cell.textContent = `約 ${fmtHHMM(c.arrive)} 到（上一站停留以約 ${stayText(c.stayGuess).replace('停留 ', '')}推算）`; cell.classList.add('tl-eta'); }
    else if (c.est) { cell.textContent = `約 ${fmtHHMM(c.arrive)} 到`; cell.classList.add('tl-eta'); }
    else if (c.noData) { cell.textContent = '鐵路／公車沒有車程資料，之後幾站推不出幾點到'; cell.classList.add('tl-eta-miss'); }
    else if (c.missStay) { cell.textContent = '上一站沒設停留時間，推不出幾點到'; cell.classList.add('tl-eta-miss'); }
  });
}

// v1.92.0 景點類型圖示（js/placeicon.js）：對得回景點庫的那一站畫圖示；對不上（自己打字新增的、改過名字的……）
// 照原本的表情符號，不照名字猜。圖載不到時 placeIconImg 自己換回同一個表情符號。
const spotIconSrc = (s) => placeIconForSpot(s, placeLookupSync());
// 任務頁每一站標題列最前面那一格
// v1.94.0：符號（沒有圖示、或圖載不到時用的）也從景點庫重算（placeEmojiForSpot），不看存著的 s.emoji——對不回的一律 📍
const spotEmoji = (s) => placeEmojiForSpot(s, placeLookupSync());
function spotIcon(s) {
  const src = spotIconSrc(s);
  return src ? placeIconImg(src, spotEmoji(s)) : spotEmoji(s);
}
// 行程分頁站卡的第一行：有圖示 → [圖, 空格, 名字]；沒有 → 「表情符號 名字」（v1.94.0 起符號是重算的）
function itinStopHead(s) {
  const name = s.name || '（沒有名字）';
  const src = spotIconSrc(s);
  return src ? [placeIconImg(src, spotEmoji(s)), ' ', name] : [`${spotEmoji(s)} ${name}`];
}

// 每個景點的任務清單。預設規則：**還沒完成的展開、完成的收起** —— 進來就看得到還要做什麼，
// 做完的自動讓位。使用者自己點過的展開／收合永遠優先（存 localStorage）。
function spotSection(s, tripId, focusId, hereId) {
  const quests = store.questsOf(s.id);
  const p = store.spotProgress(s.id);
  const allDone = p.total > 0 && p.done === p.total;
  const isHere = !!hereId && hereId === s.id;

  const openKey = 'tripquest.spotOpen.' + s.id;
  // 預設**只展開現在這一站**（使用者手動指定的，或第一個未完成的）。
  // 原本沒指定時是 `!allDone` —— 那會把當天所有未完成的景點通通展開，
  // 使用者實機看到的就是「第二天的全部任務都是展開的」。
  const isFocus = !!focusId && focusId === s.id;
  // 沒有焦點（全完成／旅程已結束）就全部收合。**沒有任務的地點例外**：它收合起來
  // 就只剩一行名字，「＋ 新增任務」與加照片兩個入口全被藏在裡面（v1.74 實機看到）。
  const dflt = isFocus || quests.length === 0;
  let open = dflt;
  try {
    const stored = localStorage.getItem(openKey);
    if (stored === '1') open = true;
    else if (stored === '0') open = false;
  } catch { /* noop */ }

  // 照名字猜的類別只拿來挑顏色（顏色是裝飾、不主張「這是什麼地方」，Dispatch 2026-10-27）；
  // 寫成字的只有可信類別（trustedTheme：從景點庫重算，不看存著的 s.theme——存著的也是猜的，2026-10-27 查到）
  const tk = s.theme || themeForSpot(s);
  const tm = themeMeta(tk);
  const trusted = trustedTheme(s, placeLookupSync()).key;
  const shown = trusted ? themeMeta(trusted) : null;
  // 幾點到寫在這張卡正上方（時間軸的 .tl-time），卡片裡只補停留多久。v1.146.0 之前兩邊都寫幾點，
  // 站名那一欄只有一百多 px，「🕘 09:00 停留 1 小時」一般手機寬就被截成「🕘 09:00 停留 …」——真正沒寫過的那半句看不到
  const { startTime, stayMin } = spotTimes(s);
  const when = startTime && stayMin ? stayText(stayMin) : '';
  const chev = h('span', { class: 'qc-chev' }, open ? '▾' : '▸');
  const sec = h('section', {
    class: 'qcollapse' + (open ? ' open' : '') + (isHere ? ' is-here' : ''),
    dataset: { spot: s.id },
    style: `--theme-accent:${tm.poster.accent}`,
  },
    h('div', { class: 'qc-head' },
      h('button', {
        class: 'qc-toggle', 'aria-expanded': String(open),
        onclick: () => {
          const nowOpen = !sec.classList.contains('open');
          sec.classList.toggle('open', nowOpen);
          chev.textContent = nowOpen ? '▾' : '▸';
          try { localStorage.setItem(openKey, nowOpen ? '1' : '0'); } catch { /* noop */ }
        },
      },
        h('span', { class: 'qc-emoji' }, spotIcon(s)),
        h('span', { class: 'qc-name' }, s.name,
          isHere ? h('span', { class: 'qc-here' }, '📍 現在這一站') : null,
          // 有填停留、或對得上景點庫的類別才有這一行；都沒有就整行不放
          (when || shown) ? h('span', { class: 'qc-theme' },
            when ? when + (shown ? ' · ' : '') : '',
            shown ? shown.emoji + ' ' + shown.label : '') : null,
          // 使用者自己標的（不是猜的）：只在 === true 時顯示，沒標就什麼都不寫
          (s.important === true || s.booked === true) ? h('span', { class: 'qc-tags' },
            s.important === true ? h('span', { class: 'qc-tag tag-important' }, '⭐ 重要') : null,
            s.booked === true ? h('span', { class: 'qc-tag tag-booked' }, '✅ 訂好位') : null) : null),
        // 進度與箭頭包成一組：一列放不下時整組折到第二行，不會只掉一個箭頭在左下角
        h('span', { class: 'qc-side' },
          h('span', {
            class: 'qc-prog' + (allDone ? ' done' : (p.done ? ' part' : '')),
          }, p.total ? (allDone ? '✓ 完成' : `${p.done}/${p.total}`) : '—'),
          chev),
      ),
      spotMapButton(s),
      // 這裡本來有一顆「編輯」，但它會把長輩帶到景點頁 —— 而拍照按鈕在那裡，
      // 於是「編輯」看起來就成了加照片的入口。拍照按鈕現在直接在任務卡上，
      // 景點的改名 / 刪除 / 改任務都集中到「調整每天的行程」。
    ),
    h('div', { class: 'qc-body' }, h('div', { class: 'qc-inner' },
      ...quests.map((q) => questLine(q, s, tk)),
      spotAddRow(s, tripId, quests.length))),
  );
  return sec;
}

async function ensurePhotoQuest(s) {
  const id = photoQuestId(s.id);
  if (store.get(id)) return store.get(id);
  const rec = {
    id, type: 'quest', tripId: s.tripId, spotId: s.id,
    title: `${s.name} 的照片`, hint: '', kind: 'thing', source: 'photo',
    order: store.questsOf(s.id).length, refImage: null,
  };
  await store.put(rec);
  return rec;
}

// 任務列最後（沒有任務時就是整個內容）的兩個入口。
// 以前要新增一個任務得走五步：行程頁 →「調整每天的行程」→ 展開景點 →「✏️ 任務」→「＋ 新增任務」。
// 沒有任務的地點更麻煩：上傳鈕只畫在任務列上，所以它連放照片的地方都沒有。
// 加照片的兩顆只給**沒有任務**的地點：有任務的地點每一列自己就有拍照／從相簿選
// （那是先前定下來不能退讓的一條：加照片要一眼看到、一次點到），再放一組只會把
// 卡片變高 —— 實測一個五個任務的景點會從 657px 變成 719px，densitytest 的門檻是 700。
function spotAddRow(s, tripId, questCount) {
  // v1.146.0：沒有任務時不再多加一個叫 empty 的 class——那是整頁空狀態的樣式（上下各留 44px、左右 20px），
  // 撞名讓這種站卡上下各空一大塊、兩顆照片鈕也被擠成上下排
  return h('div', { class: 'qline-add' },
    h('button', {
      class: 'btn btn-soft btn-sm', onclick: async () => {
        const { addQuestDialog } = await import('./plan.js');
        if (await addQuestDialog(tripId, s.id)) refreshPage();
      },
    }, '＋ 新增任務'),
    // 「重要／訂好位」的切換鈕在景點設定頁（2026-11-09 Yolin 選 A）：放這裡卡片超過 densitytest 的 700px；
    // 標好的標籤照樣顯示在這張卡的站名下面。
    // 為什麼還沒有題（v1.136.0）：paintAutoNotes 填，沒有話要說就不佔位置
    questCount ? null : h('p', { class: 'form-hint autoq-note', hidden: true, dataset: { spot: s.id } }),
    // 照片仍然掛在任務底下：第一次選照片時才把中性的照片任務建起來（ensureQuest）
    questCount ? null : addPhotoButtons(tripId, photoQuestId(s.id), {
      compact: true,
      ensureQuest: () => ensurePhotoQuest(s),
      onDone: slideOnDone(tripId),
    }),
  );
}

async function paintAutoNotes(tripId, root = document) {
  const els = [...root.querySelectorAll('.autoq-note')];
  if (!els.length) return;
  const want = new Set(autoQuestTargets(tripId).map((s) => s.id));
  const text = await autoQuestNote(tripId);
  for (const el of els) {
    el.textContent = want.has(el.dataset.spot) ? text : '';
    el.hidden = !el.textContent;
  }
}
window.addEventListener('tq-autoquest', (e) => {
  const { tripId, wrote } = e.detail;
  if (!onTripPage(tripId)) return;
  if (!wrote) paintAutoNotes(tripId).catch(() => {});
  else if (legPickOpen()) hereDirty = true;
  else refreshInPlace();
});

// 同步進來的東西要自己出現在畫面上，不用使用者重開 App。
// 原本只看「現在這一站」與 claim 數，所以旅伴新增的景點、改的名字、新照片
// 都不會讓這頁重畫（實機回報「一直沒更新」的一半原因）。改成看一份輕量的
// 內容簽章：同步每次拉取都會 emit，簽章沒變就不重畫（避免整頁狂重繪）。
let hereWatch = null;
// 補圖（enrich.js）寫回景點與任務的欄位。這幾個改了**不整頁重畫**：補好的那一張由 startEnrich 的 onProgress
// 叫 repaintQuestPhoto 只換那一張（同步過來、本機沒圖的，也是 startEnrich 去抓、同一條路換上）。
// 2026-12-09 實機回報：剛建好行程時畫面一直跳——補圖每寫回一個景點就推高 updatedAt → 下面的簽章變了 → 整頁重畫
// （實測建好後 30 秒內重畫 5 次），展開的任務卡、捲動位置跟著被重設。清單照 enrich.js 每一個 store.patch 列的；
// blurb、wikiExtract 這一頁不顯示；從維基順便補到的位置另外算（wikiPosSig）。
// v1.146.0：底線開頭的（_f 合併時間戳、補圖的 _enriched／_enrichV／_noHero）是內部記號、畫面都不顯示，一律不算——
// 原本一個一個列名字，漏了 _enriched，補圖每寫完一站還是整頁重畫（量到剛匯入 12 秒內任務頁換 5 次、主頁 13 次）。
const ENRICH_ONLY_FIELDS = new Set(['heroHash', 'heroAttr', 'heroUrl', 'heroSource', 'heroPool',
  'refHash', 'refAttr', 'refUrl', 'refGeneric', 'blurb', 'wikiExtract', 'updatedAt', 'deviceId']);
const POS_FIELDS = new Set(['lat', 'lng', 'geoSrc']);
const wikiPos = (r) => r.lat != null && r.geoSrc === 'wiki';
function contentSig(r) {
  const noPos = r.lat == null || wikiPos(r);
  let s = '';
  for (const k of Object.keys(r).sort()) if (k[0] !== '_' && !ENRICH_ONLY_FIELDS.has(k) && !(noPos && POS_FIELDS.has(k))) s += k + '=' + JSON.stringify(r[k]) + ';';
  return s;
}
// 補圖順便從維基補到的位置放在簽章最後一段：這支手機正在補的時候先攢著，不每補到一站就整頁重畫一次（見 watchHere）
const SIG_POS = '\n#pos\n';
const wikiPosSig = (tripId) => store.spotsOf(tripId).filter(wikiPos).map((s) => [s.id, s.lat, s.lng].join(',')).join(';');
const onlyPosDiffers = (a, b) => a !== b && a.split(SIG_POS)[0] === b.split(SIG_POS)[0];
// 只看補圖欄位的那一半：簽章不變、但某個景點／任務的圖欄位變了（旅伴同步進來、或不是這支手機的 startEnrich 寫的）
// → 只換那幾張圖（repaintQuestPhoto），不整頁重畫。不然扣掉補圖欄位之後，同步進來的圖要離開再進來才看得到。
const PHOTO_FIELDS = ['heroHash', 'heroUrl', 'heroPool', '_noHero', 'refHash', 'refUrl', 'refGeneric'];
function photoSigs(tripId) {
  const m = new Map();
  for (const r of store.exportRecords()) {
    if (r.tripId !== tripId || (r.type !== 'spot' && r.type !== 'quest')) continue;
    m.set(r.id, r.type + ':' + PHOTO_FIELDS.map((k) => JSON.stringify(r[k] ?? null)).join(','));
  }
  return m;
}
function repaintChangedPhotos(prev, now) {
  for (const [id, v] of now) {
    if (prev.get(id) === v) continue;
    if (v.startsWith('spot:')) for (const q of store.questsOf(id)) repaintQuestPhoto(q.id);
    else repaintQuestPhoto(id);
  }
}
function tripSignature(tripId) {
  const t = store.get(tripId);
  if (!t) return '';
  const recs = store.exportRecords();
  let claims = 0, maxUp = 0;
  const content = [contentSig(t)];
  for (const r of recs) {
    if (r.tripId !== tripId) continue;
    if (r.type === 'memberClaim') claims++;
    // 景點與任務看內容（扣掉補圖欄位）；其他記錄（照片、讚、留言…）照舊看 updatedAt
    if (r.type === 'spot' || r.type === 'quest') { content.push(r.id + ':' + contentSig(r)); continue; }
    if (r.updatedAt > maxUp) maxUp = r.updatedAt;
  }
  const spots = store.spotsOf(tripId);
  const quests = store.questsOfTrip(tripId);
  return [store.getHereSpot(tripId) || '', claims, spots.length, quests.length,
    store.submissionsOfTrip(tripId).length, store.membersOf(t.groupId).length, maxUp, content.join('\n')].join('|') + SIG_POS + wikiPosSig(tripId);
}
// 「還在行程頁本身嗎？」—— 白名單，不是黑名單。
//
// v1.73.6：以前是列出「哪些子頁不要重畫」（spot|plan|poster|weather|people|
// expenses|memories）。那份清單漏了 album，於是在相簿／影片頁選一首配樂
// （store.patch 會 bump trip.updatedAt，正好在 tripSignature 的 maxUp 裡）
// 就會讓行程頁把相簿頁整個畫掉 —— 使用者看到的是「按了音樂就跳回任務頁」。
// 線上逐頁實測，同樣中招的有 7 個：settings / album / findspot / sos /
// nearby / badges / recap。
//
// 黑名單在這裡註定會漏：每加一個子頁就要記得回來補一行，而漏掉的後果是
// 「使用者在那一頁做任何會寫入的事，畫面就被抽掉」。改成問一個不會漏的問題：
// **網址是不是正好就是行程頁本身**（後面沒有東西）。新增子頁不必再回來改。
// 2026-11-13 白名單多一頁：「行程」分頁（itinerary()）。它也畫整趟的資料（航班、住宿、待買、每天的行程），
// 旅伴同步進來要跟著更新；兩頁共用同一個訂閱（watchHere），在兩頁之間切換不退訂，重畫的是當下那一頁。
// v1.84.0 再多一頁：主頁（tripHome）。新旅伴、換了現在這一站、新照片都要跟著更新。
function onTripPage(tripId) {
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0].replace(/\/+$/, '');
  return path === `/trip/${tripId}` || path === `/trip/${tripId}/itinerary` || path === `/trip/${tripId}/home`;
}

// 使用者正打開「怎麼去」的選項時，背景來的變動先不整頁重畫（2026-11-11 守夜）。
// 補維基圖片會 store.patch 站點的 heroHash／heroAttr／heroPool（真資料欄位，會推高 updatedAt）→ 上面的簽章變了
// → 整頁重畫，剛點開的選項就被收起來；旅伴同步進來、AI 文案回來也一樣。legviewtest 原樣跑 6 次被這個打斷 5 次，
// 真的使用者也會撞到：剛點開，背景一來就收起來。
// 選項收起來時（再點一次那一列）補做一次；選了某一種的話 save() 自己會重畫，那一次就帶到最新的。
// 只擋「選項開著」這一種：其他會被重畫打斷的操作（例：展開的任務卡）沒有實際回報，這次不擴大。
// v1.87.0 起「怎麼去」只在行程分頁；行程分頁的簽章（itinSignature）本來就不含補圖那幾個欄位，
// 所以現在會撞到這裡的是旅伴同步進來改了行程（名字、順序、時間、怎麼去）——legviewtest 第七段照這一種造情境。
// 只認看得到的：沒收起來就換到別天，藏著的那一個不算（以前會讓旅伴的更新一直出不來）
function legPickOpen() { return [...document.querySelectorAll('.tl-leg-pick:not([hidden])')].some((e) => e.getClientRects().length); }
let hereDirty = false;     // 選項開著時，有東西想重畫（簽章以外的來源，例：AI 文案回來）
let flushHere = null;      // 選項收起來、補圖補完時叫它：剛才擋下的重畫補上

// 剛匯入的行程一站一站補圖，順便補到的位置會讓路線、天氣條、帶路跟著變，要重畫；但不必每補到一站就畫一次
const POS_WAIT_MS = 10000;
let posTimer = 0;

function watchHere(tripId, sig = tripSignature) {
  if (hereWatch) { hereWatch(); hereWatch = null; }
  clearTimeout(posTimer); posTimer = 0;
  let last = sig(tripId);
  let lastPhotos = photoSigs(tripId);
  hereDirty = false;                                 // 這一次畫的就是最新的
  const check = (due = false) => {
    if (!onTripPage(tripId)) return;
    const now = sig(tripId);
    const photos = photoSigs(tripId);
    if (legWriting) { last = now; return; }          // 自動查交通時間寫進去的：查完會一次重畫（autoLegsFor）
    if (aiWriting()) { last = now; return; }         // AI 在背景寫進去的：一批寫完會一次重畫（tq-autoquest、warmTripContent 之後）
    if (now === last && !hereDirty) { repaintChangedPhotos(lastPhotos, photos); lastPhotos = photos; return; }
    // 這支手機還在補圖、變的只有順便補到的位置：先攢著，每 10 秒最多重畫一次；補完再畫最後一次（startEnrich 的 finally）
    if (!due && !hereDirty && enriching === tripId && onlyPosDiffers(now, last)) {
      repaintChangedPhotos(lastPhotos, photos); lastPhotos = photos;
      posTimer = posTimer || setTimeout(() => { posTimer = 0; check(true); }, POS_WAIT_MS);
      return;
    }
    lastPhotos = photos;
    if (legPickOpen()) { hereDirty = true; return; }  // 先不重畫、last 不動；收起來時 flushHere 再看一次
    last = now;
    hereDirty = false;
    refreshInPlace();
  };
  hereWatch = store.subscribe(() => check());
  flushHere = check;
  // 而且離開就退訂 —— 光靠上面那道守衛，訂閱會一直掛著（plan.js 與 sos.js
  // 都有做這件事，只有這裡沒有）。守衛是第二道防線，不是唯一那道。
  const off = () => {
    if (onTripPage(tripId)) return;                 // 只是換了 query／同一頁的話不退
    if (hereWatch) { hereWatch(); hereWatch = null; }
    clearTimeout(posTimer); posTimer = 0;
    flushHere = null;
    window.removeEventListener('hashchange', off);
  };
  window.addEventListener('hashchange', off);
}

// ---------- 旅伴：誰真的加入了（v1.57.3）----------
// 資料依據：memberClaim（append-only、會同步）＝某台裝置認領了某個成員。
//   有 claim ＝ 真的有人用這個名字在用 App（取最早的 claimedAt 當「加入時間」）；
//   沒有 claim ＝ 名字被列出來但還沒有人認領 —— 顯示「還沒加入」。
//   限制：建立者自己也要選過一次「這是誰的手機」才算（第一次拍照/按讚時會問）。
function crewInfo(tripId, t) {
  const recs = store.exportRecords();
  const claims = recs.filter((r) => r.type === 'memberClaim' && r.tripId === tripId);
  const subs = store.submissionsOfTrip(tripId);
  const members = store.membersOf(t.groupId);
  return members.map((m) => {
    const mine = claims.filter((c) => c.memberId === m.id);
    const joinedAt = mine.length ? Math.min(...mine.map((c) => c.claimedAt || Infinity)) : null;
    const shot = subs.filter((s) => shooterOf(s) === m.id);
    let lastAt = Math.max(0, ...mine.map((c) => c.claimedAt || 0),
      ...shot.map((s) => s.takenAt || s.createdAt || 0),
      ...recs.filter((r) => (r.type === 'reaction' || r.type === 'comment') && r.actorId === m.id && r.tripId === tripId)
        .map((r) => r.createdAt || 0),
      // v1.76.0 的讚是一筆會被改的 like（換表情、收回），最後活動時間看 updatedAt
      ...recs.filter((r) => r.type === 'like' && r.actorId === m.id && r.tripId === tripId).map((r) => r.updatedAt || r.createdAt || 0));
    return { m, joined: !!mine.length, joinedAt: Number.isFinite(joinedAt) ? joinedAt : null,
      devices: mine.length, photos: shot.length, lastAt: lastAt || null,
      isNew: !!mine.length && Date.now() - joinedAt < 24 * 3600000 };
  });
}
const fmtDT = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function fmtAgo(ts) {
  const s = (Date.now() - ts) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} 分鐘前`;
  if (s < 86400) return `${Math.round(s / 3600)} 小時前`;
  return `${Math.round(s / 86400)} 天前`;
}
// 一位旅伴的頭像：還沒加入的是虛線圈（ghost），24 小時內剛加入的掛一個「新」
function crewAvatar(x) {
  const a = avatar(x.m.displayName, hashHue(x.m.id));
  if (!x.joined) a.classList.add('ghost');
  return h('span', { class: 'crew-wrap' }, a, x.isNew ? h('span', { class: 'crew-new' }, '新') : null);
}
// v1.87.0 旅伴列從主頁搬進旅程設定的名單最上面（Yolin 看 v1.86.0 實機）：頭像一排＋「N/M 位已加入」，點了開加入紀錄（openCrew）。
// 字與規則跟主頁那一列一樣（crewInfo：選過「這是誰的手機」才算加入）。
// after：加入紀錄關掉之後（裡面可以按「立刻檢查有沒有新的旅伴」）把名單重畫，剛同步進來的加入狀態才看得到
function crewSummary(tripId, t, after) {
  const info = crewInfo(tripId, t);
  return h('button', { class: 'crew-btn', type: 'button', 'aria-label': `${info.filter((x) => x.joined).length}/${info.length} 位已加入，看加入紀錄`,
    onclick: async () => { await openCrew(tripId, t); if (after) after(); } },
    h('div', { class: 'avatars' }, ...info.map(crewAvatar)),
    h('span', { class: 'crew-label' }, `${info.filter((x) => x.joined).length}/${info.length} 位已加入 ›`),
  );
}
async function openCrew(tripId, t) {
  const { modal } = await import('../ui.js');
  const info = crewInfo(tripId, t).sort((a, b) => (b.joined - a.joined) || (a.joinedAt || 0) - (b.joinedAt || 0));
  const anyPending = info.some((x) => !x.joined);
  let close = null;
  const v = await modal({
    expose: (fn) => { close = fn; },
    title: '👥 旅伴',
    closeX: true,
    body: h('div', {},
      ...info.map((x) => h('div', { class: 'crew-row' },
        crewAvatar(x),
        h('div', { class: 'cr-main' },
          h('div', { class: 'cr-name' }, x.m.displayName),
          x.joined
            ? h('div', { class: 'cr-line ok' }, `✓ ${fmtDT(x.joinedAt)} 加入${x.devices > 1 ? `（${x.devices} 台裝置）` : ''}`)
            : h('div', { class: 'cr-line' }, '⏳ 還沒加入 — 把邀請連結傳給他就能加入'),
          x.joined ? h('div', { class: 'cr-line' },
            `拍了 ${x.photos} 張` + (x.lastAt ? ` · 最後活動 ${fmtAgo(x.lastAt)}` : '')) : null,
        ),
      )),
      h('p', { class: 'form-hint', style: 'margin-top:10px' },
        '「加入」以選過「這是誰的手機」為準 —— 名字被列出來但還沒點過自己名字的人，會顯示還沒加入。'
        + '手機沒有推播，所以旅伴的動作是每 20 秒去問一次伺服器；剛加入的人可能要等一下才出現。'),
      h('button', {
        class: 'btn btn-soft btn-block', style: 'margin-top:8px',
        onclick: async (e) => {
          const b = e.currentTarget; b.disabled = true; b.textContent = '更新中…';
          try { await (await import('../outbox.js')).refreshNow(); } finally { close && close('refresh'); }
        },
      }, '🔄 立刻檢查有沒有新的旅伴'),
    ),
    actions: [
      // 「還沒加入——把邀請連結傳給他」不能是一句沒有按鈕的話
      ...(anyPending ? [{ label: '🔗 分享邀請連結', value: 'share', primary: true }] : []),
      { label: '知道了', value: true },
    ],
  });
  if (v === 'share') doShare(tripId);
  if (v === 'refresh') { await openCrew(tripId, t); }        // 更新完直接把清單重開，看得到新結果
}
// 有人新加入 → 一次性橫幅（本機記住看過哪些 claim；claim 會同步，所以旅伴的手機也會看到）
function joinBanner(tripId, members) {
  const key = 'tripquest.claimseen.' + tripId;
  const claims = store.exportRecords().filter((r) => r.type === 'memberClaim' && r.tripId === tripId);
  let seen = null;
  try { seen = JSON.parse(localStorage.getItem(key) || 'null'); } catch { seen = null; }
  const save = () => { try { localStorage.setItem(key, JSON.stringify(claims.map((c) => c.id))); } catch { /* noop */ } };
  if (!Array.isArray(seen)) { save(); return null; }   // 第一次看這頁：全部記為已看，不對歷史轟炸
  const fresh = claims.filter((c) => !seen.includes(c.id) && c.deviceId !== deviceId());
  if (!fresh.length) { save(); return null; }
  const names = [...new Set(fresh.map((c) => store.getRaw(c.memberId)?.displayName).filter(Boolean))];
  if (!names.length) { save(); return null; }
  const el = h('div', { class: 'join-banner' },
    h('span', {}, `🎉 ${names.join('、')} 加入了旅程`),
    h('button', { class: 'jb-x', 'aria-label': '知道了', onclick: () => { save(); el.remove(); } }, '✕'),
  );
  // 背景同步會觸發重繪 —— 不能「顯示即算看過」，不然橫幅幾秒就消失。
  // 按 ✕ 或停留 8 秒才算；重繪期間 seen 還沒存 → 橫幅繼續在。
  setTimeout(save, 8000);
  return el;
}

// ---------- 剛加入的第一分鐘（v1.57）----------
// 歡迎卡只出現一次（加入時 share.js 立旗）；同步進度列只在還有待抓照片時出現，
// 每 1.5 秒問一次 outbox，抓完變「已是最新」再淡出。
function welcomeCard(tripId) {
  const key = 'tripquest.welcome.' + tripId;
  let on = false;
  try { on = localStorage.getItem(key) === '1'; } catch { /* noop */ }
  if (!on) return null;
  const card = h('div', { class: 'welcome-card' },
    h('div', {},
      h('div', { class: 'wc-t' }, '👋 歡迎加入！拍照任務這樣玩'),
      h('div', { class: 'wc-p' }, '點下面的景點 → 看任務 → 按 📷 拍一張。大家的照片會自動同步到「📸 照片」。')),
    h('button', { class: 'wc-x', 'aria-label': '知道了', onclick: () => { try { localStorage.removeItem(key); } catch { /* noop */ } card.remove(); } }, '✕'),
  );
  return card;
}
function syncBanner(tripId, t) {
  const group = store.getRaw(t.groupId);
  if (!group || !group.syncSecret) return null;
  const line = h('span', {}, '正在接收照片…');
  const el = h('div', { class: 'sync-banner', hidden: true }, busyIco('upload', 28), line);
  let shown = false, timer = 0;
  let idle = 0;
  const tick = async () => {
    if (!document.body.contains(el) && shown) { clearInterval(timer); return; }
    let n = 0, st = null;
    try {
      const o = await import('../outbox.js');
      st = await o.syncStatus(tripId);
      n = st.missing + st.uploads;
      // 缺縮圖但沒有在同步 → 主動拉一次（剛加入、或上次被切到背景中斷）；連續三次沒進展就不再催
      if (st.missing > 0 && !st.draining && idle < 3) { idle++; o.drain().catch(() => {}); }
    } catch { n = 0; }
    // 有東西是「再也送不出去」的 → 不能繼續顯示「正在上傳」（那會永遠轉下去）。
    // 這是使用者唯一會看到這件事的地方，所以要說原因，也要說他該做什麼（v1.73.1）。
    if (st && st.dead && !n) {
      clearInterval(timer);
      el.hidden = false; shown = true;
      el.classList.add('done'); el.querySelector('.busy-ico')?.remove();
      line.textContent = st.deadBlobs
        ? `⚠️ 有 ${st.deadBlobs} 張照片傳不出去（${st.deadWhy}）—— 這幾張只存在這支手機，移除旅程前請先「匯出完整備份」`
        : `⚠️ 這趟的資料傳不出去（${st.deadWhy}）—— 旅伴看不到你這邊的更新`;
      return;
    }
    if (n > 0) { el.hidden = false; shown = true; line.textContent = st && st.uploads && !st.missing ? `正在上傳照片… 還有 ${st.uploads} 張` : `正在接收照片… 還有 ${n} 張`; }
    else if (shown) {
      clearInterval(timer);
      el.classList.add('done'); el.querySelector('.busy-ico')?.remove(); line.textContent = '✓ 照片都到齊了';
      setTimeout(() => el.remove(), 2500);
      store.notifyExternalChange();
    } else { clearInterval(timer); el.remove(); }
  };
  tick(); timer = setInterval(tick, 1500);
  return el;
}

// ---------- 背景補示意圖 ----------
// 舊行程（v1.25 以前建立的）不用做任何事：`needsEnrich()` 看的是每個景點的 `_enrichV`，
// 舊資料沒有這個欄位就算 0，所以下次打開行程頁自然會補。使用者什麼都不用設定。
let enriching = null;

function startEnrich(tripId) {
  if (enriching === tripId) return;              // 同一趟不要同時跑兩份
  if (!navigator.onLine) {
    // 沒網路就安靜等著，連上再補（一次性，別累積一堆 listener）
    const onBack = () => {
      window.removeEventListener('online', onBack);
      if (location.hash.includes(`/trip/${tripId}`)) startEnrich(tripId);
    };
    window.addEventListener('online', onBack);
    return;
  }
  enriching = tripId;
  enrichTrip(tripId, {
    onProgress: ({ type, id }) => {
      if (!location.hash.includes(`/trip/${tripId}`)) return;
      if (type === 'spot') for (const q of store.questsOf(id)) repaintQuestPhoto(q.id);
      else repaintQuestPhoto(id);
    },
  }).catch(() => {}).finally(() => { enriching = null; if (flushHere) flushHere(); });   // 攢著沒畫的位置補上
}

// 只換那一張卡的圖，不動其他 DOM
function repaintQuestPhoto(questId) {
  // 一個任務現在有兩個圖面：收合列的小縮圖，以及展開後的大圖（可能還沒建）
  const els = document.querySelectorAll(`.qref[data-q="${CSS.escape(questId)}"]`);
  if (!els.length) return;
  const q = store.getRaw(questId);
  if (!q) return;
  const sp = store.getRaw(q.spotId);
  const subs = store.submissionsOf(questId);
  const pick = refImageFor(q, sp, subs[0] && (subs[0].thumbHash || subs[0].photoHash));
  for (const el of els) {
    el.querySelector('.img-credit')?.remove();
    el.classList.remove('is-placeholder', 'has-img');
    el.style.backgroundImage = '';
    paintRef(el, pick, sp ? (sp.theme || themeForSpot(sp)) : 'journey', q.spotId,
      { credit: !el.classList.contains('qline-thumb') });
  }
}

// 把示意圖畫上去。抓不到圖（或 blob 被清掉）一律用主題色塊，不留一塊空白。
export function paintRef(el, pick, themeKey, seed, { credit = true } = {}) {
  const placeholder = () => {
    el.style.backgroundImage = `url("${themePlaceholder(themeKey, seed)}")`;
    el.classList.add('is-placeholder');
    el.classList.remove('has-img');
    el.querySelector('.img-credit')?.remove();     // 沒有圖就不能留著別人的授權標示
  };
  if (!pick) { placeholder(); return; }
  el.classList.add('has-img');
  blobURL(pick.hash).then((u) => {
    if (!u) { placeholder(); return; }             // 同步過來但本機還沒抓到圖
    el.style.backgroundImage = `url("${u}")`;
    // 出處等圖真的出現才標。先標的話，圖載不出來時就會變成
    // 「大大的 emoji ＋ 別人的姓名授權」，看起來像那個 emoji 是他的作品。
    // 縮圖只有 56px，標上授權只會變成一團看不清的字壓在圖上。
    // 展開後的大圖仍然會標，出處不會消失。
    if (pick.own || !credit) return;
    const line = creditLine(pick.attr, pick.generic);
    if (line && !el.querySelector('.img-credit')) el.append(h('span', { class: 'img-credit' }, line));
  }).catch(placeholder);
}

// 地圖入口從「整寬一顆大按鈕」縮成標題列右邊的小圖示。
// 每個景點省下約 64px；一趟 30 個景點就是 1900px 的滑動距離。
// 觸控區仍然 48×48，而且有 aria-label —— 縮的是留白，不是可用性。
function spotMapButton(s) {
  const url = mapsSearchUrl(s);
  if (!url) return null;
  return h('a', {
    class: 'qc-map', href: url, target: '_blank', rel: 'noopener',
    'aria-label': `導航到「${s.name}」`, title: `導航到「${s.name}」`,
    onclick: (e) => e.stopPropagation(),
  }, h('span', { class: 'qc-map-ic' }, uiIcon('map', 18)), h('span', { class: 'qc-map-t' }, '導航'));
}

// 任務列：收合是一列（約 88px），點一下才展開大圖與說明。
//
// 之前每張卡固定 414px（大圖 340 ＋ 說明 ＋ 兩顆按鈕），一個螢幕只放得下 1.7 張，
// 一個五個任務的景點就要滑 2300px。使用者實機回報「景點一多要滑很久」。
//
// 收合時**照樣可以直接加照片** —— 右邊那兩顆就是拍照與從相簿選，各自一下就到，
// 不必先展開。這是先前定下來、不能退讓的一條：加照片要一眼看到、一次點到。
// 展開的內容是第一次打開時才建，30 個任務不會在進頁面時就抓 30 張大圖。
function questLine(q, spot, themeKey) {
  const done = store.isQuestDone(q.id);
  const subs = store.submissionsOf(q.id);
  const km = KIND_META[q.kind] || KIND_META.thing;
  // 任務列只標「我按過」、不放數字（Yolin 2026-11-10 第 4 題）：一列可能有好幾張照片，加總的數字容易被讀錯
  const meId = activeMemberId(q.tripId);
  const iLiked = !!meId && subs.some((s) => store.likesOf(s.id, meId).mine);
  const refPick = () => refImageFor(q, spot, subs[0] && (subs[0].thumbHash || subs[0].photoHash));

  // 完成的任務，縮圖就是他自己拍的那張（refImageFor 本來就優先用投稿）
  const thumb = h('div', { class: 'qline-thumb qref', dataset: { q: q.id } },
    h('span', { class: 'qline-emoji' }, km.icon));
  paintRef(thumb, refPick(), themeKey, spot.id, { credit: false });

  const more = h('div', { class: 'qline-more' });
  let built = false;

  const buildMore = () => {
    const photo = h('div', { class: 'qline-photo qref', dataset: { q: q.id } },
      h('span', { class: 'qbig-emoji' }, km.icon),
      done ? h('span', { class: 'qbig-check' }, '✓') : null);
    paintRef(photo, refPick(), themeKey, spot.id);
    // 0fr/1fr 這個收合手法要求**只有一個子元素**：grid-template-rows: 0fr 只定義
    // 一列，多出來的子元素會掉進隱含列（auto），收合之後照樣佔高度、內容漏出來。
    // 所以大圖與說明要包在同一層裡。
    more.append(h('div', { class: 'qline-inner' },
      photo,
      h('div', { class: 'qline-detail' },
        q.hint ? h('p', { class: 'qline-hint' }, q.hint) : null,
        h('div', { class: 'qline-tags' },
          h('span', { class: 'tag' }, km.label),
          iLiked ? h('span', { class: 'qline-likes' }, '❤️ 我按過') : null,
          subs.length ? h('button', {
            class: 'qline-link', onclick: () => navigate(`/quest/${q.id}`),
          }, `看照片（${subs.length} 張）`) : null,
        ),
        addPhotoButtons(q.tripId, q.id, { compact: true, onDone: slideOnDone(q.tripId) }),
      ),
    ));
  };

  const row = h('div', { class: 'qline' + (done ? ' done' : ''), dataset: { quest: q.id } });

  const head = h('button', {
    class: 'qline-head', 'aria-expanded': 'false',
    onclick: () => {
      const nowOpen = !row.classList.contains('open');
      // 同一時間只展開一個 —— 不然展開兩三個之後又回到「要滑很久」
      for (const other of document.querySelectorAll('.qline.open')) {
        if (other === row) continue;
        other.classList.remove('open');
        other.querySelector('.qline-head')?.setAttribute('aria-expanded', 'false');
      }
      if (nowOpen && !built) { built = true; buildMore(); }
      row.classList.toggle('open', nowOpen);
      head.setAttribute('aria-expanded', String(nowOpen));
      if (nowOpen) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    },
  },
    thumb,
    h('span', { class: 'qline-main' },
      h('span', { class: 'qline-title' }, q.title,
        null),   // 「AI 出題」的 ✨ 標示已依使用者要求移除
      h('span', { class: 'qline-sub' },
        // 「1 張」包成不斷行的一段：qty 用的是不換行空白，但 .qline-sub 有 overflow-wrap:anywhere，
        // 擠的時候照樣會在「1」與「張」之間斷開（layouttest bad-wrap，320px 大字）
        ...(done ? ['✓ 已完成　', h('span', { class: 'qline-qty' }, qty(subs.length, '張'))] : ['還沒拍']),
        iLiked ? '　❤️' : ''),
    ),
    h('span', { class: 'qline-chev' }, '▸'),
  );

  row.append(
    head,
    // 完成與否，右邊都是同樣位置、同樣的兩顆圖示鈕。
    // 之前完成的列改成一個綠色打勾，等於完成前後的操作方式不一樣 ——
    // 想再拍一張的人會在原本的位置找不到東西。
    // 完成狀態改由縮圖（換成他自己拍的那張）與列上的「✓ 已完成」表示。
    h('div', { class: 'qline-act' },
      addPhotoButtons(q.tripId, q.id, { icons: true, onDone: slideOnDone(q.tripId) })),
    more,
  );
  return row;
}

// 從這台裝置移除旅程（v1.62，三代理 3:0）。
//
// 之前這裡是「同步刪除」：任何一位成員按下去，全家的行程與照片一起消失，
// 連建立者都救不回來（使用者實機回報）。現在只清這台裝置，伺服器與旅伴不受影響。
// 全群組刪除這一版**不提供**——沒有帳號系統，「建立者」只能靠可被覆寫的本機欄位
// 判斷，撐不起「把全家資料一次清掉」這種權限。
async function removeTrip(tripId, t) {
  const store2 = store;
  const g = store2.getRaw(t.groupId);
  const outbox = await import('../outbox.js');
  const { syncEnabled } = await import('../sync.js');
  const shared = !!(g && g.syncSecret) && syncEnabled();

  // 還沒送出去的照片只有這台有 —— 移除等於全家一起失去，先擋下來
  const pending = await outbox.pendingOf(t.groupId);
  // 永久失敗的上傳以前完全不擋（pendingOf 排除了 dead）—— 那些照片只存在這台手機，
  // 移除就是硬刪、永久消失。但叫他「等上傳跑完」是一個他永遠做不到的指示，
  // 所以這一支要講真話、給一條真的走得通的路（v1.73.1）。
  if (pending.dead) {
    const go = await modal({
      title: '有照片一直傳不出去',
      body: h('div', {},
        h('p', {}, pending.deadBlobs
          ? `有 ${pending.deadBlobs} 張照片送不到旅伴那邊（${pending.deadWhy}），再等也不會成功。`
          : `這趟的資料送不到旅伴那邊（${pending.deadWhy}），再等也不會成功。`),
        h('p', {}, '這幾張只存在這台手機。現在移除的話就沒有了，而且救不回來。'),
        h('p', { class: 'form-hint' }, '建議先「⬇️ 匯出完整備份（含照片）」再移除。')),
      actions: [{ label: '先去匯出', value: false }, { label: '我知道，還是移除', value: true, danger: true }],
    });
    if (!go) return;
  }
  if (pending.total) {
    await modal({
      title: '先等照片上傳完',
      body: h('div', {},
        h('p', {}, `還有 ${pending.blobs || pending.total} 張照片沒有傳給旅伴。現在移除的話，那些照片只存在這台手機，會跟著一起不見。`),
        h('p', { class: 'form-hint' }, '請連上網路，等行程頁的「正在傳照片」跑完再移除。')),
      actions: [{ label: '知道了', value: true }],
    });
    return;
  }

  const subs = store2.submissionsOfTrip(tripId);
  const originals = subs.filter((s) => s.originalHash).length;
  let mapsOwn = false;
  try { const s = await (await import('../aikeys.js')).getTripKey(tripId); mapsOwn = !!(s && s.mapsOwner && t.mapsShared); } catch { /* noop */ }
  const ok = await modal({
    title: shared ? '從我的手機移除這趟旅程' : '刪除這趟旅程',
    body: h('div', {},
      shared
        ? h('div', {},
            h('p', { style: 'margin:0 0 8px' }, `「${t.title}」會從這台手機消失，${subs.length} 張照片的本機副本也會清掉。`),
            h('p', { class: 'form-hint', style: 'line-height:1.7' },
              '· 其他旅伴看得到的內容完全不受影響\n· 之後想看，用邀請連結就能加回來（下面會幫你把連結留著）'.split('\n').map((x) => h('div', {}, x))))
        : h('div', {},
            h('p', { style: 'margin:0 0 8px' }, `這趟旅程只存在這台手機（沒有同步給任何人），移除就等於永久刪除，${subs.length} 張照片一起沒有，無法復原。`),
            h('p', { class: 'form-hint' }, '建議先按上面的「匯出完整備份」再移除。')),
      originals ? h('p', { class: 'form-hint', style: 'margin-top:8px' },
        `※ 其中 ${originals} 張有保留原始檔，原始檔只存在這台手機，會一起清掉。`) : null,
      mapsOwn ? h('p', { class: 'form-hint', style: 'margin-top:8px' },
        '※ 這趟的「Google 地圖全行程共用」是這台開的，移除時會一起關閉，旅伴也會回到免費的地圖資料。') : null,
    ),
    actions: [{ label: '取消', value: false }, { label: shared ? '移除' : '永久刪除', value: true, danger: true }],
  });
  if (!ok) return;

  // 1) 先把位置分享關掉（自己的座標不要留在伺服器與旅伴手機上）
  try { const pos2 = await import('../pos.js'); await pos2.stopSharing(tripId); } catch { /* noop */ }
  // 1b) 開過「Google 地圖全行程共用」的：先關掉伺服器那一份（下面會把本機的管理碼一起刪掉，刪了就沒人關得掉）。
  //     關不掉（連不上）不擋移除，但要講明——那一份會等到期（最多 60 天）自己刪。
  let mapsLeft = false;
  try {
    const { getTripKey } = await import('../aikeys.js');
    const s = await getTripKey(tripId);
    if (s && s.mapsOwner) {
      const d = await (await (await import('../mapsproxy.js')).live()).disable(tripId);
      mapsLeft = !d.ok;
    }
  } catch { mapsLeft = true; }
  // 2) 等在途的同步跑完，不然它會把剛清掉的記錄塞回來
  await outbox.idle();
  // 3) 留一份祕鑰在本機 meta（不是記錄、不同步、不進匯出）→ 之後可以一鍵加回來
  if (shared) {
    try {
      const db2 = await import('../db.js');
      const { getConfig } = await import('../sync.js');
      const kept = (await db2.metaGet('removedGroups')) || [];
      const next = kept.filter((x) => x.groupId !== g.id);
      next.unshift({ groupId: g.id, secret: g.syncSecret, url: getConfig().url || '', title: t.title || '旅程', tripId, at: Date.now() });
      await db2.metaSet('removedGroups', next.slice(0, 10));
    } catch { /* 留不住也還有旅伴的連結可用 */ }
  }
  // 4) 清本機：記錄＋照片＋待送佇列＋同步游標＋AI 金鑰＋各種旗標
  await store2.forgetGroup(t.groupId, { onlyTripId: tripId });
  await outbox.forgetGroup(t.groupId);
  try {
    const db2 = await import('../db.js');
    await db2.metaSet('seq:' + t.groupId, 0);
    await db2.tripSecretDelete(tripId);
  } catch { /* noop */ }
  clearTripKeys(tripId);
  try { (await import('../photos.js')).revokeAll(); } catch { /* noop */ }

  toast((shared ? '已從這台手機移除' : '已刪除')
    + (mapsLeft ? '。Google 地圖共用在伺服器上那一份沒關到（連不上），會在行程結束後自動刪除' : ''));
  navigate('/', { replace: true });
}

// 複製行程圖提示詞（js/artprompt.js；ART_行程海報生圖流程 第 1.0 節）。複製不了（瀏覽器沒給權限）就開一個框讓他自己長按全選複製
// iPhone 的 Safari：剪貼簿要在點按的當下呼叫，中間先 await 就失效——所以先同步交出 ClipboardItem（內容是 promise），
// 文字（要動態載入、讀路線快取）在裡面慢慢組；沒有 ClipboardItem 的瀏覽器才等組好再 writeText
async function copyArtPrompt(tripId) {
  const t = store.get(tripId);
  // v1.121.0：有哪一晚沒填住宿，複製完的提示改成點名哪幾天（行程圖連住合併框要靠住宿；artprompt.js 的 missingStayNights、artCopyToast）
  let toastText = '';
  const textP = (async () => {
    // v1.122.0：改複製精簡格式（buildArtPromptSimple：不帶時間、交通，日期帶正確的星期）；疊字流程的 buildArtPrompt 留作備用、不再從這裡複製
    const { buildArtPromptSimple, missingStayNights, artCopyToast } = await import('../artprompt.js');
    const spots = store.spotsOf(tripId), stays = staysOf(tripId);
    toastText = artCopyToast(missingStayNights({ trip: t, spots, stays }));
    return buildArtPromptSimple({ trip: t, place: countryName(t && t.country), spots, stays });
  })();
  try {
    if (typeof ClipboardItem === 'function' && navigator.clipboard && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': textP.then((x) => new Blob([x], { type: 'text/plain' })) })]);
    } else {
      await navigator.clipboard.writeText(await textP);
    }
    await textP;
    toast(toastText);
    return;
  } catch { /* 往下開框 */ }
  const text = await textP;
  const ta = h('textarea', { class: 'field art-prompt-text', rows: 10, readonly: true }, text);
  const gapHint = toastText.startsWith('已複製。提醒：') ? toastText.replace('已複製。提醒：', '') : '';
  await modal({ title: '行程圖提示詞', body: h('div', {}, h('p', { class: 'form-hint' }, '沒辦法自動複製。長按下面的框，選「全選」再「拷貝」。'), gapHint ? h('p', { class: 'form-hint art-prompt-gap' }, gapHint) : null, ta),
    actions: [{ label: '好', value: true, primary: true }] });
}

// 這趟旅程在本機留下的所有 localStorage 旗標
function clearTripKeys(tripId) {
  const spotIds = store.spotsOf(tripId).map((s) => s.id);
  const keys = ['me', 'welcome', 'claimseen', 'poshare', 'wall', 'focus', 'here', 'daySel', 'dayJump', 'said', 'reimport'].map((k) => `tripquest.${k}.${tripId}`);
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (keys.includes(k)) { localStorage.removeItem(k); continue; }
      if (k.startsWith(`tripquest.dayOpen.${tripId}`)) { localStorage.removeItem(k); continue; }
      if (spotIds.some((sid) => k === `tripquest.spotOpen.${sid}`)) localStorage.removeItem(k);
    }
  } catch { /* noop */ }
}

// 位置分享開關（旅程設定）。預設關；開之前一定先過同意畫面。
function posShareRow(tripId, t) {
  const box = h('div', { class: 'switch-row' });
  const draw = () => {
    const on = pos.sharing(tripId);
    const cb = h('input', { type: 'checkbox', checked: on });
    cb.addEventListener('change', async () => {
      if (cb.checked) {
        if (!(await askShare(tripId, t))) { cb.checked = false; return; }
        await pos.setSharing(tripId, true);
        toast('已開始分享位置給旅伴');
      } else {
        await pos.setSharing(tripId, false);
        toast('已停止分享，伺服器上的位置也刪掉了');
      }
      draw();
      refreshPage();                                     // 行程頁的常駐指示要跟著變
    });
    mount(box,
      h('div', {},
        h('div', { style: 'font-weight:700' }, '📍 讓家人看到我在哪'),
        h('div', { class: 'form-hint' }, on
          ? (pos.shareEnded(t)
            ? '這趟旅行已經結束，不會再傳出你的位置。'   // 開關還開著，但分享期過了、已經不送（跟行程頁橫幅同一條判斷）
            : '分享中：家人在「緊急求助」頁看得到你最後的位置。隨時可以關。')
          : hintMore('開了家人看得到你在哪。', '家人在「緊急求助」頁看得到你最後打開 App 的位置，只限這趟旅行。', { tag: 'span', cls: '' }))),
      cb);
  };
  draw();
  return box;
}

// 分享中的常駐指示 —— 長輩的手機常是子女設定的，這一條是手機主人唯一會看到的提醒。
// 分享期過了（pos.shareEnded：結束日的隔天也過完）就不顯示：那時已經不送位置，開關還開著也不能說「正在分享」。
function posBanner(tripId) {
  if (!pos.sharing(tripId) || pos.shareEnded(store.get(tripId))) return null;
  return h('div', { class: 'pos-banner' },
    h('span', {}, '📍 正在跟旅伴分享你的位置'),
    h('button', {
      class: 'pos-banner-off',
      onclick: async () => { await pos.setSharing(tripId, false); toast('已停止分享'); refreshPage(); },
    }, '停止'),
  );
}

// ---------- 分享 ----------
async function doShare(tripId) {
  toast('產生分享連結中…');
  const url = await shareURL(tripId);
  // 訊息文字本身就是最快的「摘要」：對方還沒點連結、在聊天室裡就看到是誰的什麼行程
  //（v1.58 連結縮短後不再帶完整摘要，這行字接手 0 秒信任訊號的工作）。
  const t = store.get(tripId);
  const meId = activeMemberId(tripId);
  const meName = (meId && store.getRaw(meId)?.displayName) || '';
  const dates = t?.startDate ? (t.endDate && t.endDate !== t.startDate ? `${t.startDate}～${t.endDate}` : t.startDate) : '';
  const text = `${meName ? meName + ' ' : ''}邀請你加入「${t?.title || '旅程'}」${dates ? `（${dates}）` : ''}的拍照任務！`;
  if (await nativeShare({ title: 'TripQuest 拍照任務', text, url })) return;
  await modal({
    title: '分享給旅伴',
    body: h('div', {},
      h('p', { class: 'sm muted' }, '旅伴打開就有一樣的任務清單（不含照片）。'),
      h('textarea', { class: 'field mono', rows: 4, readonly: true, onclick: (e) => e.target.select() }, url),
      h('button', {
        class: 'btn btn-primary btn-block', onclick: async () => {
          try { await navigator.clipboard.writeText(url); toast('已複製'); } catch { toast('請長按上面文字複製'); }
        },
      }, '複製連結'),
    ),
    actions: [{ label: '關閉', value: true }],
  });
}

// ---------- 旅程設定 ----------
// 2026-11-13「行程」分頁（Yolin 11-11 提、11-13 守夜做；決定與替代方案見 STATUS）。
// 放：航班／住宿／待買（合成一張卡）、調整每天的行程、每天的行程（時間、兩站之間怎麼去、當天地圖＝查看路線）。
// 「怎麼去」v1.87.0 起只在這裡（Yolin 看 v1.86.0 實機：任務頁不顯示移動方式；11-12 原本是兩頁都放同一個 legRow）。
// 回顧（v1.84.0 從底部分頁搬進「行程」分頁；Yolin 2026-11-13「都照建議做」＝規劃第 5.2 節、示意圖 6）。
// 換位置只看結束日（結束日 23:59:59 過了，跟回顧頁開放影片同一條 tripEnded）——不看「全部拍完」：
// 提早拍完、旅程還沒結束時，行程分頁還要看今天去哪，不能被回顧擠下去。沒設結束日 → 一直在最下面那一列。
// 回顧頁本身（memories.js：成就、影片、海報、最終回顧）沒動，改的只是入口放哪。
function myBadgeCount(tripId, t) {
  const me = activeMemberId(tripId) || (store.membersOf(t.groupId)[0] || {}).id;
  return me ? earnedBadges(tripId, me).length : null;
}
function memoriesCard(tripId, t, ended) {
  const n = myBadgeCount(tripId, t);
  const badgeTxt = n == null ? '成就徽章' : `成就 ${n} 個`;
  if (!ended) {
    // 出發前、旅程中：最下面一列，不搶位置。全部拍完時影片照樣開放（memories.js 的 ready），這一列照實寫
    const prog = store.tripProgress(tripId);
    const allDone = prog.total > 0 && prog.done === prog.total;
    return h('button', { class: 'itin-mem-row', type: 'button', onclick: () => navigate(`/trip/${tripId}/memories`) },
      h('span', { class: 'imr-title' }, '🎁 回顧與成就'),
      h('span', { class: 'imr-sub' }, `${badgeTxt}・${allDone ? '回憶影片可以做了' : '影片與最終回顧旅程結束後開放'}`));
  }
  // 結束日過了：排到最上面，三個成品入口＋成就（卡片跟回顧頁同一個樣子）
  const card = (emoji, title, sub, path) => h('button', { class: 'mem-card', type: 'button', onclick: () => navigate(`/trip/${tripId}/${path}`) },
    h('span', { class: 'mem-card-emoji' }, emoji),
    h('span', { class: 'mem-card-body' }, h('span', { class: 'mem-card-title' }, title), h('span', { class: 'mem-card-sub' }, sub)),
    h('span', { class: 'mem-card-arrow' }, '›'));
  return h('section', { class: 'itin-mem', 'aria-label': '這趟的回顧' },
    h('div', { class: 'section-label' }, '🎁 這趟的回顧'),
    card('🎬', '回憶影片與相簿', '做成短片，或產生一個給家人看的相簿網址', 'album'),
    card('🎁', '最終回顧', '走了多遠、吃了哪些、每個人的貢獻…一份成果報告', 'recap'),
    card('🎨', '行程海報', '把行程排成一張手繪水彩風的長圖，傳 LINE 或列印', 'poster'),
    h('button', { class: 'itin-mem-row', type: 'button', onclick: () => navigate(`/trip/${tripId}/memories`) },
      h('span', { class: 'imr-title' }, `🏅 ${badgeTxt}`),
      h('span', { class: 'imr-sub' }, '大家的表現與全部回顧')));
}

// 第 3、7 格（v1.100.0）：旅程設定、行程分頁拿不到 fresh（js/app.js 只給我的旅程、任務頁、主頁；不改 app.js），
// 改成「這次開 App 第一次進這一頁動一次」（Yolin 2026-11-19 13:3x「全照建議」）：sessionStorage 記一筆，關掉 App 再開才會再動。
// 鍵只帶 kind、不帶哪一趟（「進那頁」指頁的種類）。存不了（私密模式之類）就不動——寧可不動，也不要每重畫一次就動一次。
function poseOnce(kind) {
  const key = 'tripquest.poseOnce.' + kind;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
    return true;
  } catch { return false; }
}

export async function itinerary(tripId, { drawPage, setTop } = {}) {
  const t = store.get(tripId);
  if (!t) { navigate('/', { replace: true }); return; }
  // v1.92.0 站卡的類型圖示要從景點庫重算（js/placeicon.js）；載不到 → placeLookupSync 回 null → 不畫圖示、照原本的表情符號
  await loadThemes().catch(() => {});
  await loadPlaceLookup().catch(() => {});
  setTop({ title: t.title, action: { icon: uiIcon('gear', 22), label: '旅程設定', short: '設定', onClick: () => navigate(`/trip/${tripId}/settings`) } });
  const spots = store.spotsOf(tripId);
  const byDay = new Map();
  for (const s of spots) { const d = s.day || 1; if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(s); }
  const ended = tripEnded(t);
  // v1.100.0 第 7 格（Yolin 2026-11-19 13:3x「全照建議」選甲）：還沒有景點時，鬍鬍抱著整張地圖立在「＋ 去安排景點」上緣、置中；
  // 有景點就不放（不推擠每天的行程——11-13 任務頁天氣探頭圖就是因為推擠被拿掉）。圖載不到：照舊沒有吉祥物。
  const pk = spots.length ? null : await import('../peeks.js').catch(() => null);
  // v1.86.0 最上面一排「行程｜回顧」（守夜模式照建議做；決定與替代方案見 STATUS）。
  // 預設：結束日過了 → 回顧；其餘（出發前、旅程中、沒設結束日、全部拍完但還沒結束）→ 行程。只看結束日，跟原本回顧排到最上面同一條。
  // 記住剛剛看哪一格：sessionStorage（重畫、返回、切分頁回來都停在那一格；關掉 App 再開回到預設）。
  // 存的時候連「當時結束了沒」一起存：旅程中切去看回顧，結束日一過，下一次照新的預設（回顧），不沿用舊的。
  // 不用 localStorage：旅程中點過一次回顧，之後每次打開都落在回顧，會找不到今天的行程。
  const tabKey = 'tripquest.itinTab.' + tripId;
  const phase = ended ? '1' : '0';
  let tab = ended ? 'mem' : 'plan';
  try {
    const raw = sessionStorage.getItem(tabKey) || '';
    const [p, v] = raw.split(':');
    if (p === phase && (v === 'plan' || v === 'mem')) tab = v;
  } catch { /* noop */ }
  const planPane = h('div', { class: 'itin-pane', id: 'itin-pane-plan', role: 'tabpanel', 'aria-label': '行程' });
  setTimeout(() => { autoLegsFor(tripId).catch(() => {}); }, 0);   // v1.113：有開 Google 的行程，沒設方式的段自動查一次
  const memPane = h('div', { class: 'itin-pane', id: 'itin-pane-mem', role: 'tabpanel', 'aria-label': '回顧' });
  // v1.95.0（吉祥物融入介面第一版，規劃 I1）：選中那一格的字前面有一個圓形頭像——行程是鷹（拿望遠鏡看路）、回顧是熊（最終回顧那一隻）。
  // 只在使用者點了、換到另一格的那一下冒出來（translateY＋opacity，約 0.25 秒）；第一次畫、重畫、返回都直接顯示、不動；減少動態效果時不動。
  // 頭像放在按鈕原本的內距裡（按鈕高度不變，--tap 56px）；aria-hidden，分頁的名字照舊由字講。
  const segBtn = (key, label, pane, kind) => {
    const head = h('span', { class: 'seg-head', 'aria-hidden': 'true' }, mascotBadge(kind, 24));
    head.addEventListener('animationend', () => head.classList.remove('seg-pop'));
    const b = h('button', {
      type: 'button', role: 'tab', 'aria-controls': pane.id, dataset: { tab: key },
      onclick: () => {
        const was = b.classList.contains('on');
        show(key);
        if (!was && !reducedMotion()) head.classList.add('seg-pop');
      },
    }, head, label);
    return b;
  };
  const seg = h('div', { class: 'seg itin-seg', role: 'tablist', 'aria-label': '行程或回顧' },
    segBtn('plan', '行程', planPane, 'hawk'), segBtn('mem', '回顧', memPane, 'bear'));
  const page = h('div', { class: 'page itin-page' + (ended ? ' is-ended' : '') }, seg, planPane, memPane);
  // 兩格各自第一次顯示時才建：地圖、日期列的紙飛機要量尺寸，藏著（display:none）的時候量不到
  const built = new Set();
  function show(key) {
    for (const b of seg.querySelectorAll('button')) {
      const on = b.dataset.tab === key;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
    planPane.hidden = key !== 'plan';
    memPane.hidden = key !== 'mem';
    try { sessionStorage.setItem(tabKey, `${phase}:${key}`); } catch { /* noop */ }
    if (built.has(key)) return;
    built.add(key);
    if (key === 'plan') buildPlan(); else buildMem();
  }
  // 回顧那一格：結束日過了＝三個成品入口＋成就（memoriesCard 的卡片）；還沒結束＝那一列（影片什麼時候開放照實寫）
  function buildMem() {
    memPane.append(memoriesCard(tripId, t, ended));
  }
  // 行程那一格：沒結束＝旅途資訊卡 → 每天的行程；結束後＝每天的行程 → 旅途資訊收成一列放最下面（點開照樣是同一張卡）。
  // 原本最下面那一列回顧（還沒結束時）搬進「回顧」那一格，這裡不再放。
  function buildPlan() {
    // 原生 append 不會略過 null（會寫成「null」兩個字，v1.86.0 截圖抓到）——先濾掉；h() 才會自己略過
    // 2026-12-11 (B) 密度：旅途中（今天落在行程日期裡）旅途資訊（航班・住宿・待買）不是「今天」的事，先收成一列；
    // 出發前照舊攤開（那時正在準備）。打開或收起記在這支手機（localStorage，不同步），下次照上次的樣子。
    const midTrip = !ended && dayForToday(t) > 0;
    planPane.append(...[
      ended || midTrip ? null : h('div', { class: 'section-label' }, '旅途資訊'),
      ended || midTrip ? null : infoCard(tripId),
      midTrip ? infoFold(tripId) : null,
      h('div', { class: 'section-label' }, '每天的行程'),
      h('button', { class: 'btn btn-soft btn-block itin-edit', onclick: () => navigate(`/trip/${tripId}/plan`) },
        ...(spots.length ? iconText('calendar', '調整每天的行程') : ['＋ 去安排景點'])),
      // 行程海報的入口 2026-12-11 Yolin「移到旅程設定內」：行程頁不再放（見 settings() 的「行程海報」那一列）
    ].filter(Boolean));
    if (pk) {
      const go = planPane.querySelector('.itin-edit');
      if (go) { const el = pk.pose('map', 'c'); mountPose(go, el); if (poseOnce('map')) pk.cheer(el); }
    }
    if (spots.length || extraDays().length) planDays();
    if (ended) {
      planPane.append(h('details', { class: 'info-fold' },
        h('summary', { class: 'info-fold-sum fold-arrow' }, '旅途資訊（航班・住宿・待買）'),
        infoCard(tripId)));
    }
  }
  // 行程日期範圍內還沒排景點的日子也要畫出來（有航班列、今晚住就列；什麼都沒有就寫「還沒安排」）。
  // 2026-12-10 12:16 定案順序 5：以前只列有景點／航班／住宿的日子，5 天 4 夜的行程寫「全部 3 天」、第 4、5 天不見
  function extraDays() {
    const n = tripSpanDays(t);
    const out = [];
    for (let d = 1; d <= n; d++) if (!byDay.has(d)) out.push(d);
    return out;
  }
  function planDays() {
    const spotDays = [...byDay.keys()].sort((a, b) => a - b);
    const dayNums = [...spotDays, ...extraDays()].sort((a, b) => a - b);
    const allDays = new Map(byDay);
    for (const d of dayNums) if (!allDays.has(d)) allDays.set(d, []);
    const todayDay = dayForToday(t);
    const key = 'tripquest.itinDay.' + tripId;
    const many = dayNums.length > 1;
    let sel = dayNums.includes(todayDay) ? todayDay : dayNums[0];
    try {
      const raw = localStorage.getItem(key), s = Number(raw);
      if (dayNums.includes(s) || (many && raw === '0')) sel = s;
    } catch { /* noop */ }
    const secs = new Map();
    const pickDay = (d) => {
      for (const [n, sec] of secs) sec.classList.toggle('open', n === d);
      strip.select(d);
      try { localStorage.setItem(key, String(d)); } catch { /* noop */ }
    };
    // 日期列最前面一格是「總覽」（整趟所有天畫在同一張地圖；Yolin 2026-11-05 選 A；2026-11-13 從任務頁搬來）
    const strip = dayStrip(dayNums, allDays, t, { todayDay, sel, onPick: pickDay, overview: many });
    if (many) {
      planPane.append(strip.el);
      const google = isGoogleTrip(t, spots);
      const ovOpts = { onPickDay: pickDay, playKey: `${tripId}:overview`, originStays: staysByDay(tripId, spotDays, originStayOf), tonightStays: staysByDay(tripId, dayNums, tonightStayOf), shapes: legShapes(tripId, google, spots) };
      const ov = h('section', { class: 'daycollapse dc-overview' + (sel === 0 ? ' open' : ''), dataset: { day: '0' } },
        h('div', { class: 'dc-head' }, h('span', { class: 'dc-main' },
          h('span', { class: 'dc-row1' }, h('span', { class: 'dc-daynum' }, '總覽')),
          h('span', { class: 'dc-meta' }, h('span', {}, `全部 ${dayNums.length} 天 · ${spots.length} 個景點`)))),
        h('div', { class: 'dc-body' }, h('div', { class: 'dc-inner' },
          google ? googleOverviewMap(tripId, byDay, spotDays, ovOpts) : tripOverviewMap(byDay, spotDays, ovOpts))));
      secs.set(0, ov);
      planPane.append(ov);
    }
    for (const day of dayNums) {
      const ds = allDays.get(day);
      const dstr = dayDate(t, day);
      const route = ds.length ? dayRoute(ds) : '';
      const isToday = todayDay === day && todayDay > 0;
      const meta = [dstr ? `${dstr} ${weekdayLabel(t.startDate, day)}`.trim() : null, ds.length ? `${ds.length} 個景點` : '還沒安排'].filter(Boolean).join(' · ');
      const sec = h('section', { class: 'daycollapse itin-day' + (day === sel ? ' open' : ''), dataset: { day: String(day) } },
        h('div', { class: 'dc-head' + (isToday ? ' is-today' : '') },
          h('span', { class: 'dc-main' },
            h('span', { class: 'dc-row1' }, h('span', { class: 'dc-daynum' }, `第 ${day} 天`),
              isToday ? h('span', { class: 'dc-todaytag' }, '今天') : null),
            route ? h('span', { class: 'dc-route' }, route) : null,
            h('span', { class: 'dc-meta' }, h('span', {}, meta)))),
        // v1.87.0 行程內容在上、可以播放的路線圖放到最下面（Yolin 看 v1.86.0 實機：先看今天去哪、怎麼去，地圖要看再往下）
        h('div', { class: 'dc-body' }, h('div', { class: 'dc-inner' },
          ...dayFlights(tripId, dayIso(t, day)),
          !ds.length ? null : legTimeline(ds, (s) => h('li', { class: 'tl-item' },
            h('span', { class: 'tl-time' }, spotTimes(s).startTime || ''),
            h('span', { class: 'tl-dot', 'aria-hidden': 'true' }),
            h('div', { class: 'itin-stop' }, itinStopHead(s),
              spotTimes(s).stayMin ? h('span', { class: 'itin-stay' }, stayText(spotTimes(s).stayMin)) : null))),
          ...dayStays(tripId, dayIso(t, day)),
          // 「幫第 N 天排順序」2026-12-11 下午 Yolin：行程頁不需要，排順序只留在「調整每天的行程」裡（plan.js 那天的「✨ 排順序」）
          ds.length ? mapFold(() => dayMap(ds, tripId, day)) : null)));
      secs.set(day, sec);
      planPane.append(sec);
    }
  }
  drawPage(page);
  show(tab);   // 掛上之後才建（量得到尺寸）
  // 旅伴同步進來（例：別人加了航班、改了行程）→ 整頁重畫（見 onTripPage）。簽章只放這一頁畫得到的東西：
  // 背景補維基圖片（heroHash）、AI 文案這些這一頁不顯示的欄位改了不重畫——不然點到一半，按鈕被換掉（overviewtest 實測）。
  watchHere(tripId, itinSignature);
}

// 2026-12-11 (B) 密度（Yolin「那兩項都做」）：每天的路線圖＋播放器可以收起來。預設打開（跟以前一樣）；收起來之後這支手機
// 一直記得（localStorage，不同步；每一天、每一趟同一個開關——收一天就全部收）。收著的時候不建地圖（要量尺寸，藏著量不到），第一次打開才建。
export const FOLD_MAP_KEY = 'tripquest.fold.map';
export const FOLD_INFO_KEY = 'tripquest.fold.info';
function foldPref(key, dflt) {
  try { const v = localStorage.getItem(key); return v === '1' ? true : v === '0' ? false : dflt; } catch { return dflt; }
}
// 2026-12-11 下午 Yolin「路線圖播放預設關，但要有小箭頭」：沒記過的手機預設收起；記過的照它記的。箭頭寫在 CSS（.fold-arrow）
function mapFold(build) {
  const open = foldPref(FOLD_MAP_KEY, false);
  const det = h('details', { class: 'itin-mapfold' }, h('summary', { class: 'itin-mapfold-sum fold-arrow' }, '路線圖與播放'));
  det.open = open;
  let built = false;
  const ensure = () => { if (!built) { built = true; det.append(build()); } };
  if (open) ensure();
  det.addEventListener('toggle', () => {
    if (det.open) ensure();
    try { localStorage.setItem(FOLD_MAP_KEY, det.open ? '1' : '0'); } catch { /* noop */ }
    // 別天的那一份跟著（同一個開關）；改 open 會再觸發它們自己的 toggle，值一樣就停
    for (const o of document.querySelectorAll('.itin-mapfold')) if (o !== det && o.open !== det.open) o.open = det.open;
  });
  return det;
}
function infoFold(tripId) {
  const det = h('details', { class: 'info-fold info-fold-mid' },
    h('summary', { class: 'info-fold-sum fold-arrow' }, '旅途資訊（航班・住宿・待買）'),
    infoCard(tripId));
  det.open = foldPref(FOLD_INFO_KEY, false);
  det.addEventListener('toggle', () => { try { localStorage.setItem(FOLD_INFO_KEY, det.open ? '1' : '0'); } catch { /* noop */ } });
  return det;
}

function itinSignature(tripId) {
  const t = store.get(tripId);
  if (!t) return '';
  const { total, left } = buyCounts(tripId);
  const fl = flightsOf(tripId).map((f) => [f.id, f.flightNo, f.depDate, f.depTime, f.depPlace, f.arrDate, f.arrTime, f.arrPlace].join(',')).join(';');
  const sp = store.spotsOf(tripId).map((s) => [s.id, s.name, s.emoji, s.day, s.order, s.startMin, s.startTime, s.stayMin, s.endTime,
    s.legFrom, s.legMode, s.legMin, s.legMinOf, ...(wikiPos(s) ? ['', ''] : [s.lat, s.lng])].join(',')).join(';');
  // v1.130.0：住宿看內容、不只看幾間——路線圖從前一晚的住宿出發（v1.129.0），旅伴同步進來換了一間、改了日期、
  // 重新用 Google 選過，間數都沒變；只看間數的話這一頁不會重畫，出發點與圖下那句話停在舊的（gmaptest GH08 基準跑紅在這）。
  const st = staysOf(tripId).map((s) => [s.id, s.name, s.checkIn, s.checkOut, s.placeId, s.lat, s.lng].join(',')).join(';');
  return [t.title, t.startDate, t.endDate, st, total, left, fl, sp, store.submissionsOfTrip(tripId).length].join('|') + SIG_POS + wikiPosSig(tripId);
}

const advOpen = new Set();   // 旅程設定「進階」打開過的行程（同一次開 App 內記得；重開 App 照舊收著）
export async function settings(tripId, { drawPage, setTop }) {
  const t = store.get(tripId);
  if (!t) { navigate('/', { replace: true }); return; }
  setTop({ title: '旅程設定' });
  try {
    const D = await loadEmergency();
    Object.entries(D.countries || {}).forEach(([k, v]) => { COUNTRY_NAMES[k] = v.name; });
  } catch { /* noop */ }

  const geoToggle = h('input', { type: 'checkbox', checked: !!t.allowGeo });
  geoToggle.addEventListener('change', async () => {
    await store.patch(tripId, { allowGeo: geoToggle.checked });
    if (!geoToggle.checked) {
      // 關閉時，把已存的座標清掉（回頭尊重意願）
      let n = 0;
      for (const sub of store.submissionsOfTrip(tripId)) {
        if (sub.gps) { const raw = store.getRaw(sub.id); raw.gps = null; const { putRecord } = await import('../db.js'); await putRecord(raw); n++; }
      }
      toast(n ? `已停止記錄位置，並清除 ${n} 張既有座標` : '已停止記錄位置');
    } else {
      toast('之後匯入的照片會記錄位置（只存本機、約 110 公尺精度）');
    }
  });

  const wikiToggle = h('input', { type: 'checkbox', checked: t.allowWiki !== false });
  wikiToggle.addEventListener('change', async () => {
    await store.patch(tripId, { allowWiki: wikiToggle.checked });
    toast(wikiToggle.checked ? '會抓景點示意圖' : '已關閉');
    if (wikiToggle.checked) enrichTrip(tripId).catch(() => {});
  });

  // v1.100.0 第 3 格（Yolin 2026-11-19 13:3x「全照建議」）：鬍鬍掛著相機揮手，立在「🔗 把任務分享給旅伴」上緣（靠右）；
  // 這次開 App 第一次進這一頁揮一次（poseOnce）。圖載不到：照舊只有按鈕。
  const shareBtn = h('button', { class: 'btn btn-primary btn-block', onclick: () => doShare(tripId) }, ...iconText('link', '把任務分享給旅伴'));
  const pk = await import('../peeks.js').catch(() => null);
  drawPage(h('div', { class: 'page form' },
    settingRow('旅程名稱', h('button', { class: 'btn btn-soft', onclick: async () => {
      const v = await promptDialog('旅程名稱', { value: t.title });
      if (v) { store.patch(tripId, { title: v }); toast('已更新'); refreshPage(); }
    } }, t.title || '未命名')),

    settingRow('旅程日期', h('button', { class: 'btn btn-soft', onclick: async () => {
      const res = await pickDateRange({ start: t.startDate, end: t.endDate });
      if (res) { await store.patch(tripId, { startDate: res.start, endDate: res.end }); toast('已更新日期'); refreshPage(); }
    } }, t.startDate ? rangeLabel(t.startDate, t.endDate) : '選擇')),

    settingRow('目的地國家', h('button', { class: 'btn btn-soft', onclick: () => pickCountry(tripId) },
      countryName(t.country) || '未設定')),

    // 行程海報（v1.88.0 起在行程頁；2026-12-11 下午 Yolin「移到旅程設定內」）。沒有景點就不放（做不出東西）
    store.spotsOf(tripId).length ? h('button', { class: 'btn btn-soft btn-block itin-poster-btn', style: 'margin-top:14px',
      onclick: () => navigate(`/trip/${tripId}/itinposter`) }, ...iconText('poster', '做成行程海報（圖片／PDF）')) : null,
    // v1.112.1（Yolin 2026-12-11 15:32）：精美行程圖由 Claude 在電腦上生——這顆只把提示詞＋疊字用的資料表複製起來，貼到討論串
    store.spotsOf(tripId).length ? h('button', { class: 'btn btn-soft btn-block art-prompt-btn', style: 'margin-top:8px',
      onclick: () => copyArtPrompt(tripId) }, '📋 複製行程圖提示詞') : null,

    h('div', { class: 'section-label', style: 'margin:22px 2px 8px' }, '旅伴與電話'),
    // 分享＝邀請旅伴加入，放在旅伴名單正上方（v1.59.1 從行程頁移來）
    shareBtn,
    posShareRow(tripId, t),
    memberEditor(tripId, t.groupId),

    h('label', { class: 'switch-row' },
      h('div', {}, h('div', { style: 'font-weight:700' }, '景點示意圖'),
        hintMore('抓維基百科的參考圖。', '', { tag: 'div' })),
      wikiToggle),

    h('label', { class: 'switch-row' },
      h('div', {}, h('div', { style: 'font-weight:700' }, '記錄照片位置'),
        hintMore('開了照片會保留 GPS。', '只存本機，照片不會上傳。', { tag: 'div' })),
      geoToggle),

    // v1.114（第 6 點）：有開 Google 的行程任務在加入時就產生，不再要使用者來這裡補
    isGoogleTrip(t, store.spotsOf(tripId)) ? null : settingRow('重新產生任務', h('button', { class: 'btn btn-soft', onclick: () => regenerate(tripId) }, '補齊')),
    // AI 的輸出沒辦法事先保證，總要有一條重來的路（v1.72）。
    // 只在有開 AI 的行程出現 —— 沒開的人看到這顆按鈕只會困惑。
    t.aiEnabled ? aiTextRow(tripId) : null,

    // 進階收起來（2026-12-10 12:16 定案順序 8「旅程設定收起進階」）：建行程時已自動帶入記住的金鑰，多數人不用打開；
    // 摘要一行寫現況。DOM 照舊在頁面裡（只是收著），按鈕、測試照舊找得到
    // 開著的狀態記在這個模組裡：金鑰卡存好會整頁重畫（refreshPage），不記的話一按就收回去
    h('details', { class: 'adv-keys', open: advOpen.has(tripId) || null, ontoggle: (e) => { if (e.target.open) advOpen.add(tripId); else advOpen.delete(tripId); } },
      h('summary', { class: 'section-label adv-keys-sum' }, '進階：自帶金鑰（可選）',
        h('span', { class: 'adv-keys-state' }, t.aiEnabled ? '・AI 已開' : '・AI 沒開')),
      h('div', { class: 'sub-label' }, 'AI 加值'),
      aiConfigCard(tripId, () => refreshPage()),
      h('div', { class: 'sub-label' }, '地圖加值'),
      mapsConfigCard(tripId),
      keyNotice()),

    h('div', { class: 'danger-zone' },
      h('button', { class: 'btn btn-soft btn-block', onclick: async () => {
        toast('打包中…', 8000);
        try {
          let rep = {};
          const blob = await exportBundle(tripId, { onReport: (r) => { rep = r; }, onProgress: (i, n) => toast(`打包中…正在抓回大圖（${i}／${n}）`, 35000) });
          downloadBlob(blob, `${t.title || 'trip'}.tripquest.json`);
          const notes = [rep.missing ? `有 ${rep.missing} 個照片檔還沒傳到這支手機，沒放進去` : '', rep.originals ? `原始檔（${rep.originals} 張）不在備份裡，要另外用「匯出照片」` : ''].filter(Boolean);
          toast(notes.length ? '備份好了，但' + notes.join('；') : '備份好了', notes.length ? 7000 : undefined);
        } catch (e) { console.error(e); toast('備份失敗：' + ((e && e.message) || '請再試一次'), 5000); }
      } }, '⬇️ 匯出完整備份（含照片）'),
      h('button', { class: 'btn btn-danger btn-block', onclick: () => removeTrip(tripId, t) },
        '🗑️ 從我的手機移除這趟旅程'),
    ),
  ));
  if (pk) { const el = pk.pose('share', 'r'); mountPose(shareBtn, el); if (poseOnce('share')) pk.cheer(el); }
}

function settingRow(label, control) {
  return h('div', { class: 'setting-row' }, h('span', { style: 'font-weight:700' }, label), control);
}

// 旅伴名單（旅程設定「旅伴與電話」）。v1.87.0 主頁的旅伴列整合進來（Yolin 看 v1.86.0 實機）：
//   最上面一排頭像＋「N/M 位已加入 ›」（點了開加入紀錄：幾點加入、幾台裝置、拍了幾張、最後活動）；
//   每一位前面放頭像（還沒加入是虛線圈）、名字下面一行寫「已加入」或「還沒加入」——規則同 crewInfo，不猜。
// 名字照舊是 .member-row-main 的第一個 div（membergonetest 照這個找人），頭像放在它前面、不放進去。
const memberForm = (title, m, okLabel) => formDialog({ title, okLabel, fields: [
  { key: 'name', label: '名字', value: m.displayName, required: true },
  { key: 'phone', label: '電話（可留空，緊急求助時用）', value: m.phone, type: 'tel', placeholder: '09xx-xxx-xxx' },
] });

function memberEditor(tripId, groupId) {
  const wrap = h('div', { class: 'member-list' });
  const draw = () => {
    const t = store.get(tripId);
    const info = t ? crewInfo(tripId, t) : [];
    const byId = new Map(info.map((x) => [x.m.id, x]));
    wrap.replaceChildren(
      ...(t && info.length ? [crewSummary(tripId, t, () => { if (wrap.isConnected) draw(); })] : []),
      ...store.membersOf(groupId).map((m) => h('div', { class: 'member-row' },
        byId.has(m.id) ? crewAvatar(byId.get(m.id)) : null,
        h('div', { class: 'member-row-main' },
          h('div', { style: 'font-weight:700' }, m.displayName),
          byId.has(m.id) ? h('div', { class: 'member-joined' + (byId.get(m.id).joined ? ' ok' : '') },
            byId.get(m.id).joined ? '✓ 已加入' : '⏳ 還沒加入') : null,
          h('div', { class: 'muted sm' }, m.phone ? '📞 ' + m.phone : '未填電話'),
        ),
        h('button', { class: 'btn btn-soft sm-btn', onclick: async () => {
          const got = await memberForm('修改旅伴', m, '儲存');
          if (!got) return;
          await store.patch(m.id, { displayName: got.name, phone: got.phone });
          draw();
        } }, '✎'),
        h('button', { class: 'btn btn-danger sm-btn', onclick: async () => {
          // 旅伴是群組層級的：帳與照片都照「整個群組」算，不只這一趟（v1.74.9 以前照片只看這一趟、帳完全不看）
          const { memberExpenseCounts } = await import('../expenses.js');
          const { paid, shared } = memberExpenseCounts(groupId, m.id);
          const photos = store.trips().filter((t) => t.groupId === groupId)
            .reduce((n, t) => n + store.submissionsOfTrip(t.id).filter((s) => s.memberId === m.id).length, 0);
          if (paid || shared || photos) {
            const lines = [];
            if (paid || shared) {
              lines.push(`${m.displayName} 在分帳裡有帳：付了 ${paid} 筆、參與分攤 ${shared} 筆。`);
              lines.push(`移除之後這些帳照樣算，結清方案會寫成「${m.displayName}（已移除）」，錢一樣對得上。`);
              lines.push('如果是記錯了，請先到「分帳」把那幾筆改掉，再回來移除。');
            }
            if (photos) lines.push(`${m.displayName} 有 ${photos} 張照片，移除後那些照片會標為「未指定」。`);
            lines.push('', '要移除嗎？');
            if (!await confirmDialog(lines.join('\n'), { danger: true, okLabel: '移除' })) return;
          }
          await store.remove(m.id);
          draw();
        } }, '🗑️'),
      )),
      h('button', { class: 'btn btn-soft btn-block', style: 'margin-top:10px', onclick: async () => {
        const got = await memberForm('加旅伴', {}, '加入');
        if (!got) return;
        await store.put({ id: uuid(), type: 'member', groupId, displayName: got.name, phone: got.phone });
        draw();
      } }, '＋ 加旅伴'),
    );
  };
  draw();
  return wrap;
}

// 文案狀態列：**把每一種失敗講出來**。
//
// v1.72.0 的問題不是機制壞了（實測會重產），是每一種擋下來的情況都靜默：
// 這台不是建立者、這台沒有金鑰、超過花費上限、API 掛掉 —— 使用者只看到「文字沒變」，
// 而且我自己在查的時候也一樣看不出卡在哪。

function aiTextRow(tripId) {
  const box = h('div', {});
  const draw = async () => {
    const { aiTextStatus } = await import('../aicontent.js');
    const st = await aiTextStatus(tripId);
    if (st.state === 'off') { box.replaceChildren(); return; }
    const btn = h('button', { class: 'btn btn-soft', onclick: () => redoAiText(tripId, draw) }, '重新產生');
    if (st.state === 'fresh') {
      box.replaceChildren(settingRow('影片與海報文案',
        h('div', { style: 'display:flex;align-items:center;gap:10px' },
          h('span', { class: 'tag tag-ok' }, '最新'), btn)));
      return;
    }
    const w = AI_WHY[st.why] || AI_WHY.pending;
    box.replaceChildren(
      settingRow('影片與海報文案',
        h('div', { style: 'display:flex;align-items:center;gap:10px' },
          h('span', { class: 'tag tag-todo' }, '待更新'), btn)),
      h('p', { class: 'form-hint' }, `${w.t} —— ${w.a}。`
        + (st.detail ? `（${st.detail}）` : '')),
    );
  };
  draw();
  return box;
}

// 把這趟的 AI 文案全部丟掉，下次進行程頁會重新產一份。
// **先確認這台真的產得出來再刪** —— v1.72.0 沒確認就刪，沒有金鑰的裝置按下去
// 會把文案刪光又產不回來，影片字卡直接變空白（實測確認）。
async function redoAiText(tripId, after) {
  const { canRegenerate, clearTripText, warmTripContent, redoPending, redoFailWhy } = await import('../aicontent.js');
  const can = await canRegenerate(tripId);
  if (!can.ok) {
    const w = AI_WHY[can.why] || AI_WHY.pending;
    await confirmDialog(`這台手機沒辦法重新產生：${w.t}。\n\n${w.a}。`, { okLabel: '知道了', cancelLabel: '關閉' });
    return;
  }
  if (!await confirmDialog(
    '會把這趟的影片字卡、海報文案、景點介紹、照片字幕全部重新產一遍。\n\n'
    + '你自己改過的不會動。旅伴那邊也會換成新的一份（大家看的本來就該是同一份）。',
    { okLabel: '重新產生' })) return;
  toast('正在重新產生…');
  await clearTripText(tripId);
  await warmTripContent(tripId);
  if (redoPending(tripId)) { const why = redoFailWhy(tripId); toast(`有些沒產生成，先留著原本的文案${why ? `（${why}）` : ''}`, 4600); }
  else toast('文案已重新產生');
  if (after) await after();
}

async function regenerate(tripId) {
  // v1.74：只替對得上內建景點資料庫的地點補。其餘地點一律留白（自己新增），
  // 所以這裡照實講，不要讓使用者以為按了就會每個地點都長出任務。
  if (!await confirmDialog('替資料庫有的地點補任務，改過的不動、不重複。\n\n資料庫沒有的地點請用「＋ 新增任務」。')) return;
  let added = 0;
  for (const s of store.spotsOf(tripId)) {
    const existing = store.questsOf(s.id);
    const fresh = await themedQuestsForSpot(s, tripId);
    let k = 0;
    for (const q of fresh) {
      if (existing.some((e) => e.title === q.title)) continue;
      await store.put({ id: uuid(), type: 'quest', tripId, spotId: s.id, title: q.title, hint: q.hint, kind: q.kind, source: q.source || 'template', order: existing.length + k, refImage: null });
      added++; k++;
    }
  }
  toast(added ? `補了 ${added} 個任務` : '沒有可補的');
  navigate(`/trip/${tripId}`, { replace: true });
}
