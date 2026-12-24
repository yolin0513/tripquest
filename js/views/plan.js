// 總行程編輯 —— 綜觀整趟行程，用拖拉或大按鈕調整「哪天去哪個景點」與當天先後順序。
//
// 三種操作並存（不必只靠拖拉）：
//   1. 按住 ☰ 拖曳 —— 可跨天、可換順序
//   2. 每個景點的 ▲ ▼（同一天內移動）
//   3. 點那一站 —— 改幾點到、停留多久、搬到別天、刪除、改任務（js/stopsheet.js，2026-12-24）
// 上面黏著一排日期（js/daystrip.js）：點哪天就到哪天，不用一路滑下去。
// 調整只改 spot 的 day / order，任務與照片掛在 spotId 上，進度完全跟著走。

import { spotTimes, dayStartOf, DAY_START_DEFAULT } from '../spottime.js';
import { travelMatrix, estimateSec, chainTimes, timeConflicts, suggestOrder, longHaul, fmtMin, fmtRange, fmtDur } from '../route.js';
import { googlePlaceIdOf, mapsSearchUrl } from '../maps.js';
import { dayPickOf, dayPickText } from '../tripday.js';
import { dayForToday, todayIso } from '../here.js';
import { dayStrip } from '../daystrip.js';
import { openStop } from '../stopsheet.js';
import { loadThemes } from '../theme.js';
import * as store from '../store.js';
import { h, busyIco, mount, toast, promptDialog, formDialog, confirmDialog, modal, nth, chunk, smoothScrollTo } from '../ui.js';
import { iconText } from '../uiicons.js';
import { navigate, refreshPage, navRestoredScroll, takeScroll } from '../router.js';
import { uuid } from '../ids.js';
import { toISO, parseISO } from '../daterange.js';
import { generateForTrip, loadPlaceLookup, placeLookupSync } from '../quests/generate.js';
import { spotMark } from '../placeicon.js';
import { enrichTrip } from '../enrich.js';
import { transitLeg, tzOffsetFor, rfc3339, VEHICLE_EMOJI } from '../transit.js';
import { dayIssues, MAX_SHOWN, issueSig } from '../plancheck.js';
import { getMapsKey, mapsBudget, addMapsCalls } from '../aikeys.js';
import { storedLegMin } from '../autolegs.js';
import { legModeOf, LEG_LABEL } from '../legs.js';
import { stayEnds, stayKey } from '../staylegs.js';
import { staysOf } from '../stays.js';
import { isGoogleTrip } from '../gtrip.js';
import { applyReimport, undoOf, undoDrift, undoReimport } from '../reimport.js';

const dayMS = 86400000;

// 改任務：行程頁與任務頁共用。回 { title, hint }，取消回 null
export async function editQuestForm(q) {
  const got = await formDialog({ title: '編輯任務', okLabel: '儲存', fields: [
    { key: 'title', label: '要拍什麼', value: q.title, required: true },
    { key: 'hint', label: '提示（可留空）', value: q.hint || '', multiline: true },
  ] });
  return got;
}

// 「＋ 新增任務」的視窗。行程頁也用同一份（v1.74：沒有任務的地點要能一步新增，
// 不必先進「調整每天的行程」再展開景點 —— 那是五步）。
// 回傳新增的那一筆，取消回 null。
export async function addQuestDialog(tripId, spotId) {
  const got = await formDialog({ title: '新增任務', okLabel: '新增', fields: [
    { key: 'title', label: '要拍什麼', placeholder: '例：找到那隻招財貓', required: true },
    { key: 'hint', label: '提示（可留空）', placeholder: '拍成怎樣算完成？', multiline: true },
  ] });
  if (!got) return null;
  const { title, hint } = got;
  const rec = {
    id: uuid(), type: 'quest', tripId, spotId, title, hint,
    kind: 'custom', source: 'custom', order: store.questsOf(spotId).length, refImage: null,
  };
  await store.put(rec);
  toast('已新增');
  return rec;
}

// 查到的大眾運輸班次只放在記憶體裡（key：tripId:day → { legs: Map(spotId → 結果) }）。
// **不寫進記錄**，理由跟 v1.67 的時刻表一樣（三代理 3:0）：這是推導值，而且每台裝置
// 查到的班次可能不同（查詢時間不同、金鑰只有建立者有）。寫進去會讓機器算的東西
// 偽裝成使用者的資料，還會在同步管道裡製造永不停止的雜訊。
// 真正的快取在 transit.js（IndexedDB，24 小時），那一層是為了不重複燒 Google 額度。
const TRANSIT = new Map();
const tKey = (tripId, day) => `${tripId}:${day}`;

// 這一天的檢查結果（跟 TRANSIT 一樣：推導值，只放記憶體）。
const ISSUES = new Map();

// 離開這一頁時畫面上第一列是誰、在哪個高度（tripId → { key, top }）：從「更多設定」、找景點回來就停在那裡
const SEEN = new Map();

export default async function plan(tripId, { drawPage, setTop, query = {}, fresh = false }) {
  const t = store.get(tripId);
  if (!t) { navigate('/', { replace: true }); return; }
  // 完成在右上角、一直看得到（以前在頁面最底下，10 天的行程要滑到底才按得到）
  setTop({ title: '調整行程', action: { icon: '✓', label: '完成，回行程', short: '完成', onClick: () => navigate(`/trip/${tripId}/itinerary`) } });
  // 每一站名字前面的符號／圖示從景點庫重算（v1.94.0，js/placeicon.js）：先載好再畫；載不到就是 📍，不露出存著的、可能是照名字猜的符號
  await loadThemes().catch(() => {});
  await loadPlaceLookup().catch(() => {});

  // 明確天數：先用日期推算，之後由「加一天 / 減一天」直接調整
  let explicitDays = 1;
  if (t.startDate && t.endDate) {
    const n = Math.round((parseISO(t.endDate) - parseISO(t.startDate)) / dayMS) + 1;
    if (n > 0) explicitDays = n;
  }
  let hasMapsKey = false;
  getMapsKey(tripId).then((k) => {
    if (!k || hasMapsKey) return;
    hasMapsKey = true;
    draw();                        // 金鑰讀出來才知道要不要畫那顆按鈕
  }).catch(() => {});

  const maxSpotDay = () => store.spotsOf(tripId).reduce((m, s) => Math.max(m, s.day || 1), 1);
  const totalDays = () => Math.max(explicitDays, maxSpotDay());

  const list = h('div', { class: 'plan-list' });
  // 路線圖只畫得出有座標的景點 —— 文字匯入的行程大多沒有。這顆把缺的補起來：
  // 先用照片 GPS（有開定位才有），再用 OpenStreetMap 查地名（App 的天氣/SOS
  // 本來就用它做反向查詢）。查到的存進景點並同步，全群組只要有人查過一次。
  const missingGeo = store.spotsOf(tripId).filter((x) => x.lat == null || x.lng == null).length;
  // v1.114（第 6 點）：有開 Google 的行程不用免費地圖補座標（地圖用 place ID 在每台手機取），這顆與提到它的字都不出現
  const gTrip = isGoogleTrip(store.get(tripId), store.spotsOf(tripId));
  const geoBtn = missingGeo && !gTrip ? h('button', {
    class: 'btn btn-soft btn-block',
    style: 'margin-bottom:10px',
    onclick: async () => {
      const go = await confirmDialog(
        `有 ${missingGeo} 個景點還沒有地圖位置（路線圖上看不到它們）。

`
        + '要自動查出來嗎？會把這些景點的「名稱」送到 OpenStreetMap 的免費地圖服務查座標'
        + '（不會送出照片或任何個人資料）。查到的會存進行程、同步給旅伴。',
        { okLabel: '開始查詢' });
      if (!go) return;
      const line = h('div', { class: 'record-pct' }, '查詢中…');
      const ov = h('div', { class: 'record-overlay' }, busyIco('scope', 96), line,
        h('p', { class: 'form-hint' }, '一秒查一個，請稍等'));
      document.body.append(ov);
      try {
        const { fillTripCoords } = await import('../geocode.js');
        const r = await fillTripCoords(tripId, {
          onProgress: ({ done, total, found }) => { line.textContent = `查詢中 ${done}/${total}（找到 ${found} 個）`; },
        });
        ov.remove();
        toast(r.found ? `找到 ${r.found} 個位置${r.still ? `，還有 ${r.still} 個查不到` : ''}` : '這次沒有查到新的位置', 4200);
        refreshPage();
      } catch (e) { ov.remove(); toast('查詢失敗：' + e.message); }
    },
  }, ...iconText('pin', `自動找出景點位置（還有 ${missingGeo} 個沒有）`)) : null;

  // 推薦景點的第二個入口（§11.3「行程頁選單一項」；這頁沒有選單，放在拖曳說明下面）：這趟開了 Google 共用、而且有排了位置的景點才出現
  const recSlot = h('span', { hidden: true });
  (async () => {
    try {
      const mp = await (await import('../mapsproxy.js')).live();
      if (!mp.shared(tripId) || !store.spotsOf(tripId).some((s) => s.lat != null && s.lng != null)) return;
      recSlot.replaceWith(h('button', { class: 'btn btn-soft btn-block plan-rec', type: 'button',
        onclick: () => navigate(`/trip/${tripId}/findspot?rec=1`) }, '💡 看推薦景點（排好的景點附近）'));
    } catch { /* 沒有代理就不出現 */ }
  })();

  // ---------- 重新匯入行程表（v1.147.0，2026-12-22 Yolin 選的做法；比對、寫入、復原都在 js/reimport.js） ----------
  // 換完在最上面留一張卡，一天內都能復原（App 關掉再開也在）。入口在這一頁最下面、匯出的旁邊
  let busy = false;                                // 連按兩下只開一個視窗
  async function reimport() {
    if (busy) return;
    busy = true;
    try {
      const { default: openImport } = await import('./import.js');
      const got = await openImport({ tripId });
      if (!got) return;
      if (!await applyReimport(tripId, got.rows, got.stays)) { toast('跟現在的行程一樣，沒有東西要改'); return; }
      enrichTrip(tripId).catch(() => {});
      await refreshPage();
      window.scrollTo(0, 0);
    } catch (e) { console.error(e); toast('沒有換成功，行程還是原本的樣子'); } finally { busy = false; }
  }
  async function undoNow() {
    const u = undoOf(tripId);
    if (u) {
      const { moved, photos } = undoDrift(u);
      const since = [moved && `改過 ${moved} 個景點`, photos && `在新加的景點拍了 ${photos} 張照片`].filter(Boolean).join('、');
      if (since && !await confirmDialog(`換完之後又${since}。復原會回到換之前的行程${photos ? '，照片不會刪，都還在「照片」' : ''}。`, { okLabel: '復原' })) return;
      try { await undoReimport(tripId); } catch (e) { console.error(e); toast('沒有復原成功，請再按一次'); return; }
      toast('已復原成換之前的行程');
    }
    await refreshPage();
    window.scrollTo(0, 0);
  }
  const u0 = undoOf(tripId);
  const redone = u0 ? h('div', { class: 'chk-item done plan-redone' },
    h('div', { class: 'chk-t' }, u0.n.keep || u0.n.drop ? '✓ 已換成新的行程表' : '✓ 已匯入行程表'),
    h('div', { class: 'chk-a' }, [u0.n.keep && `留 ${u0.n.keep} 個`, u0.n.add && `新加 ${u0.n.add} 個`, u0.n.drop && `移除 ${u0.n.drop} 個`].filter(Boolean).join('・')
      + `。${u0.n.photos ? `移除的景點有 ${u0.n.photos} 張照片，都還在「照片」。` : ''}一天內都可以復原。`),
    h('div', { class: 'chk-btns' }, h('button', { class: 'btn btn-ghost sm-btn', type: 'button', onclick: undoNow }, '復原'))) : null;

  const page = h('div', { class: 'page plan-page' },
    h('p', { class: 'plan-tip' }, '點一站改時間、換天；按住 ☰ 拖曳換順序。'),
    redone,
    recSlot,
    // v1.102 的「📖 從景點清單挑」（views/pickspot.js）在 v1.103 拿掉：景點庫的清單併進找景點頁還沒打字時（SPEC_簡化排行程 §3.3）
    geoBtn,
    list,
  );
  drawPage(page);

  // ---------- 日期同步 ----------
  function pushDates() {
    const now = store.get(tripId);                 // 不用進頁時那一份：patch 會換成新物件，加一天再減一天會以為沒變
    if (!now || !now.startDate) return;
    const d = parseISO(now.startDate);
    d.setDate(d.getDate() + totalDays() - 1);      // 不用毫秒加：換夏令時間那週會少一天
    const end = toISO(d);
    if (end !== now.endDate) store.patch(tripId, { endDate: end });
  }

  // ---------- 現在看的是第幾天 ----------
  // 進來停在哪天：網址指定的（主頁「第 5 天還沒排」、行程分頁的「調整行程」）> 行程分頁剛剛看的那一天 > 今天 > 第 1 天。
  // 換到哪天就記著（跟行程分頁同一格），回到行程分頁看到的就是剛剛在排的那一天。
  // again：回到看過的這一頁（從「更多設定」、找景點回來）或這一頁重畫自己——網址上指定的那一天已經用過了，照剛剛看到的那一天。
  const dayKey = 'tripquest.itinDay.' + tripId;
  const today = dayForToday(t), again = !fresh || navRestoredScroll();
  const remember = (d) => { try { localStorage.setItem(dayKey, dayPickText(d, todayIso())); } catch { /* 存不了就算了 */ } };
  const asked = again ? 0 : parseInt(query.day, 10) || 0;
  let cur = asked;
  try { if (!(cur > 0)) cur = dayPickOf(localStorage.getItem(dayKey), { during: today > 0, iso: todayIso() }); } catch { /* 讀不到就照今天 */ }
  if (!(cur > 0)) cur = Math.max(1, today);
  cur = Math.min(cur, totalDays());
  if (asked > 0) remember(cur);                    // 沒捲動就按「完成」也要回到這一天

  let strip = null, stripSig = '';
  function drawStrip(days, byDay) {
    const sig = days < 2 ? '' : Array.from({ length: days }, (_, i) => (byDay.get(i + 1) || [])[0]?.id || '-').join() + (store.get(tripId) || t).startDate;
    if (sig === stripSig) return;                  // 沒有天數變動就不重畫：不然每改一筆，那一排都會捲一下
    stripSig = sig;
    const old = strip;
    strip = sig ? dayStrip(Array.from({ length: days }, (_, i) => i + 1), byDay, store.get(tripId) || t, { todayDay: today, sel: cur, onPick: goDay, planning: true }) : null;
    if (strip) page.prepend(strip.el);
    if (old) { if (strip) strip.track.scrollLeft = old.track.scrollLeft; old.el.remove(); }
  }
  const lineY = () => (document.getElementById('topbar')?.offsetHeight || 0) + (strip ? strip.el.offsetHeight : 0);   // 上面黏著的兩條佔到哪裡
  function pick(d) {
    if (d === cur) return;
    cur = d;
    if (strip) strip.select(d);
    remember(d);
  }
  let jumping = 0;                                 // 點日期捲過去的途中，不要一路把經過的每一天都標一次
  function goDay(d, smooth = true) {
    const el = () => list.querySelector(`.plan-divider[data-day="${d}"]`);
    const y = () => (el() ? Math.max(0, window.scrollY + el().getBoundingClientRect().top - lineY() - 6) : window.scrollY);
    if (!el()) return;
    pick(d);
    if (smooth) { jumping = performance.now() + 450; smoothScrollTo(y); return; }
    window.scrollTo(0, y());
    hold('d' + d);
  }
  // 捲動時日期列跟著標：看畫面上緣是哪一天。捲到最後那一段，標準線慢慢移到畫面下緣——最後幾天短、捲不到最上面，也標得到。
  function markDay() {
    if (!strip || performance.now() < jumping) return;
    const top = lineY(), room = document.documentElement.scrollHeight - window.innerHeight, see = window.innerHeight - top;
    const tail = Math.min(see, room), k = tail > 0 ? Math.max(0, 1 - (room - window.scrollY) / tail) : 0;
    const line = top + 24 + k * (see - 24);
    let d = 1;
    for (const e of list.querySelectorAll('.plan-divider')) if (e.getBoundingClientRect().top <= line) d = +e.dataset.day;
    pick(d);
  }

  // ---------- 畫面不要跳 ----------
  // 每改一筆整張清單重畫，「移動約 N 分」「約幾點到」又晚一點才補上去，上面每一列都會長高——使用者正在看的那一列要停在原位。
  // 平常看著畫面上第一列；按 ▲ ▼ 時看著按的那一顆，手指不用移開就能連按（以前按兩下會換回來）。在最上面時不管，讓它自然往下長。
  // 瀏覽器自己也有一套（iPhone 沒有），兩套一起會互相搶：樣式裡把它關掉（.plan-page 的 overflow-anchor），全部由這裡管。
  let pin = null, ownY = -1;                       // pin：看著哪一列（sel：那一列裡的哪一顆）、它該在哪個高度；ownY：最後一次由這裡放的位置（分得出是不是使用者捲的）
  const rowsNow = () => { let day = 0; return [...list.querySelectorAll('.plan-divider, .plan-row')].map((el) => { if (el.dataset.day) day = +el.dataset.day; return { el, day, key: el.dataset.id || 'd' + day }; }); };
  function topRow(key = '') {
    const y = lineY(), row = window.scrollY > 2 && rowsNow().find((r) => (key ? r.key === key : r.el.getBoundingClientRect().bottom > y));
    return row ? { key: row.key, top: row.el.getBoundingClientRect().top } : null;
  }
  function hold(key) { ownY = window.scrollY; pin = topRow(key); }
  function settle() {
    const row = pin && rowsNow().find((r) => r.key === pin.key);
    if (!row) return;
    const off = (pin.sel ? row.el.querySelector(pin.sel) : row.el).getBoundingClientRect().top - pin.top;
    if (Math.abs(off) >= 1) { window.scrollBy(0, off); ownY = window.scrollY; }
  }
  new ResizeObserver(settle).observe(page);
  const onScroll = () => {
    if (!page.isConnected) { window.removeEventListener('scroll', onScroll); return; }
    if (Math.abs(window.scrollY - ownY) > 2) { hold(); markDay(); }   // 自己補的位置：看到的東西沒變，選到的天也不變
    SEEN.set(tripId, topRow());
  };
  window.addEventListener('scroll', onScroll, { passive: true });

  // ---------- 重繪 ----------
  function draw(at = null) {                       // at：▲ ▼ 按的那一顆（按之前的高度），畫完要停在那裡
    const spots = store.spotsOf(tripId);
    const days = totalDays();
    const line = lineY(), y0 = window.scrollY;
    const was = y0 > 2 && !at ? rowsNow().map((r) => ({ key: r.key, day: r.day, r: r.el.getBoundingClientRect() })) : [];
    list.replaceChildren();
    cur = Math.min(cur, days);
    drawStrip(days, new Map(Array.from({ length: days }, (_, i) => [i + 1, spots.filter((s) => (s.day || 1) === i + 1)])));

    if (!spots.length) {
      // 同一個動作不要在同一頁出現兩次：加景點／搜尋的入口就在下面第 1 天那一組，
      // 空狀態只說明、不再放重複按鈕（實機回報上下兩組一模一樣）
      list.append(h('div', { class: 'empty' },
        h('p', {}, '這趟還沒有景點，按下面的「搜尋景點加入」開始。')));
    }

    for (let d = 1; d <= days; d++) {
      const inDay = spots.filter((s) => (s.day || 1) === d);
      list.append(h('div', { class: 'plan-divider', dataset: { day: String(d) } },
        h('span', { class: 'pd-day' }, `第 ${d} 天`),
        h('span', { class: 'pd-count' }, inDay.length ? `${inDay.length} 個景點` : '尚未安排'),
        inDay.length >= 3 ? h('button', {
          class: 'btn btn-soft pd-opt',
          onclick: () => suggestDay(d),
        }, '✨ 排順序') : null,
        // 沒有地圖金鑰時這顆完全不出現 —— 不給看得到按不了的東西
        (hasMapsKey && inDay.length >= 2) ? h('button', {
          class: 'btn btn-soft pd-opt pd-transit', dataset: { day: String(d) },
          onclick: () => runTransit(d),
        }, '🚆 大眾運輸') : null,
      ));
      if (!inDay.length) {
        list.append(h('div', { class: 'plan-empty', dataset: { day: String(d) } }, '把景點拖來這裡'));
      }
      inDay.forEach((s, i) => list.append(rowEl(s, d, i, inDay.length)));
      // 手動輸入的入口收進搜尋頁（那裡有完整的名稱/天/時間/停留與「查不到」退路），
      // 這裡一天只留一顆，不再兩顆功能重疊
      list.append(h('button', {
        class: 'plan-addspot', dataset: { day: String(d) },
        onclick: () => navigate(`/trip/${tripId}/findspot?day=${d}`),
      }, `🔍 搜尋景點加入${nth(d, '天')}`));
    }

    // 停在原位的是哪一列：按 ▲ ▼ 的那一列；否則畫面上第一個「重畫之後還在同一天」的（剛搬去別天的不算，不然畫面會跟著它跑走）；
    // 往下都沒有了（在最底下減一天）就看上面最近的那一站
    const now = new Map(rowsNow().map((r) => [r.key, r.day])), same = (w) => now.get(w.key) === w.day;
    const keep = was.find((w) => w.r.bottom > line && same(w)) || was.reverse().find(same);
    if (at) pin = at;
    else if (was.length) pin = keep ? { key: keep.key, top: keep.r.top } : null;

    // 補完再對一次：交通時間有快取時，拆掉重畫又補回來是同一刻的事，清單前後一樣高，ResizeObserver 不會叫
    annotateTravel().catch(() => {}).then(settle);

    // 天數控制一列（文字等長：加一天／減一天）；匯出獨立一列滿版。
    // 「開車/步行」切換已移除 —— 混合交通（大眾運輸為主）下兩個選項都是假精度，
    // 移動時間一律標「粗略估計」並在說明講清楚不含大眾運輸。
    list.append(h('div', { class: 'plan-day-tools' },
      h('button', { class: 'btn btn-soft', onclick: addDay }, '＋ 加一天'),
      h('button', { class: 'btn btn-ghost', onclick: removeLastDay }, '－ 減一天'),
    ));
    list.append(h('button', { class: 'btn btn-soft btn-block', style: 'margin-top:8px', onclick: exportText }, ...iconText('share', '匯出成文字')));
    list.append(h('button', { class: 'btn btn-soft btn-block plan-reimport', style: 'margin-top:8px', onclick: reimport },
      ...iconText('calendar', spots.length ? '重新匯入行程表' : '匯入行程表')));
    if (y0 > 2) { window.scrollTo(0, y0); ownY = window.scrollY; }   // 剛才清空的那一刻頁面很短，瀏覽器會把捲動位置夾到最上面
    settle();
  }

  function rowEl(s, day, idx, dayLen) {
    const tm = spotTimes(s);
    const timeTxt = [tm.startTime, tm.endTime].filter(Boolean).join('–');
    const up = h('button', {
      class: 'plan-arrow', 'aria-label': '往前移', disabled: idx === 0,
      onclick: (e) => press(s, -1, e),
    }, '▲');
    const down = h('button', {
      class: 'plan-arrow', 'aria-label': '往後移', disabled: idx === dayLen - 1,
      onclick: (e) => press(s, 1, e),
    }, '▼');

    const box = h('div', { class: 'plan-quests', hidden: true });

    return h('div', { class: 'plan-row', dataset: { id: s.id } },
      h('div', { class: 'plan-row-top' },
        h('button', { class: 'plan-handle', type: 'button', 'aria-label': '拖曳排序' }, '☰'),
        h('button', { class: 'plan-main', type: 'button', 'aria-haspopup': 'dialog', onclick: () => openRow(s.id) },
          h('div', { class: 'plan-name-row' },
            h('div', { class: 'plan-name' }, spotMark(s, placeLookupSync()), ' ', s.name),
            s.pinned ? h('span', { class: 'plan-pinned', role: 'img', 'aria-label': '已釘住' }, '📌') : null),
          timeTxt ? h('div', { class: 'plan-time' }, `🕘 ${timeTxt}`) : null,
          h('div', { class: 'plan-eta', hidden: true }),
        ),
        h('div', { class: 'plan-updown' }, up, down),
      ),
      box,
    );
  }

  // 點那一站：改時間、搬到別天、刪除那張面板；這一頁自己的三顆是看地圖、任務、釘住
  function openRow(id) {
    const s = store.get(id);
    if (!s) return;
    const n = store.questsOf(id).length, map = mapsSearchUrl(s);
    openStop(tripId, id, [
      map && { icon: 'map', label: '看地圖', href: map },
      { icon: 'camera', label: n ? `任務・${n}` : '任務', onclick: () => openQuests(id) },
      { icon: '📌', label: s.pinned ? '已釘住' : '釘住', on: !!s.pinned, onclick: async () => {
        await store.patch(id, { pinned: !s.pinned });
        toast(s.pinned ? '不釘了，排順序時會一起排' : '釘住了，排順序時不會動它');
      } },
    ].filter(Boolean));
  }
  function openQuests(id) {
    const box = list.querySelector(`.plan-row[data-id="${CSS.escape(id)}"] .plan-quests`);
    if (!box) return;
    fillQuestBox(box, store.get(id));
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest', behavior: document.documentElement.classList.contains('reduce-motion') ? 'auto' : 'smooth' });
  }

  // 任務層級的編輯 / 刪除 / 新增 —— 景點頁把這些拿掉了（長輩會誤按），全部集中到這裡。
  // 只重繪這一塊，不整頁重畫，不然每改一筆展開的任務清單就收起來了。
  function fillQuestBox(box, s) {
    const redraw = () => fillQuestBox(box, s);
    const qs = store.questsOf(s.id);
    mount(box,
      h('div', { class: 'pq-head' }, h('b', {}, `拍照任務（${qs.length}）`), h('button', { class: 'tag-btn', onclick: () => { box.hidden = true; } }, '收起')),
      ...(qs.length ? qs.map((q) => {
        const n = store.submissionsOf(q.id).length;
        return h('div', { class: 'pq-row' },
          h('div', { class: 'pq-main' },
            h('div', { class: 'pq-title' }, q.title),
            q.hint ? h('div', { class: 'muted sm' }, q.hint) : null,
            n ? h('div', { class: 'muted sm' }, `已有 ${n} 張照片`) : null,
          ),
          h('div', { class: 'pq-btns' },
            h('button', { class: 'tag-btn', onclick: async () => {
              const got = await editQuestForm(q);
              if (!got) return;
              await store.patch(q.id, got);
              toast('已更新'); redraw();
            } }, '編輯'),
            h('button', { class: 'tag-btn danger', onclick: async () => {
              const msg = n ? `刪除任務「${q.title}」？它的 ${n} 張照片也會一起刪除。` : `刪除任務「${q.title}」？`;
              if (!await confirmDialog(msg, { danger: true, okLabel: '刪除' })) return;
              for (const sub of store.submissionsOf(q.id)) await store.deleteSubmission(sub.id);
              await store.remove(q.id);
              toast('已刪除'); redraw();
            } }, '刪除'),
          ),
        );
      }) : [h('p', { class: 'muted sm', style: 'margin:4px 2px 10px' }, '這個景點還沒有任務')]),
      h('button', { class: 'btn btn-soft btn-block', onclick: async () => {
        if (await addQuestDialog(tripId, s.id)) redraw();
      } }, '＋ 新增任務'),
    );
  }

  // ---------- 大按鈕操作 ----------
  // 同一個地方連按＝同一站一直往前（往後）。頁面頂端捲不動、那一站停不在手指底下時，第二下會按到換過來的那一站，等於換回去。
  let last = null;
  function press(s, dir, e) {
    const now = performance.now();
    const again = last && last.dir === dir && now - last.at < 900 && Math.abs(e.clientX - last.x) < 24 && Math.abs(e.clientY - last.y) < 24;
    const it = (again && store.get(last.id)) || s;
    last = { id: it.id, dir, at: now, x: e.clientX, y: e.clientY };
    const sel = `[aria-label="${dir < 0 ? '往前移' : '往後移'}"]`;
    return nudge(it, dir, { key: it.id, sel, top: e.currentTarget.getBoundingClientRect().top });
  }
  async function nudge(s, dir, at) {
    const inDay = store.spotsOf(tripId).filter((x) => (x.day || 1) === (s.day || 1));
    const i = inDay.findIndex((x) => x.id === s.id);
    const j = i + dir;
    if (j < 0 || j >= inDay.length) return;
    // 2026-12-10：整天照新順序重新編號。原本只改這兩筆的 order 成 i、j，
    // 同一天的 order 不是 0..n-1（兩台手機各加一筆而同號、刪過景點留下空號）時，
    // 其他站的舊號會比 i、j 大或相同，移完排起來不是使用者按的那個順序。
    const seq = inDay.slice();
    [seq[i], seq[j]] = [seq[j], seq[i]];
    await renumberSeq(seq);
    draw(at);
  }

  // 依給定的順序把整天編成 0..n-1，只改號碼不同的；回傳改了哪些（id → 改前的 order），給復原用
  async function renumberSeq(seq) {
    const moved = seq.map((s, k) => [s, k]).filter(([s, k]) => s.order !== k);
    if (moved.length) await store.writeAll([], moved.map(([s, k]) => [s.id, { order: k }]));   // 一次寫完：一筆一筆寫的話，中間會看到排到一半的樣子
    return new Map(moved.map(([s]) => [s.id, { order: s.order }]));
  }


  async function renumberDay(day) {
    const inDay = store.spotsOf(tripId).filter((x) => (x.day || 1) === day);
    for (let i = 0; i < inDay.length; i++) {
      if (inDay[i].order !== i) await store.patch(inDay[i].id, { order: i });
    }
  }

  function addDay() { explicitDays = totalDays() + 1; pushDates(); draw(); toast(`現在共 ${totalDays()} 天`); }
  function removeLastDay() {
    const days = totalDays();
    if (days <= 1) { toast('至少要有一天'); return; }
    if (maxSpotDay() >= days) { toast('最後一天還有景點，先把它們搬走'); return; }
    explicitDays = days - 1;
    pushDates();
    draw();
    toast(`現在共 ${totalDays()} 天`);
  }

  // ---------- 移動時間與時刻鏈（規劃第 2 批） ----------
  // 一天一個 OSRM /table 矩陣請求（FOSSGIS），之後拖拉重排全部從快取算；
  // 失敗或沒座標退回直線×係數。UI 一律「約」，估算來源標得更明白。
  // 交通切換移除後內部一律用 drive 估（排序看的是相對距離，模式不影響結論）
  function dayMode() { return 'drive'; }

  // 一天的時刻鏈。當天沒有任何景點填「幾點到」時，chainTimes 的第一站 arrive 是 null，
  // 整天推不出任何時刻 —— 而「一個時間都沒填」正是最常見的情況。所以用「這一天幾點出發」
  // 當起點（使用者可以改，存 trip.dayStarts）並回報 assumedStart，讓畫面講出來。
  //
  // **推算出來的時刻不寫進資料**（三代理 3:0 的決議）：它是推導值，而且每台裝置算出來
  // 的可能不同（OSRM 或降級估算）。寫進去會讓機器算的東西偽裝成使用者的意圖，還會在
  // 同步管道裡製造永不停止的雜訊。使用者按「這樣改」時，寫的是他確認過的那一個值。
  //
  // v1.150.0：「幾點出發」是從住宿出門的時刻。那一段在行程分頁選過怎麼去、也有分鐘（lead）→ 第 1 站幾點到＝出發＋那一段。
  // 第 1 站自己填了幾點到的不動。lead 也一起回去，第 1 站上面寫一行。
  function chainForDay(inDay, m, trip, d) {
    const opt = { storedMin: storedLegMin };          // v1.114：存著的約略交通時間優先（有開 Google 的行程）
    const inn = stayEnds(trip, d, inDay).out, lead = inn ? storedLegMin(inn, inDay[0]) : null;
    const raw = chainTimes(inDay, m, dayMode(), opt);
    if (raw.length && raw[0].arrive != null) return { chain: raw, assumedStart: false, inn, lead };
    const seed = inDay.map((x, i) => (i === 0 ? { ...x, startMin: dayStartOf(trip, d) + (lead || 0) } : x));
    // 沒有人設過幾點出發（用預設的 09:00）又加上約略的一段：之後的遲到只說「可能」，不進 ⚠ 清單
    const softStart = lead != null && !Number.isFinite(((trip && trip.dayStarts) || {})[String(d)]);
    const out = chainTimes(seed, m, dayMode(), { ...opt, softStart });
    // 第一站的時刻是我們塞進去的，不是使用者填的 —— 把 fixed 拿掉，
    // 畫面才會把它讀成「約 07:30」而不是一個確定的約定。
    if (out.length) out[0] = { ...out[0], fixed: false, seeded: true };
    return { chain: out, assumedStart: true, inn, lead };
  }

  async function dayMatrix(inDay) {
    const mode = dayMode();
    const coordIdx = [];
    const pts = [];
    inDay.forEach((sp, i) => { if (sp.lat != null && sp.lng != null) { coordIdx.push(i); pts.push({ lat: sp.lat, lng: sp.lng }); } });
    let sub = null;
    if (pts.length >= 2) sub = await travelMatrix(pts, mode);
    const n = inDay.length;
    const sec = Array.from({ length: n }, () => Array(n).fill(null));
    if (sub) {
      coordIdx.forEach((gi, a) => coordIdx.forEach((gj, b) => { sec[gi][gj] = sub.sec[a][b]; }));
    }
    return { sec, src: sub ? sub.src : 'est', full: pts.length === n && n >= 2 };
  }

  // 「先用 X 推算」的 X：90 → 「1 小時 30 分」。fmtDur 吃的是秒。
  const fmtStay = (min) => (Number.isFinite(min) ? fmtDur(min * 60) : '1 小時');

  // v1.73.2：世代守衛。開頭的「先全部移除」擋不住並發 —— 兩次呼叫都先清空、
  // 各自 await，然後都 append，畫面上就多出重複的列。每個 await 之後檢查一次，
  // 被後來的呼叫取代就直接放棄（後來那次會畫出完整的結果）。
  let annotateGen = 0;
  async function annotateTravel() {
    const gen = ++annotateGen;
    // 類別停留時間要讀 data/themes.json。這一頁原本沒載主題資料，
    // 不載的話 stayForSpot 會靜默退回 60，整個對照表等於沒作用。
    await loadThemes().catch(() => {});
    if (gen !== annotateGen) return;
    const t2 = store.get(tripId) || t;
    list.querySelectorAll('.plan-conflict').forEach((x) => x.remove());
    const spots = store.spotsOf(tripId);
    const days = totalDays();
    let anyEst = false, anyOsrm = false;
    let anyStored = false, anyCalc = false;          // v1.116.0：實際畫出來的移動小標是哪一種（有開 Google 的行程照這個講）
    const noCoordDays = [];
    for (let d = 1; d <= days; d++) {
      const inDay = spots.filter((x) => (x.day || 1) === d).sort((a, b) => (a.order || 0) - (b.order || 0));
      if (!inDay.length) continue;
      const m = await dayMatrix(inDay);
      if (gen !== annotateGen) return;
      if (m.src === 'est') anyEst = true; else anyOsrm = true;
      if (!m.full && inDay.length >= 2) noCoordDays.push(d);   // v1.73.2：斷鏈的原因
      const { chain, assumedStart, inn, lead } = chainForDay(inDay, m, t2, d);
      const conflicts = timeConflicts(inDay);
      // 連鎖項目收斂回根因 —— 這一條 dayIssues 裡已經做了（covered），但行程頁
      // 那一列是各自渲染的。實測：訂位 11:30 的餐廳被拖到 14:00 的老街後面，
      // 同一列會同時出現「⚠ 比預定晚 4 小時 3 分」與「順序可能排反了」——
      // 兩個警告講同一件事，而且「晚 4 小時」對這個情境是胡說八道。
      const conflicted = new Set(conflicts.map((c) => c.id));
      ISSUES.set(tKey(tripId, d), { list: dayIssues(inDay, chain, conflicts), assumedStart });
      chain.forEach((c, i) => {
        const row = list.querySelector(`.plan-row[data-id="${c.id}"]`);
        if (!row) return;
        // 兩點之間的移動小標（插在這一列前面）
        row.querySelector('.plan-travel-note')?.remove();
        if (i === 0 && lead != null) row.prepend(h('div', { class: 'plan-travel-note stored' }, `↓ 從住宿 ${LEG_LABEL[legModeOf(inn, inDay[0])]} 約 ${fmtDur(lead * 60)}`));
        else if (i > 0 && c.longHaul) {
          // 跨區：開車估算沒有意義（北海道到京都是搭飛機/新幹線），明講、不給數字
          row.prepend(h('div', { class: 'plan-travel-note far' },
            c.longHaul.crossSea
              ? `✈️ 跨海移動（直線約 ${c.longHaul.km} 公里）— 開車到不了，交通方式請自行安排`
              : `✈️ 跨區移動（直線約 ${c.longHaul.km} 公里）— 通常搭飛機或高鐵／新幹線，交通請自行安排`));
        } else if (i > 0 && c.travel != null && c.stored) {
          // v1.114：存著的約略時間（交通方式是使用者的或自動帶的），照行程分頁那一句講
          anyStored = true;
          const md = legModeOf(inDay[i - 1], inDay[i]);
          row.prepend(h('div', { class: 'plan-travel-note stored' }, `↓ ${md ? LEG_LABEL[md] + ' ' : ''}約 ${fmtDur(c.travel)}`));
        } else if (i > 0 && c.travel != null) {
          anyCalc = true;
          const tr = (TRANSIT.get(tKey(tripId, d)) || { legs: new Map() }).legs.get(c.id);
          if (tr) {
            // 大眾運輸是「實際班次」，開車是「估算」—— 兩個要看得出差別，不能混成一句
            // Routes 回的 duration 是門到門的總時間，**已經含走路**。
            // 寫成「26 分・走路 15 分」會被讀成 26＋15 —— 截圖看才看出來的。
            const bits = [`🚆 大眾運輸 ${fmtDur(tr.sec)}`
              + (tr.walkSec > 60 ? `（含走路 ${fmtDur(tr.walkSec)}）` : '')];
            if (tr.transfers > 0) bits.push(`轉乘 ${tr.transfers} 次`);
            const note = h('div', { class: 'plan-travel-note transit' }, bits.join('・'));
            for (const ln of tr.lines.slice(0, 3)) {
              const emo = VEHICLE_EMOJI[ln.vehicle] || '🚌';
              const seg = [ln.name, ln.from && ln.to ? `${ln.from} → ${ln.to}` : '', ln.depart ? `${ln.depart} 發車` : '']
                .filter(Boolean).join('・');
              if (seg) note.append(h('div', { class: 'plan-transit-line' }, `${emo} ${seg}`));
            }
            note.append(h('div', { class: 'plan-transit-drive' }, `（開車估算 ${fmtDur(c.travel)}）`));
            row.prepend(note);
          } else {
            row.prepend(h('div', { class: 'plan-travel-note' }, `↓ 移動約 ${fmtDur(c.travel)}`));
          }
        }
        const eta = row.querySelector('.plan-eta');
        if (!eta) return;
        const bits = [];
        if (c.arrive != null && !c.fixed) {
          bits.push(c.leave != null ? `約 ${fmtRange(c.arrive, c.leave)}` : `約 ${fmtMin(c.arrive)} 到`);
        }
        // 遲到分軟硬（v1.67，三代理一致要求）：這個數字只要上游用過任何估算就不該當警告。
        // 車程可能是直線 ×1.4 猜的、上一站的停留可能是我們自己猜的 60 分 ——
        // 拿這種數字對長輩說「你趕不上」，錯一次他以後就不看了。
        if (c.late > 0 && !conflicted.has(c.id)) {
          const dur = c.late >= 60 ? fmtDur(c.late * 60) : c.late + ' 分';
          bits.push(c.lateSoft ? `可能有點趕（推算晚 ${dur}，含估算）` : `⚠ 比預定晚 ${dur}`);
        }
        // 每一站都可能有這一句，寫短、整塊換行（v1.146.0；原本「（停留未設，先用 1 小時 30 分推算）」320 寬要折三行、斷在字中間）
        if (c.stayAssumed) bits.push(chunk(`停留推估 ${fmtStay(c.stayUsed)}`));
        mount(eta, ...bits.flatMap((b, k) => (k ? ['　', b] : [b])));
        eta.hidden = !bits.length;
        eta.classList.toggle('warn', c.late > 0 && !c.lateSoft && !conflicted.has(c.id));
      });

      // 使用者自己填的時間互相矛盾 —— 這一條完全不看車程與假設停留，所以永遠報得起。
      // 貼在「比較晚的那一站」上，位置就在使用者心裡那張行程表的正確位置。
      for (const cf of conflicts) {
        const row = list.querySelector(`.plan-row[data-id="${cf.id}"]`);
        const eta = row && row.querySelector('.plan-eta');
        if (!eta) continue;
        const who = cf.prevName ? `「${cf.prevName}」` : '前一站';
        const el = h('div', { class: 'plan-conflict', 'data-for': cf.id },
          cf.kind === 'order'
            ? `⚠️ 這一站訂 ${fmtMin(cf.at)}，比排在前面的${who} ${fmtMin(cf.prevAt)} 還早 —— 順序可能排反了`
            : `⚠️ ${who} ${fmtMin(cf.prevAt)} 停到 ${fmtMin(cf.prevEnd)}，但這一站訂 ${fmtMin(cf.at)}`);
        eta.after(el);
      }
    }
    // 每一天的分隔列補兩顆：出發時刻與檢查結果
    list.querySelectorAll('.pd-start, .pd-check').forEach((x) => x.remove());
    for (let d = 1; d <= days; d++) {
      const div = list.querySelector(`.plan-divider[data-day="${d}"]`);
      const st = ISSUES.get(tKey(tripId, d));
      if (!div || !st) continue;
      const t3 = store.get(tripId) || t;
      const startMin = dayStartOf(t3, d);
      // 只有「這一天完全沒人填時間」時才出現 —— 有人填了就以他填的為準，不要多嘴
      if (st.assumedStart) {
        div.append(h('button', {
          class: 'btn btn-ghost pd-start', dataset: { day: String(d) },
          title: '這一天幾點出發（推算時刻用的起點）',
          onclick: () => setDayStart(d),
        }, `🕘 ${fmtMin(startMin)} 出發`));
      }
      const hard = st.list.filter((x) => !x.note);
      if (st.list.length) {
        div.append(h('button', {
          class: 'btn btn-soft pd-check' + (hard.length ? ' has-issue' : ''), dataset: { day: String(d) },
          onclick: () => checkDay(d),
        }, hard.length ? `⚠️ 檢查（${hard.length}）` : '🔎 檢查這一天'));
      }
    }

    // 大眾運輸用了假設的出發時間 → 講出來，不要讓人以為那是他自己設的
    list.querySelectorAll('.plan-transit-note').forEach((x) => x.remove());
    for (let d = 1; d <= days; d++) {
      const st = TRANSIT.get(tKey(tripId, d));
      if (!st || !st.legs.size) continue;
      const div = list.querySelector(`.plan-divider[data-day="${d}"]`);
      if (!div) continue;
      const msgs = [`🚆 班次是 ${st.date} 查到的實際時刻（Google）`];
      if (st.assumedStart) msgs.push(`這一天沒有設定時間，從早上 ${Math.floor(DAY_START_DEFAULT / 60)} 點開始推算`);
      if (st.tz.guessed) msgs.push('⚠ 認不出這趟的時區，用了這支手機的時區 —— 時間可能差幾小時');
      div.after(h('div', { class: 'plan-transit-note' }, msgs.join('。')));
    }

    const note = list.querySelector('.plan-src-note');
    note?.remove();
    const calcSrc = anyEst && !anyOsrm ? '用直線距離' : '依開放路網（OSRM）';
    if (gTrip) {
      // v1.116.0：有開 Google 的行程，移動時間多半是加入時自動查的約略時間——舊那句「粗略估計、不含大眾運輸」會誤導
      const msg = anyStored && anyCalc
        ? `標了交通方式的是自動查的約略時間；其餘是${calcSrc}粗略估計的。`
        : anyStored ? '移動時間是自動查的約略時間，可以在行程分頁的「怎麼去」修改。'
          : anyCalc ? `移動時間是${calcSrc}粗略估計的，不含大眾運輸、等車、塞車。` : '';
      if (msg) list.append(h('p', { class: 'form-hint plan-src-note' }, msg));
    } else if (anyEst || anyOsrm) {
      list.append(h('p', { class: 'form-hint plan-src-note' },
        `移動時間是${anyEst && !anyOsrm ? '用直線距離' : '依開放路網（OSRM）'}粗略估計的，`
        + '不含大眾運輸、等車、塞車。'));
    }
    // v1.73.2：沒有座標的景點會讓時刻推算從那裡斷掉（那是正確的 —— 不知道在哪裡就
    // 算不出車程）。但以前畫面上完全不講，使用者只看到「後面幾站沒有時間」而不知道
    // 為什麼、也不知道怎麼辦。dayMatrix 一直都算了 `full`，只是沒有人用。
    if (noCoordDays.length && !gTrip) {
      list.append(h('p', { class: 'form-hint plan-src-note' },
        `第 ${noCoordDays.join('、')} 天有景點沒位置，推算會斷掉 —— `
        + '按「📍 自動找出景點位置」補齊。'));
    }
  }

  // 「這一天幾點出發」。這是使用者自己設的值，寫進 trip.dayStarts 並同步 —— 全家看到同一份。
  async function setDayStart(d) {
    const t3 = store.get(tripId);
    const cur = dayStartOf(t3, d);
    const v = await promptDialog(`第 ${d} 天大概幾點出發？`, { value: fmtMin(cur), placeholder: '09:00' });
    if (v === null) return;
    const m = String(v).match(/^(\d{1,2})[:：]?(\d{2})$/);
    if (!m) { toast('請填像 09:00 這樣的時間'); return; }
    const min = +m[1] * 60 + +m[2];
    if (!(min >= 0 && min < 1440)) { toast('時間不對'); return; }
    await store.patch(tripId, { dayStarts: { ...(t3.dayStarts || {}), [String(d)]: min } });
    toast(`第 ${d} 天從 ${fmtMin(min)} 開始推算`);
    draw();
  }

  // 「檢查這一天」：預覽 + 逐條套用。
  //
  // 三個設計決定都是代理點名的：
  //  · **每套用一條就重新偵測**。問題大多是鏈式的（第 3 站晚 40 分和第 5 站晚 55 分
  //    常常是同一個延遲在傳播），修好第一條後面的建議值就過期了。重新偵測是零網路
  //    （chainTimes 是純函式、travelMatrix 的 canonical() 保證重排不觸發新請求）。
  //  · **但存活的項目不重新排序、不重新編號** —— 長輩會找不到剛剛在看的那一條。
  //    已解決的原地變成「✓ 已解決」，不無聲消失。
  //  · **套用當下重讀記錄比對**。plan.js 原本沒有訂閱 store，而前景每 20 秒就 pull 一次；
  //    旅伴的修改進了 IndexedDB 但畫面不動，按下去就會用預覽時算的舊值蓋掉他。
  async function checkDay(d) {
    const inDay0 = store.spotsOf(tripId).filter((x) => (x.day || 1) === d)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    const stamps = new Map(inDay0.map((sp) => [sp.id, sp.updatedAt || 0]));
    // 已經處理掉的項目要**累積**，不是每次只留最新的一條 —— 代理明確要求「已解決的
    // 原地變成 ✓，不無聲消失」，長輩才找得到剛剛在看的那一條。
    // 每一條各自帶自己的復原快照：一顆「復原」只還原它自己那一次的修改，
    // 不會把前面幾條一起倒回去（按鈕就長在那一列上，語意必須一致）。
    const solved = [];                            // [{ title, undo: Map(spotId → 套用前的欄位) }]
    const box = h('div', {});

    const rerun = async () => {
      const inDay = store.spotsOf(tripId).filter((x) => (x.day || 1) === d)
        .sort((a, b) => (a.order || 0) - (b.order || 0));
      const m = await dayMatrix(inDay);
      const { chain, assumedStart } = chainForDay(inDay, m, store.get(tripId), d);
      return { inDay, list: dayIssues(inDay, chain, timeConflicts(inDay)), assumedStart };
    };

    const restamp = () => { for (const sp of store.spotsOf(tripId)) stamps.set(sp.id, sp.updatedAt || 0); };

    const paint = async () => {
      const { inDay, list, assumedStart } = await rerun();
      const kids = [];
      if (assumedStart) {
        kids.push(h('p', { class: 'sm muted' },
          `這一天沒有人填「幾點到」，下面的時刻是從 ${fmtMin(dayStartOf(store.get(tripId), d))} 出發推算的。`));
      }
      solved.forEach((done, si) => {
        kids.push(h('div', { class: 'chk-item done' },
          h('div', { class: 'chk-t' }, '✓ ' + done.title),
          h('div', { class: 'chk-a' }, '已改好'),
          h('button', { class: 'btn btn-ghost sm-btn', onclick: async () => {
            for (const [id, prev] of done.undo) await store.patch(id, prev);
            solved.splice(si, 1);
            restamp();                            // 復原本身也是一次寫入，時間戳要跟上
            draw();
            await paint();
            toast('已復原');
          } }, '復原')));
      });
      const show = list.slice(0, MAX_SHOWN);
      for (const it of show) {
        kids.push(h('div', { class: 'chk-item' + (it.note ? ' note' : '') },
          h('div', { class: 'chk-t' }, (it.note ? '🕛 ' : '⚠️ ') + it.title),
          h('div', { class: 'chk-a' }, it.advice),
          h('div', { class: 'chk-btns' },
            it.fix ? h('button', { class: 'btn btn-primary sm-btn', onclick: () => applyFix(it) }, '這樣改') : null,
            h('button', { class: 'btn btn-ghost sm-btn', onclick: () => dismiss(it) }, '這樣沒關係'))));
      }
      if (list.length > MAX_SHOWN) {
        kids.push(h('p', { class: 'sm muted' }, `還有 ${list.length - MAX_SHOWN} 項待處理。`));
      }
      if (!list.length && !solved.length) kids.push(h('p', {}, '這一天看起來沒問題 👍'));
      else if (!list.length) kids.push(h('p', { class: 'sm muted' }, '都處理好了 👍'));
      box.replaceChildren(...kids);
      void inDay;
    };

    // 套用前重讀：旅伴剛剛改過就不寫，改成重新檢查並說明
    const stale = (ids) => {
      for (const id of ids) {
        const cur = store.getRaw ? store.getRaw(id) : store.get(id);
        if (!cur) return true;
        if ((cur.updatedAt || 0) !== (stamps.get(id) || 0)) return true;
      }
      return false;
    };

    const applyFix = async (it) => {
      const touched = it.fix.type === 'swap' ? [it.fix.a, it.fix.b] : [it.fix.id];
      if (stale(touched)) {
        toast('旅伴剛剛改過這個景點，已重新檢查');
        restamp();
        await paint();
        return;
      }
      const mine = new Map();                     // 這一次改了哪些欄位（只給這一列的「復原」用）
      if (it.fix.type === 'swap') {
        // 2026-12-10：兩站 order 相同（兩台手機各加一筆）時「互換 order」等於沒動 —— 改成在整天的順序裡
        // 對調這兩站再重新編號；復原照舊只還原這一次改到的號碼
        const seq = store.spotsOf(tripId).filter((x) => (x.day || 1) === d);
        const ia = seq.findIndex((x) => x.id === it.fix.a), ib = seq.findIndex((x) => x.id === it.fix.b);
        if (ia >= 0 && ib >= 0) [seq[ia], seq[ib]] = [seq[ib], seq[ia]];
        for (const [id, prev] of await renumberSeq(seq)) mine.set(id, prev);
      } else if (it.fix.type === 'stay') {
        const sp = store.get(it.fix.id);
        mine.set(sp.id, { stayMin: sp.stayMin ?? null, endTime: sp.endTime || '' });
        // endTime 是舊的字串欄位，跟 stayMin 同一個欄位組；不清掉會讓 spotTimes 讀到舊值
        await store.patch(sp.id, { stayMin: it.fix.stayMin, endTime: '' });
      }
      solved.push({ title: it.title, undo: mine });
      restamp();
      draw();
      await paint();
    };

    // 「這樣沒關係」：只寫本機旗標。`_` 開頭的欄位不觸發同步（store.patch 的既有規則），旅伴照樣看得到這一條；
    // 要等自己之後又改了同一站，才會跟著那次修改一起送過去。收到同步的資料時會留著（store.js 的 importRecords）。
    // 帶簽章 —— 使用者之後改了時間，問題會重新出現。
    const dismiss = async (it) => {
      const sp = store.get(it.id);
      if (sp) await store.patch(sp.id, { _ok: { ...(sp._ok || {}), [it.kind]: issueSig(it) } });
      restamp();
      draw();
      await paint();
    };

    await paint();
    await modal({ title: `第 ${d} 天`, body: box, actions: [{ label: '關閉', value: null, primary: true }] });
    draw();
  }

  // 「🚆 大眾運輸」：一段一段序列查 Google Routes。
  //
  // 為什麼不能一次查一整天：大眾運輸的答案取決於幾點出發，而第 n+1 段的出發時間
  // 要等第 n 段查完才知道。所以只能接力，也因此要花好幾秒 —— 這是使用者按下去
  // 才做的事，不是背景自動跑的（開車估算才是背景跑的那個）。
  async function runTransit(d) {
    const btn = list.querySelector(`.pd-transit[data-day="${d}"]`);
    const setLabel = (x) => { if (btn) btn.textContent = x; };
    const t2 = store.get(tripId);
    const inDay = store.spotsOf(tripId).filter((x) => (x.day || 1) === d)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    const pairs = [];
    for (let i = 1; i < inDay.length; i++) {
      const a = inDay[i - 1], b = inDay[i];
      if (a.lat != null && b.lat != null && !longHaul(a, b)) pairs.push([a, b, i]);
    }
    if (!pairs.length) { toast('這一天沒有可查的路段（要有座標、非跨區）'); return; }

    if (!t2.startDate) { toast('先設旅程日期，才查得到班次'); return; }
    const at = parseISO(t2.startDate);
    at.setDate(at.getDate() + d - 1);
    const date = toISO(at);

    const budget = await mapsBudget(tripId);
    if (budget.noKey) { toast('還沒設定地圖金鑰'); return; }
    if (!budget.ok) {
      toast(`這個月的查詢次數用完了（${budget.used}/${budget.cap}）—— 可以到旅程設定調高上限`);
      return;
    }
    if (budget.used + pairs.length > budget.cap) {
      const go = await confirmDialog(
        `這一天要查 ${pairs.length} 段，但這個月只剩 ${Math.max(0, budget.cap - budget.used)} 次額度。\n\n`
        + '要先到旅程設定調高上限嗎？', { okLabel: '還是先查', cancelLabel: '先不要' });
      if (!go) return;
    }

    const key = await getMapsKey(tripId);
    const first = inDay.find((x) => x.lat != null) || inDay[0];
    const tz = tzOffsetFor(first.lat, first.lng, t2.country);

    // 出發時刻：照 v1.67 的時刻鏈推。當天完全沒有人填「幾點到」時，用早上 9 點當
    // 起點並在畫面上講出來 —— 不講的話使用者會以為那是他自己設的。
    const m = await dayMatrix(inDay);
    const { chain, assumedStart } = chainForDay(inDay, m, t2, d);

    const entry = { legs: new Map(), assumedStart, tz, date, at: Date.now() };
    TRANSIT.set(tKey(tripId, d), entry);

    let done = 0, calls = 0, firstErr = '';
    let clock = chain[0].leave;                       // 目前這一刻（分鐘，可跨日）
    for (const [a, b, i] of pairs) {
      setLabel(`查詢中… ${done + 1}/${pairs.length}`);
      const departMin = Number.isFinite(clock) ? clock : (chain[i - 1].leave ?? dayStartOf(t2, d));
      const at = rfc3339(date, departMin, tz.offset);
      if (!at) break;
      if (new Date(at).getTime() < Date.now()) {
        firstErr = '這一天已經過了（或時間已經過去）—— 大眾運輸只查得到未來的班次';
        break;
      }
      const r = await transitLeg(a, b, at, key);
      // v1.73.1：以前是整個迴圈跑完才 addMapsCalls(tripId, calls)，中途關掉分頁
      // 就完全不入帳。nearby.js 已經改成「先記帳再看結果作不作廢」（v1.70.1），
      // 這裡沒有跟上。保險絲寧可算得緊一點，不能漏。
      if (!r.cached) { calls++; await addMapsCalls(tripId, 1).catch(() => {}); }
      if (r.ok) {
        entry.legs.set(b.id, { ...r, departMin });
        // 下一段從「這一段到站 + 這一站的停留」開始
        const stay = chain[i].stayUsed ?? 60;
        clock = departMin + Math.round(r.sec / 60) + stay;
      } else {
        if (!firstErr) firstErr = transitErr(r.reason);
        // v1.73.1：`timeout` 以前不在中止清單裡，而 transitLeg 的逾時是 15 秒。
        // 19 個景點的一天＝18 段，Google 停住不回應時 18 × 15 秒 = 4 分 30 秒，
        // 按鈕停在「查詢中… n/18」而且沒有取消鍵 —— 那正是長輩出國在用的網路狀態。
        if (r.reason === 'key' || r.reason === 'quota' || r.reason === 'network' || r.reason === 'timeout') break;
        clock = null;                                  // 這一段沒查到，後面的推算就不準了
      }
      done++;
    }
    setLabel('🚆 大眾運輸');
    if (!entry.legs.size) { toast(firstErr || '這一天查不到大眾運輸班次'); TRANSIT.delete(tKey(tripId, d)); }
    else if (firstErr) toast(`查到 ${entry.legs.size} 段；其餘：${firstErr}`);
    await annotateTravel().catch(() => {});
  }

  function transitErr(reason) {
    return ({
      key: '金鑰被拒 —— 請到旅程設定確認 Routes API 已啟用、參照網址限制允許這個網站',
      quota: 'Google 說太頻繁了，等一下再試',
      network: '連不上 Google（可能沒有網路）',
      timeout: 'Google 太久沒回應（15 秒），等一下再試',
      badtime: '這個時間查不到（多半是出發時間已經過去）',
      none: '這一段查不到大眾運輸路線（可能沒有班次或距離太近）',
    })[reason] || '查詢失敗（' + reason + '）';
  }

  // 建議順序的清單（兩種排法共用；placeicontest 登記的那一處）
  const optList = (seq) => h('ol', { class: 'opt-list' }, ...seq.map((sp) => h('li', {},
    sp.pinned ? '📌 ' : '', spotMark(sp, placeLookupSync()), ' ', sp.name)));

  // 「✨ 排順序」：最近鄰 + 2-opt，📌 不動；永遠先預覽、按套用才寫入
  async function suggestDay(d) {
    const inDay = store.spotsOf(tripId).filter((x) => (x.day || 1) === d).sort((a, b) => (a.order || 0) - (b.order || 0));
    if (gTrip) return suggestDayGoogle(d, inDay);
    const noCoord = inDay.filter((x) => x.lat == null || x.lng == null).length;
    if (noCoord) {
      toast(`還有 ${noCoord} 個景點沒有座標 —— 先按「📍 自動找出景點位置」再排`, 4200);
      return;
    }
    const m = await dayMatrix(inDay);
    const r = suggestOrder(inDay, { sec: m.sec });
    if (!r.changed) { toast('目前的順序已經很順了，不用改'); return; }
    const seq = r.order.map((i) => inDay[i]);
    // 跨區段的「開車時間」不算進總移動（算了只會誤導）；另外提醒這天可能太滿
    const legStats = (ord) => {
      let sec = 0, far = 0;
      for (let i = 1; i < ord.length; i++) {
        const t = m.sec[ord[i - 1]][ord[i]];
        if (longHaul(inDay[ord[i - 1]], inDay[ord[i]], t)) far++;
        else sec += t || 0;
      }
      return { sec, far };
    };
    const sb = legStats(inDay.map((_, i) => i)), sa = legStats(r.order);
    const ok = await modal({
      title: `第 ${d} 天的建議順序`,
      body: h('div', {},
        h('p', { class: 'sm muted', style: 'margin:0 0 8px' },
          sa.far
            ? `跨區以外的移動約 ${fmtDur(sa.sec)}（粗略估計，另有 ${sa.far} 段跨區移動未計）`
            : `總移動約 ${fmtDur(sb.sec)} → ${fmtDur(sa.sec)}（粗略估計）`),
        sa.far ? h('p', { class: 'plan-eta warn', style: 'margin:0 0 8px' },
          '⚠ 這一天有跨區移動，可能安排得太滿 —— 交通方式與時間請自行確認。') : null,
        optList(seq),
        h('p', { class: 'form-hint' }, '📌 釘住的不會動。'),
      ),
      actions: [
        { label: '先不要', value: false },
        { label: '套用這個順序', value: true, primary: true },
      ],
    });
    if (!ok) return;
    for (let i = 0; i < seq.length; i++) {
      if (seq[i].order !== i) await store.patch(seq[i].id, { order: i });
    }
    toast('已套用，時間有衝突的會標 ⚠');
    draw();
  }

  // v1.116.0：有開 Google 的行程也能排順序（Yolin 願景四點之一）。
  // 座標用這支手機暫存的 Google 座標（js/gcoords.js，30 天內；缺的先向 Worker 既有的 coords 取）。
  // 條款的界線：座標只在這支手機的記憶體裡算直線距離（route.js 的 estimateSec）——
  //   不送去 OSRM 等第三方路網、不寫進景點記錄、不畫在免費地圖上；寫回的只有使用者按「套用」後的先後順序。
  // 沒有 Google 地點、或這次取不到座標的站，當成釘住、維持原位，預覽裡點名說明。
  async function suggestDayGoogle(d, inDay) {
    const pids = inDay.map((s) => googlePlaceIdOf(s));
    let coords = new Map();
    if (pids.some(Boolean)) {
      try {
        const [gcMod, mpMod] = await Promise.all([import('../gcoords.js'), import('../mapsproxy.js')]);
        const mp = await mpMod.live();
        ({ coords } = await gcMod.live().ensure(pids.filter(Boolean), (ids) => mp.coords(tripId, ids)));
      } catch { coords = new Map(); }
    }
    const pos = pids.map((p) => (p && coords.get(p)) || null);
    const okN = pos.filter(Boolean).length;
    const stay = inDay.filter((_, i) => !pos[i]);
    if (okN < 2) {
      toast(navigator.onLine === false
        ? '沒有網路，取不到景點位置 —— 連上網路再排'
        : '這一天有位置的景點不到兩個，排不了順序', 4200);
      return;
    }
    const n = inDay.length;
    const sec = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) =>
      (i !== j && pos[i] && pos[j]) ? estimateSec(pos[i], pos[j], dayMode()) : 0));
    const virt = inDay.map((s, i) => ({ pinned: !!s.pinned || !pos[i] }));
    const r = suggestOrder(virt, { sec });
    if (!r.changed) {
      toast(stay.length ? `目前的順序已經很順了（${stay.length} 個沒位置的站沒算進去）` : '目前的順序已經很順了，不用改');
      return;
    }
    const seq = r.order.map((i) => inDay[i]);
    const legStats = (ord) => {
      let s = 0, far = 0;
      for (let i = 1; i < ord.length; i++) {
        const a = pos[ord[i - 1]], b = pos[ord[i]];
        if (!a || !b) continue;
        const t = sec[ord[i - 1]][ord[i]];
        if (longHaul(a, b, t)) far++; else s += t;
      }
      return { sec: s, far };
    };
    const sb = legStats(inDay.map((_, i) => i)), sa = legStats(r.order);
    const ok = await modal({
      title: `第 ${d} 天的建議順序`,
      body: h('div', {},
        h('p', { class: 'sm muted opt-sum', style: 'margin:0 0 8px' },
          sa.far
            ? `跨區以外的移動約 ${fmtDur(sa.sec)}（照直線距離粗估，另有 ${sa.far} 段跨區移動未計）`
            : `總移動約 ${fmtDur(sb.sec)} → ${fmtDur(sa.sec)}（照直線距離粗估）`),
        sa.far ? h('p', { class: 'plan-eta warn', style: 'margin:0 0 8px' },
          '⚠ 這一天有跨區移動，可能安排得太滿 —— 交通方式與時間請自行確認。') : null,
        optList(seq),
        h('p', { class: 'form-hint' }, '📌 釘住的不會動。'),
        stay.length ? h('p', { class: 'form-hint opt-stay' },
          `${stay.map((s) => `「${s.name}」`).join('、')}沒有 Google 地點或這次取不到位置，維持原位、沒算進移動時間。`) : null,
      ),
      actions: [
        { label: '先不要', value: false },
        { label: '套用這個順序', value: true, primary: true },
      ],
    });
    if (!ok) return;
    for (let i = 0; i < seq.length; i++) {
      if (seq[i].order !== i) await store.patch(seq[i].id, { order: i });
    }
    toast('已套用，交通時間要重新查的段，打開行程分頁會自動補');
    draw();
  }

  // 匯出成 itinerary.js 一定解析得回來的純文字（分享/備份用；round-trip 有測試釘著）
  async function exportText() {
    const { exportItineraryText } = await import('../itinexport.js');
    const text = exportItineraryText(tripId);
    const { nativeShare } = await import('../share.js');
    if (await nativeShare({ title: t.title, text })) return;
    try { await navigator.clipboard.writeText(text); toast('已複製行程文字'); }
    catch {
      const { modal } = await import('../ui.js');
      modal({ title: '行程文字', body: h('textarea', { class: 'field', rows: 12 }, text), actions: [{ label: '關閉', value: true }] });
    }
  }


  // ---------- 拖曳 ----------
  // 邊緣自動捲動：手指停在畫面上下緣就持續捲，越靠邊越快。
  // 「換天」按鈕是在這個機制補上之後才拿掉的 —— 沒有它，跨天拖曳只是看起來能做。
  const EDGE = 96;              // 距離上下緣多少 px 內開始捲
  const MAX_SPEED = 30;         // 每一幀最多捲幾 px（約 1800px/s）
  let drag = null;
  let raf = null;

  function autoScrollTick() {
    if (!drag) { raf = null; return; }
    const y = drag.lastY;
    const top = lineY();                       // 上面黏著標題列與日期列
    const bottom = window.innerHeight - (document.getElementById('tabbar')?.offsetHeight || 0);
    let dy = 0;
    if (y < top + EDGE) dy = -MAX_SPEED * Math.min(1, (top + EDGE - y) / EDGE);
    else if (y > bottom - EDGE) dy = MAX_SPEED * Math.min(1, (y - (bottom - EDGE)) / EDGE);
    if (dy) {
      const before = window.scrollY;
      window.scrollBy(0, dy);
      if (window.scrollY !== before) {
        drag.ghost.style.top = (drag.lastY - drag.dy) + 'px';
        placeAt(drag.lastX, drag.lastY);       // 捲動之後底下換人了，要重新判斷位置
      }
    }
    raf = requestAnimationFrame(autoScrollTick);
  }

  // 把被拖的那一列插到目前手指下方那個位置
  function placeAt(x, y) {
    if (!drag) return;
    const under = document.elementFromPoint(x, y);
    const tgt = under && under.closest('.plan-row, .plan-divider, .plan-empty');
    if (!tgt || tgt === drag.row || !list.contains(tgt)) return;
    const r = tgt.getBoundingClientRect();
    const after = y > r.top + r.height / 2;
    list.insertBefore(drag.row, after ? tgt.nextSibling : tgt);
  }
  list.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.plan-handle');
    if (!handle) return;
    const row = handle.closest('.plan-row');
    if (!row) return;
    e.preventDefault();
    const rect = row.getBoundingClientRect();
    drag = { row, pointerId: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top, moved: false, ghost: null };
    try { handle.setPointerCapture(e.pointerId); } catch { /* noop */ }
    const ghost = row.cloneNode(true);
    ghost.classList.add('plan-ghost');
    Object.assign(ghost.style, {
      position: 'fixed', margin: '0', width: rect.width + 'px',
      left: rect.left + 'px', top: rect.top + 'px', pointerEvents: 'none', zIndex: '200',
    });
    document.body.append(ghost);
    drag.ghost = ghost;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    row.classList.add('is-dragging');
    if (!raf) raf = requestAnimationFrame(autoScrollTick);
  });

  list.addEventListener('pointermove', (e) => {
    if (!drag) return;
    drag.moved = true;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;
    drag.ghost.style.left = (e.clientX - drag.dx) + 'px';
    drag.ghost.style.top = (e.clientY - drag.dy) + 'px';
    placeAt(e.clientX, e.clientY);
  });

  function endDrag() {
    if (!drag) return;
    const d = drag; drag = null;
    if (raf) { cancelAnimationFrame(raf); raf = null; }
    d.ghost.remove();
    d.row.classList.remove('is-dragging');
    if (d.moved) commitFromDOM();
    else draw();
  }
  list.addEventListener('pointerup', endDrag);
  list.addEventListener('pointercancel', endDrag);

  async function commitFromDOM() {
    const nodes = [...list.querySelectorAll('.plan-divider, .plan-row')];
    let day = 1, order = 0;
    const updates = [];
    for (const el of nodes) {
      if (el.classList.contains('plan-divider')) { day = +el.dataset.day || 1; order = 0; continue; }
      const id = el.dataset.id;
      const s = store.getRaw(id);
      if (s && (s.day !== day || s.order !== order)) updates.push({ id, day, order });
      order++;
    }
    for (const u of updates) await store.patch(u.id, { day: u.day, order: u.order });
    if (maxSpotDay() > explicitDays) explicitDays = maxSpotDay();
    pushDates();
    draw();
  }

  // 訂閱記錄變動：前景每 20 秒 pull 一次，旅伴的修改本來會進了 IndexedDB 但畫面不動
  // （這一頁原本沒有訂閱，是代理實測抓到的）。內容沒變就不重畫，免得拖拉到一半被打斷。
  const sigOf = () => store.spotsOf(tripId)
    .map((x) => `${x.id}:${x.day}:${x.order}:${x.startMin ?? ''}:${x.stayMin ?? ''}:${!!x.pinned}:${x.name}`).sort().join('|');
  // v1.150.0：推算用的另外記——怎麼去、幾分鐘、幾點出發、住哪。只有這些變了（旅伴改的，或行程分頁還在自動查交通）就只補推算的那幾行，
  // 不重畫整張：整張拆掉重畫的那一刻，手指正按著的那顆 ▲ ▼ 會按空。以前這些變了這一頁完全不動，停在舊的時間。
  const timesOf = () => JSON.stringify([(store.get(tripId) || {}).dayStarts, staysOf(tripId).map((x) => [stayKey(x), x.checkIn, x.checkOut]),
    store.spotsOf(tripId).map((x) => [x.id, x.legFrom, x.legMode, x.legMin, x.legMinOf])]);
  let lastSig = sigOf(), lastTimes = timesOf();      // 剛畫好的這一份；以前從空的開始，一進來別處存個東西就整頁白畫一次
  const upToDate = () => sigOf() === lastSig && timesOf() === lastTimes;
  function catchUp() {
    const whole = sigOf() !== lastSig;
    lastSig = sigOf(); lastTimes = timesOf();
    if (whole) draw(); else annotateTravel().catch(() => {}).then(settle);
  }
  const off = store.subscribe(() => {
    if (!list.isConnected) { off(); return; }        // 這一頁重畫過自己（重新匯入、復原、補位置）：舊的那一份不要再跟著算
    if (upToDate()) return;
    // 對話框開著、正在拖曳：不要抽掉腳下的畫面，等結束再補畫（以前不補，接著一拖就把旅伴的新順序蓋回去）
    if (drag || document.querySelector('.modal-overlay')) { later(); return; }
    catchUp();
  });
  let laterT = 0;
  function later() {
    if (laterT) return;
    laterT = setInterval(() => {
      if (!list.isConnected) { clearInterval(laterT); laterT = 0; return; }
      if (drag || document.querySelector('.modal-overlay')) return;
      clearInterval(laterT); laterT = 0;
      if (!upToDate()) catchUp();
    }, 300);
  }
  window.addEventListener('hashchange', () => { try { off && off(); } catch { /* noop */ } }, { once: true });

  draw();
  // 剛進來就到那一天；回到看過的一頁（從「更多設定」、找景點回來）或這一頁重畫自己，停在剛剛看的那一列
  if (again) { takeScroll(); pin = SEEN.get(tripId) || null; settle(); }
  else if (cur > 1) goDay(cur, false);
  else SEEN.delete(tripId);
  // 2026-12-11（SPEC §0 v1.105「排順序入口搬到行程分頁」）：行程分頁那天的「✨ 排順序」帶 ?opt=第幾天 過來 → 直接出那天的建議順序
  // （照舊先預覽、按「套用」才改；網址換掉，返回不會再跳一次）
  const optDay = parseInt(query && query.opt, 10);
  if (optDay >= 1) {
    try { history.replaceState(history.state, '', `#/trip/${tripId}/plan`); } catch { /* 換不掉網址就算了 */ }   // 不觸發 hashchange（會重畫掉對話框）
    suggestDay(optDay).catch(() => {});
  }
}

