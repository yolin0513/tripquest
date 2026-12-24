// 搜尋景點加入行程（規劃行程）—— 三代理 3:0 決議的主線：
// 搜尋（策展庫優先 → Nominatim 候選清單）→ 挑一個 → 設定第幾天/幾點到/停留 → 加入。
//
// 原則（改動時不要弄回去）：
// 1. **按鈕觸發才查**，不做打字即搜 —— Nominatim 使用規範明文禁止 autocomplete 式查詢。
// 2. **座標跟著候選走**：加入的當下就把候選的座標寫進景點（不繞純文字、不事後重查）。
// 3. **誠實**：景點很齊、巷弄小店常常查不到 —— 查不到就引導「手動輸入」，不假裝找得到。
// 4. **手動輸入就在這一頁**（v1.51.4 起）：調整行程頁的手動加景點入口已移除，
//    這裡的手動卡是唯一的手動路徑，必須能設天/時間/停留，不能是死路。
// 5. **「幾點到」不用原生 time input**：iOS 上空值會被畫成「當下時間」（實機截圖
//    看到「下午3:01」），使用者沒動它也像選了。改成 時/分 兩個下拉，預設「未設定」，
//    **沒動就存 null**（測試在資料面釘著）。
//
// 這一頁是規劃用（年輕人操作），密度可以高；產出給長輩看的行程頁維持既有原則。

import * as store from '../store.js';
import { h, busyIco, toast, toastDone, modal, hintMore, mountPose } from '../ui.js';
import { iconText } from '../uiicons.js';
import { navigate, back } from '../router.js';
import { geocodeSearch, geoTypeLabel, cityOfAddr, placeMatches } from '../geocode.js';
import { searchPlaces, generateForTrip, placeHierarchy, placesOfCity, loadPlaceLookup } from '../quests/generate.js';
import { haversine, fmtDist } from '../geo.js';
import { stayOptions } from '../spottime.js';
import { enrichTrip } from '../enrich.js';
import { mapsLookUrl, googlePlaceIdOf } from '../maps.js';
import { isGoogleTrip } from '../gtrip.js';

export default async function findspot(tripId, query = {}, { drawPage, setTop }) {
  const t = store.get(tripId);
  if (!t) { navigate('/', { replace: true }); return; }

  let day = Math.max(1, parseInt(query.day, 10) || 1);
  // 「幫我規劃」建立的行程可以沒有日期 —— new Date('') 是 Invalid Date，
  // 每一步都要防 NaN（實機回報過「建好了卻什麼都不能做」）。
  function tripDays() {
    if (!t.startDate || !t.endDate) return 1;
    const n = Math.round((new Date(t.endDate) - new Date(t.startDate)) / 86400000) + 1;
    return Number.isFinite(n) && n > 0 ? n : 1;
  }
  const totalDays = () => {
    const ds = store.spotsOf(tripId).map((s) => s.day).filter((x) => Number.isFinite(x) && x > 0);
    return Math.max(day, tripDays(), ...(ds.length ? ds : [1]));
  };
  const centroid = () => {
    const has = store.spotsOf(tripId).filter((s) => s.lat != null && s.lng != null);
    if (!has.length) return null;
    return { lat: has.reduce((n, s) => n + s.lat, 0) / has.length, lng: has.reduce((n, s) => n + s.lng, 0) / has.length };
  };

  const input = h('input', {
    class: 'field', type: 'search', placeholder: '例：清水寺、林場肉羹、羅東夜市',
    enterkeyhint: 'search',
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } });
  const searchBtn = h('button', { class: 'btn btn-primary', onclick: doSearch }, ...iconText('search', '搜尋'));
  const results = h('div', { class: 'fs-results' });
  const addedLine = h('p', { class: 'form-hint center', hidden: true });
  let addedCount = 0;

  // ---------- 手動輸入：彈窗（常駐卡展開後關不掉、還會殘留 —— 實機回報） ----------
  function openManual(prefill = '') {
    let closeFn = null;
    const manualName = h('input', { class: 'field', type: 'text', maxlength: 40, placeholder: '地點名稱', value: prefill });
    const panel = settingsPanel(
      async (d, startMin, stayMin) => {
        const name = manualName.value.trim();
        if (!name) { toast('先填地點名稱'); manualName.focus(); return; }
        await addSpot({ name, manual: true }, d, startMin, stayMin, null);
        closeFn?.(true);                       // 加入成功就收起，回到搜尋頁原狀
      },
      () => `加入「${manualName.value.trim() || '這個地點'}」`,
    );
    modal({
      title: '✍️ 手動輸入地點',
      closeX: true,
      expose: (c) => { closeFn = c; },
      body: h('div', { class: 'fs-manual' },
        h('p', { class: 'fs-meta', style: 'margin:0 0 8px' }, gTrip() ? '查不到的店也能加。' : '免費地圖查不到的店也能加。之後可以在「調整行程」按「自動找出景點位置」補座標。'),
        manualName,
        panel),
      actions: [{ label: '取消', value: null }],
    });
  }
  const manualToggle = h('button', {
    class: 'btn btn-ghost btn-block', style: 'margin-top:10px',
    onclick: () => openManual(),
  }, '✍️ 查不到嗎？手動輸入地點');

  // 2026-12-10 Yolin 實機：免費地圖時這段說明拿掉（只留節點：開了 Google 共用時 G_HINT 寫進來）
  const hint = h('p', { class: 'form-hint fs-hint' });
  const setup = !!(query && query.setup);
  const wiz = setup ? await import('../wizard.js') : null;
  // 完成放右上角、一直按得到（2026-12-24；以前在整串景點清單最底下）。從哪裡來回哪裡：調整行程、行程分頁的那一天都會開這一頁。
  // 精靈的最後一步：完成＝結束精靈、進「行程」分頁
  const done = () => {
    if (!setup) { back(`/trip/${tripId}/plan`); return; }
    navigate(`/trip/${tripId}/itinerary`, { replace: true });
    // 2026-12-11 (A) 完成時刻：設定精靈走完 → 星星（提示跨頁還在，扣在提示上緣）
    // 一個景點都沒加就走完：行程分頁會放「＋ 去安排景點」上的地圖那張，這裡只給字（一個畫面一張）。
    // 這一道與 js/ui.js toastDone 裡「頁面上已經有別張新姿勢就不掛」互為備援（行程分頁先畫好時兩道都擋），
    // 單獨移除不保證任何測試紅（看行程分頁畫得快不快）；移除前要確認另一道仍在。兩道在不同檔，突變執行器一條只改一個檔，沒有合起來的突變（STATUS 寫明）
    toastDone('新旅程設定好了', store.spotsOf(tripId).length ? 'wizard' : '');
  };
  setTop({ title: setup ? '設定新旅程' : '搜尋景點', action: { icon: '✓', label: setup ? '完成，去看行程' : '完成', short: '完成', onClick: done } });   // 精靈中三步同一個頁首（js/wizard.js）
  drawPage(h('div', { class: 'page compact' },
    wiz ? wiz.wizardBar(3) : null,
    h('div', { class: 'fs-bar' }, input, searchBtn),
    hint,
    results,
    addedLine,
    manualToggle,
    setup ? h('button', { class: 'btn btn-soft btn-block', style: 'margin-top:12px', onclick: done }, '✔ 完成，去看行程') : null,
  ));
  input.focus();

  // 共用的設定版面：「哪一天／停留多久」一列（兩個 select 窄螢幕也安全），
  // 「幾點到」自己一整列（iOS 原生 time input 的實際寬度壓不進三欄 —— 重疊回報過兩次）。
  // 「第 1 天・12/20」（2026-12-10 12:16 定案順序 6）：有出發日才帶日期
  const dayLabel = (d) => {
    if (!t.startDate) return `第 ${d} 天`;
    const x = new Date(t.startDate + 'T00:00:00'); x.setDate(x.getDate() + d - 1);
    return Number.isNaN(x.getTime()) ? `第 ${d} 天` : `第 ${d} 天・${x.getMonth() + 1}/${x.getDate()}`;
  };
  // sheet：搜尋結果的「加入」改成從底部升起的面板（定案順序 6）；手動輸入的彈窗裡照舊內嵌（sheet 不給）。
  // 面板還是掛在那一列底下（DOM 位置不變，測試、加入後的標示都照舊），只是畫成固定在畫面底部；另放一層半透明底，點底＝取消
  function settingsPanel(onAdd, labelFn, sheet = null) {
    const nDays = Math.max(1, totalDays()) + 1;
    const daySel = h('select', { class: 'field' },
      ...Array.from({ length: nDays }, (_, i) => i + 1).map((d) =>
        h('option', { value: d, selected: d === day }, dayLabel(d))));
    const staySel = h('select', { class: 'field' },
      ...stayOptions(60).map((o) => h('option', { value: o.v, selected: o.v === '60' }, o.label)));
    // 幾點到：iOS 原生時間滾輪（2026-12-10 12:16 定案 2，取代以前的「時／分雙下拉」）。空著＝沒設定 → 存 null（不會把當下時間當成使用者的選擇）
    const timeIn = h('input', { class: 'field fs-time', type: 'time', step: 300, 'aria-label': '幾點到' });
    const clearT = h('button', { class: 'btn btn-ghost btn-sm fs-tclear', type: 'button', onclick: () => { timeIn.value = ''; } }, '清除');
    const pickedMin = () => { const m = /^(\d{1,2}):(\d{2})/.exec(timeIn.value || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
    const addBtn = h('button', {
      class: 'btn btn-primary btn-block',
      onclick: async () => {
        addBtn.textContent = labelFn();
        addBtn.disabled = true;                         // 存好之前再點一下會加兩站
        try { await onAdd(Math.max(1, parseInt(daySel.value, 10) || day || 1),
          pickedMin(), staySel.value ? +staySel.value : null);
        } catch (e) { console.error(e); toast('加不進去，再試一次'); } finally { addBtn.disabled = false; }
      },
    }, labelFn());
    return h('div', { class: 'fs-panel' + (sheet ? ' fs-sheet' : ''), role: sheet ? 'dialog' : null, 'aria-label': sheet ? sheet.title : null },
      sheet ? h('div', { class: 'fs-sheet-head' }, h('b', { class: 'fs-sheet-t' }, sheet.title),
        h('button', { class: 'btn btn-ghost btn-sm fs-sheet-x', type: 'button', onclick: sheet.onClose }, '取消')) : null,
      h('div', { class: 'fs-grid2' },
        h('label', {}, h('span', { class: 'form-label' }, '哪一天'), daySel),
        h('label', {}, h('span', { class: 'form-label' }, '停留多久'), staySel)),
      h('div', { class: 'fs-timerow', role: 'group', 'aria-label': '幾點到（可不填）' },
        h('span', { class: 'form-label' }, '幾點到（可不填）'),
        h('span', { class: 'fs-hm' }, timeIn, clearT)),
      addBtn,
    );
  }

  // 2026-12-09 Yolin 實機 #2：北海道行程搜「星野」只出現「札幌市立北野台中學校」，Google 第一筆就是星野度假村。
  // 根因兩個：(1) 「用 Google 找」是排在結果最下面、要另外按的鈕；(2) 免費地圖的查詢會帶行程的 region（建行程時取第一個景點的城市＝札幌），
  // 變成「星野 札幌」，Nominatim 照字面湊出北野的學校。現在：開行程者、這趟開了全行程共用 → **預設先問 Google**
  // （候選依評論數排序），景點資料庫命中的並列在下面；Google 失敗或額度用完才退回免費地圖，並講出原因。
  // 2026-12-11 Yolin 定案第 20 項：搜不到（或沒網路）時湯圓搔頭扣在「手動輸入」上緣——跟邀請讀不到同一張、同一條規矩
  // （錯誤時不跳）。圖載不到就沒有吉祥物（字照舊）。posetest PS38。
  async function scratchOn(btn) {
    const pk = await import('../peeks.js').catch(() => null);
    if (pk && btn.isConnected) mountPose(btn, pk.pose('puzzle', 'c'));
  }
  async function doSearch() {
    const q = input.value.trim();
    if (!q) { input.focus(); return; }
    searchBtn.disabled = true;
    results.replaceChildren(h('p', { class: 'form-hint center' }, busyIco('lens'), '搜尋中…'));
    let gDone = false;
    let notice = '';
    try {
      // 策展庫（本機、零成本、有中文介紹）優先，Nominatim 補
      const curated = (await searchPlaces(q).catch(() => []))
        .filter((p) => p.lat != null && p.lng != null)
        .slice(0, 3)
        .map((p) => ({ name: p.name, fullName: [p.cityName, p.district].filter(Boolean).join(' '),
          lat: p.lat, lng: p.lng, tag: '📖 景點資料庫', curated: p }));
      if (gOk) {
        const r = await mp.search(tripId, q, centroid());
        if (r.ok && r.results.length) {
          gDone = true;
          drawGoogle(q, r.results, curated);
          return;
        }
        if (r.ok) notice = `Google 找不到「${q}」，改用免費地圖找。`;
        else {
          const { fallbackNotice } = await import('../mapsproxy.js');
          notice = fallbackNotice(r.reason) || 'Google 搜尋暫時不能用，先用免費的地圖資料。';
          // 關了、到期、額度用完：這次畫面不再先問 Google。旅伴自己的 20 次、這趟 search 的八成、伺服器還沒更新：
          // 共用照樣開著（SOS 找附近照常）；mapsproxy 今天不再送 search，之後按搜尋當下就回原因、零請求
          gOk = mp.shared(tripId);
        }
      }
      // 不加城市字尾（2026-12-10 Yolin：行程會跨縣市甚至跨國；以前帶 trip.region 造成「星野 札幌」）；有行程座標就偏好附近
      const osm = await geocodeSearch(q, { near: centroid() });
      if (osm === null && !curated.length) {
        const manualBtn = h('button', { class: 'btn btn-primary fs-manual', onclick: () => openManual(q) },
          `✍️ 手動輸入「${q}」`);
        results.replaceChildren(h('div', { class: 'empty' },
          h('p', {}, '沒有網路，搜尋需要連線'),
          manualBtn));
        await scratchOn(manualBtn);
        return;
      }
      // 去重：同名且距離 <300m 視為同一個
      const list = [...curated];
      for (const o of (osm || [])) {
        const dup = list.some((x) => x.name === o.name && haversine(x, o) < 300);
        if (!dup) list.push({ ...o, tag: o.wiki ? '📚 維基百科' : geoTypeLabel(o.cls, o.type) });
      }
      if (!list.length) {
        const manualBtn = h('button', { class: 'btn btn-primary fs-manual', onclick: () => openManual(q) },
          `✍️ 手動輸入「${q}」`);
        results.replaceChildren(h('div', { class: 'empty' },
          h('p', {}, `找不到「${q}」`),
          h('p', { class: 'form-hint' }, '查不到可以直接手動輸入。'),
          manualBtn));
        await scratchOn(manualBtn);
        return;
      }
      drawResults(list);
    } finally {
      searchBtn.disabled = false;
      if (notice) results.prepend(h('p', { class: 'form-hint fs-gnote' }, notice));
      if (gOk && q && !gDone) results.append(googleBtn(q));
    }
  }

  // ---------- P4：用 Google 找（這趟開了全行程共用就能用；v1.104 起旅伴也能用，Yolin 2026-12-10）----------
  // 候選依評論數排序、評論數只在這張清單上顯示（不存）。挑中後存名稱與 place ID；
  // **座標不用 Google 的**（不准寫進記錄、不准畫上 OSM 地圖）：拿正式名稱與地址去問 Nominatim，問不到就是沒座標的景點。
  // 開了 Google 共用時的那段說明：2026-12-11 10:01 Yolin 實測後點名刪掉（hinttrimtest 的 yolin-del.tsv 守著）
  let gOk = false;
  let mp = null;
  let gWhy = '';                       // 為什麼這次不用 Google（只有連著雲端同步時才講；單機、LAN 沒有代理，不提 Google）
  try {
    mp = await (await import('../mapsproxy.js')).live();
    // v1.104：共用開著就用 Google（旅伴也是；Worker 那邊算旅伴每人每天 20 次）
    gOk = mp.shared(tripId);
    if (!gOk && mp.available(tripId)) {
      gWhy = '這趟沒有開 Google 地圖共用，用的是免費地圖（開行程的人開啟：旅程設定 → 地圖加值）。';
    }
  } catch { gOk = false; }
  const whyEl = gWhy ? h('p', { class: 'form-hint fs-gwhy' }, gWhy) : null;
  if (whyEl) hint.after(whyEl);
  // v1.103（SPEC_簡化排行程 §13-1，Yolin 2026-12-10 同意推翻 12-09 規格「複製金鑰不自動上傳」）：
  // 開行程的這支手機有 Google 金鑰、這趟還沒開共用 → 放一顆看得見的「開啟」，**按了才上傳**（不預設、不自動）。
  // 剛建好的行程可能還沒推上伺服器（PUT /maps/key 要 D1 裡已經有這趟）：失敗就照伺服器的原因講，不重試、不假裝開了。
  try {
    const { myDeviceId } = await import('../identity.js');
    if (!gOk && mp && mp.available(tripId) && !mp.shared(tripId) && t.createdByDevice && t.createdByDevice === myDeviceId()) {
      const ak = await import('../aikeys.js');
      const tripKey = await ak.getMapsKey(tripId);
      const dev = await ak.getDeviceKey();
      const devKey = (dev && dev.mapsKey) || '';
      if (tripKey || devKey) {
        const openBtn = h('button', { class: 'btn btn-soft btn-block fs-genable', type: 'button', onclick: async () => {
          openBtn.disabled = true; openBtn.textContent = '開啟中…';
          if (!tripKey) await ak.setTripSecretFields(tripId, { mapsKey: devKey });
          const r = await mp.enableSynced(tripId);
          if (!r.ok) {
            openBtn.disabled = false; openBtn.textContent = '🗺️ 用這支手機的 Google 金鑰為這趟開啟（全行程共用）';
            toast(r.message || 'Google 地圖共用沒開成');
            return;
          }
          await ak.setTripSecretFields(tripId, { mapsAutoPending: false, ...(r.capDay ? { mapsCapDay: r.capDay } : {}) });
          // v1.124.0：補開成功也把畫地圖用的金鑰帶入（同 create.js；不然第一次沒開成的行程永遠要自己貼）
          try { await ak.adoptDeviceMapsJsKey(tripId, mp); } catch (e) { console.error(e); }
          gOk = mp.shared(tripId);
          openBtn.remove(); whyEl?.remove();
          toast(`已開啟：全行程共用 Google 地圖（每天最多 ${r.capDay || '—'} 次，全部人合計）`);
        } }, '🗺️ 用這支手機的 Google 金鑰為這趟開啟（全行程共用）');
        (whyEl || hint).after(openBtn);
        // 2026-12-11：建好行程時自動開共用沒開成（create.js 記了 mapsAutoPending）→ 進找景點時自動再試（這次開 App 每趟一次），
        // 使用者不用知道有這顆鈕；還是沒開成鈕就留著、講原因。沒有這個記號的行程（以前建的）照舊要按（SPEC §13-1）
        const sec = (await ak.getTripKey(tripId)) || {};
        const triedKey = 'tq-genable-' + tripId;
        if (sec.mapsAutoPending && !sessionStorage.getItem(triedKey)) { sessionStorage.setItem(triedKey, '1'); openBtn.click(); }
      }
    }
  } catch { /* 開不了就照舊用免費地圖 */ }

  // ---------- 還沒打字時：景點資料庫的清單（v1.103；SPEC_簡化排行程 §13-4）----------
  // 建行程頁的階層選景點拿掉之後，「會自動出拍照任務」的景點只從這裡和搜尋結果的景點庫那一塊加。
  // 哪些城市：這趟已經加過的景點庫景點所在的城市；一個都沒有就用建行程時選的國家（選填）的城市；
  // 兩個都沒有就只講一句、不列（不猜使用者要去哪）。點了照搜尋結果同一條路加入（帶景點庫 id、會出題）。
  // 照國家列的時候，離行程最近的城市排最前面、先打開它（v1.146.0）。原本照資料庫的順序，去北海道的行程一打開是東京，
  // 每一筆都寫「離行程約 805 公里」。先看要加的那一天，那天都沒有位置就看整趟；一站位置都不知道就照原本的順序。
  // 用 Google 加的站記錄裡沒有座標：只讀這支手機已經存著的那一份，在記憶體裡算直線距離，不為了排順序去查（那會算次數）。
  async function nearFirst(list) {
    const spots = store.spotsOf(tripId);
    const g = (await import('../gcoords.js')).live().get(spots.map((s) => googlePlaceIdOf(s)).filter(Boolean));
    const at = (arr) => arr.map((s) => (s.lat != null && s.lng != null ? s : g.get(googlePlaceIdOf(s) || ''))).filter(Boolean);
    const sameDay = at(spots.filter((s) => (s.day || 1) === day));
    const from = sameDay.length ? sameDay : at(spots);
    if (!from.length || list.length < 2) return list;
    const far = new Map();
    await Promise.all(list.map(async (ci) => {
      const ps = (await placesOfCity(ci.id)).filter((p) => p.lat != null && p.lng != null);
      far.set(ci.id, ps.length ? Math.min(...from.map((a) => Math.min(...ps.map((p) => haversine(a, p))))) : 4e7);
    }));
    return [...list].sort((a, b) => far.get(a.id) - far.get(b.id));
  }
  async function drawCuratedEmpty() {
    let cities = [];
    try {
      const idx = await placeHierarchy();
      const all = [];
      for (const c of idx.countries || []) for (const r of c.regions || []) for (const ci of r.cities || []) all.push({ ...ci, country: c.id });
      const lookup = await loadPlaceLookup();
      const mine = store.spotsOf(tripId).filter((x) => x.source === 'curated' && x.placeId)
        .map((x) => lookup && lookup.placeById(x.placeId)).filter(Boolean).map((p) => p.cityId);
      const ids = [...new Set(mine)];
      cities = ids.length ? all.filter((ci) => ids.includes(ci.id))
        : (t.country ? await nearFirst(all.filter((ci) => ci.country === t.country)) : []);
    } catch { cities = []; }
    if (input.value.trim() || results.childElementCount) return;          // 使用者已經開始搜尋了，不蓋掉
    const box = h('div', { class: 'fs-cur-empty' });
    // 推薦景點的入口（§11.3「沒有想法？看推薦景點 ›」）：只在這趟開了 Google 共用時出現——不給看得到按不了的東西
    if (gOk) box.append(h('button', { class: 'btn btn-soft btn-block fs-reclink', type: 'button', onclick: () => openRecommend() }, '💡 沒有想法？看推薦景點 ›'));
    if (!cities.length) {
      box.append(h('p', { class: 'form-hint fs-cur-none' },
        '標「📸 有任務」的是景點資料庫收的，加進來會自動出拍照任務。'));
      results.replaceChildren(box);
      return;
    }
    const list = h('div', { class: 'fs-cur-list' });
    let cur = cities[0].id;
    const chips = h('div', { class: 'fs-cur-cities' });
    const already = () => new Set(store.spotsOf(tripId).map((x) => x.placeId).filter(Boolean));
    async function show(cityId) {
      cur = cityId;
      chips.replaceChildren(...cities.map((ci) => h('button', {
        class: 'chip chip-sm' + (ci.id === cur ? ' on' : ''), type: 'button', 'aria-pressed': String(ci.id === cur),
        onclick: () => show(ci.id),
      }, `${ci.emoji || ''} ${ci.name}`.trim())));
      const have = already();
      const places = (await placesOfCity(cityId)).filter((p) => !have.has(p.id) && p.lat != null && p.lng != null);
      if (!places.length) { list.replaceChildren(h('p', { class: 'form-hint' }, '資料庫的景點都已在行程裡。')); return; }
      drawResults(places.map((p) => ({ name: p.name, fullName: [p.cityName, p.district].filter(Boolean).join(' '),
        lat: p.lat, lng: p.lng, tag: '📖 景點資料庫', curated: p })), list);
    }
    box.append(h('p', { class: 'form-hint fs-ghead fs-curhead' }, '推薦景點（有拍照任務）：'), chips, list);
    results.replaceChildren(box);
    await show(cur);
  }
  // ---------- 推薦景點（v1.108；SPEC_簡化排行程 §0-7、§11.3、§11.4-5；Yolin 2026-12-11 09:25「做」）----------
  // 點了才查：先選一天、那天的一站當中心（預設離那天中心最近的一站），再點一類才送一次（一站一類＝一次）。
  // Worker 拿 Google 熱門前 20 回來、照評論數重排；結果只在這次畫面的記憶體（Google 條款不准長期存），同一站同一類不重查。
  // 加入跟搜尋結果同一條路（名稱＋place ID、座標問 Nominatim）。旅伴可用，跟 Google 找景點合計每人每天 20 次。
  const REC_CATS = [['sight', '景點'], ['food', '美食'], ['cafe', '咖啡'], ['shop', '購物']];
  const REC_TEXT = {
    off: '這趟沒有開 Google 地圖共用，推薦景點不能用。',
    closed: '這趟的 Google 地圖共用已經關掉了，推薦景點不能用。',
    expired: '這趟的 Google 地圖共用已經到期，推薦景點不能用。',
    quota: '今天的 Google 查詢次數用完了（明天會恢復）。',
    mate: '你今天用 Google 的次數用完了（旅伴每人每天 20 次，找景點和推薦合計；明天會恢復）。',
    'search-share': '這趟今天用 Google 找景點的次數到了（留兩成給緊急求助找附近；明天會恢復）。',
    offline: '現在沒有網路，推薦景點要連線。',
  };
  const recCache = new Map();                                     // `${spotId}|${cat}` → 結果（這次畫面的記憶體）
  let recUsed = 0;
  async function openRecommend() {
    const box = h('div', { class: 'fs-rec' });
    results.replaceChildren(box);
    box.append(h('p', { class: 'form-hint fs-ghead fs-rechead' }, '推薦景點：附近 1.5 公里，評論多的在前'));
    if (!gOk) { box.append(h('p', { class: 'form-hint fs-recmsg' }, REC_TEXT.off)); return; }
    // 每一站的位置（v1.125.0 修）：有開 Google 的行程，用 Google 加入的站只存 place ID、記錄裡沒有 lat／lng（v1.114），
    // 座標是每支手機自己向 Google 取、只放本機（js/gcoords.js，行程頁地圖走的就是這一條）。原本這裡只看 lat／lng，
    // 那種站全被當成沒位置，整天都是那種站的日子就從「哪一天」消失（Yolin 2026-12-15 回報：10 天只列得出 5 天）。
    // 取來的座標只在這次畫面的記憶體裡用來當查詢中心（送回 Google 的同一條代理），不寫進記錄。
    const gpos = new Map();                                        // place ID → { lat, lng }
    const needG = store.spotsOf(tripId).filter((s) => (s.lat == null || s.lng == null) && googlePlaceIdOf(s)).map((s) => googlePlaceIdOf(s));
    if (needG.length) {
      const wait = h('p', { class: 'form-hint fs-recmsg fs-rec-wait' }, busyIco('scope'), '取得景點位置中…');
      box.append(wait);
      try {
        const gc = (await import('../gcoords.js')).live();
        const { coords } = await gc.ensure(needG, (ids) => mp.coords(tripId, ids));
        for (const [k, v] of coords) gpos.set(k, v);
      } catch { /* 取不到：那幾站照舊當成沒位置 */ }
      wait.remove();
      if (!box.isConnected) return;                                // 等的時候已經換了畫面
    }
    const posOf = (s) => (s.lat != null && s.lng != null ? { lat: s.lat, lng: s.lng } : gpos.get(googlePlaceIdOf(s) || '') || null);
    const withPos = (d) => store.spotsOf(tripId).filter((s) => (s.day || 1) === d && posOf(s)).map((s) => ({ ...s, ...posOf(s) }));
    const days = [];
    for (let d = 1; d <= totalDays(); d++) if (withPos(d).length) days.push(d);
    if (!days.length) { box.append(h('p', { class: 'form-hint fs-recmsg' }, '先加幾個有地圖位置的景點，才知道要推薦哪附近。')); return; }
    let curDay = days.includes(day) ? day : days[0];
    let curSpot = null;
    let curCat = '';
    // 2026-12-11 Yolin「天數及分類太醜、天數多會很亂」：天數改成下拉（跟「以哪一站為中心」同一種），天數再多也只佔一行；
    // 類別改成設定頁那種分段鈕（.seg：等寬一列、選中的主色實心底、墨色字）
    const daySel = h('select', { class: 'field fs-rec-day', 'aria-label': '哪一天' });
    const stopSel = h('select', { class: 'field fs-rec-stop', 'aria-label': '以哪一站為中心' });
    const catRow = h('div', { class: 'seg fs-rec-cats', role: 'radiogroup', 'aria-label': '找哪一類' });
    const list = h('div', { class: 'fs-rec-list' });
    const foot = h('p', { class: 'form-hint fs-rec-foot' });
    const nearestToMid = (arr) => {
      const mid = { lat: arr.reduce((n, s) => n + s.lat, 0) / arr.length, lng: arr.reduce((n, s) => n + s.lng, 0) / arr.length };
      return arr.slice().sort((a, b) => haversine(a, mid) - haversine(b, mid))[0];
    };
    function drawDay() {
      daySel.replaceChildren(...days.map((d) => h('option', { value: String(d), selected: d === curDay }, dayLabel(d))));
      const arr = withPos(curDay);
      curSpot = curSpot || nearestToMid(arr);
      stopSel.replaceChildren(...arr.map((s) => h('option', { value: s.id, selected: s.id === curSpot.id }, `${s.name} 附近`)));
      drawCats();
      list.replaceChildren();
    }
    daySel.addEventListener('change', () => { curDay = Number(daySel.value); curSpot = null; curCat = ''; drawDay(); });
    stopSel.addEventListener('change', () => { curSpot = withPos(curDay).find((s) => s.id === stopSel.value) || curSpot; curCat = ''; drawCats(); list.replaceChildren(); });
    function drawCats() {
      catRow.replaceChildren(...REC_CATS.map(([k, label]) => h('button', {
        class: k === curCat ? 'on' : '', type: 'button', role: 'radio', 'aria-checked': String(k === curCat), dataset: { cat: k },
        onclick: () => runCat(k),
      }, label)));
      foot.textContent = recUsed ? `用了 ${recUsed} 次查詢` : '';
    }
    async function runCat(k) {
      curCat = k; drawCats();
      const spot = curSpot;
      const ck = spot.id + '|' + k;
      let res = recCache.get(ck);
      if (!res) {
        list.replaceChildren(h('p', { class: 'form-hint center' }, busyIco('lens'), '查詢中…'));
        const r = await mp.recommend(tripId, k, spot.lat, spot.lng);
        if (r.ok) { recUsed++; recCache.set(ck, r.results); }   // 已經算一次查詢了：換了類別也要記住，切回來不重查
        if (curSpot !== spot || curCat !== k) { drawCats(); return; }   // 查的時候換了站或類別：不畫舊的
        if (!r.ok) {
          gOk = mp.shared(tripId);
          list.replaceChildren(h('p', { class: 'form-hint fs-recmsg' }, REC_TEXT[r.reason] || '推薦景點暫時不能用（同步伺服器可能還沒更新），等一下再試。'));
          return;
        }
        res = r.results;
        drawCats();
      }
      const have = new Set(store.spotsOf(tripId).map((x) => x.googlePlaceId).filter(Boolean));
      const show = res.filter((g) => !have.has(g.placeId));
      const label = REC_CATS.find((c) => c[0] === k)[1];
      if (!show.length) { list.replaceChildren(h('p', { class: 'form-hint fs-recmsg' }, res.length ? `「${spot.name}」附近的${label}都已在行程裡。` : `Google 在「${spot.name}」附近 1.5 公里內沒有找到${label}。`)); return; }
      list.replaceChildren(...googleRows(show, `「${spot.name}」附近的${label}（依評論數排）：`));
    }
    box.append(h('label', { class: 'fs-rec-pick' }, h('span', { class: 'form-label' }, '哪一天'), daySel),
      h('label', { class: 'fs-rec-pick' }, h('span', { class: 'form-label' }, '以哪一站為中心'), stopSel), catRow, list, foot);
    drawDay();
  }

  if (query && query.rec) openRecommend();
  else drawCuratedEmpty().catch(() => {});
  function googleBtn(q) {
    return h('button', { class: 'btn btn-soft btn-block fs-google', style: 'margin-top:8px', onclick: (e) => googleSearch(q, e.currentTarget) },
      ...iconText('search', `用 Google 找「${q}」`));
  }
  async function googleSearch(q, btn) {
    btn.disabled = true; btn.textContent = 'Google 搜尋中…';
    const r = await mp.search(tripId, q, centroid());
    if (!r.ok) {
      const { fallbackNotice } = await import('../mapsproxy.js');
      btn.disabled = false; btn.replaceChildren(...iconText('search', `用 Google 找「${q}」`));
      toast(fallbackNotice(r.reason) || 'Google 搜尋暫時不能用');
      return;
    }
    if (!r.results.length) { btn.textContent = `Google 也找不到「${q}」`; return; }
    btn.replaceWith(...googleRows(r.results));
  }
  // 預設路徑：Google 的放最上面，景點資料庫命中的並列在下面（有中文介紹、會自動出題），最後一顆「改用免費地圖找」
  function drawGoogle(q, gs, curated) {
    const osmBtn = h('button', { class: 'btn btn-soft btn-block fs-osm', style: 'margin-top:8px',
      onclick: async () => {
        osmBtn.disabled = true; osmBtn.textContent = '免費地圖搜尋中…';
        const osm = await geocodeSearch(q, { near: centroid() });
        const box = h('div', {});
        osmBtn.replaceWith(box);
        if (!osm || !osm.length) { box.append(h('p', { class: 'form-hint' }, osm === null ? '沒有網路，連線後再試' : `免費地圖也找不到「${q}」`)); return; }
        drawResults(osm.map((o) => ({ ...o, tag: o.wiki ? '📚 維基百科' : geoTypeLabel(o.cls, o.type) })), box);
      } }, `🗺️ 改用免費地圖找「${q}」`);
    const cur = h('div', {});
    // 同名的景點庫那筆排到 Google 前面（2026-12-10 12:16 定案順序 6）：名字一樣（去空白、不分大小寫），或 Google 的名字裡含整個景點庫名字且景點庫名字至少 4 個字
    // ＝當成同一個地方（短名字像「運河」不算，免得把別的地方拉上來）；加景點庫那筆才會出拍照任務。其餘景點庫的照舊在 Google 下面那一塊
    const norm = (x) => String(x || '').replace(/\s+/g, '').toLowerCase();
    const gNames = gs.map((g) => norm(g.name));
    const same = curated.filter((c) => { const n = norm(c.name); return n && gNames.some((g) => g && (g === n || (n.length >= 4 && g.includes(n)))); });
    const top = h('div', {});
    if (same.length) {
      const list = h('div', {});
      top.append(h('p', { class: 'form-hint fs-ghead fs-curhead fs-curtop' }, '資料庫也有（有拍照任務）：'), list);
      // v1.131.0（Yolin 2026-12-16：小樽運河、大通公園、白色戀人公園在路線圖上說沒有位置，「這些行程都是用Google 找的」）：
      // 這一塊排在 Google 結果前面，從這裡加入的只有景點庫編號、沒有 Google 地點——有開 Google 的行程，地圖只認 Google 地點，就畫不出來。
      // 既然已經認定它跟 Google 的那一筆是同一個地方（上面 same 的條件），加入時把那一筆的 Google 地點一起帶上：
      // 先找名字完全一樣的；沒有才用「Google 名字裡含整個景點庫名字」的第一筆（gs 已依評論數排）。任務、景點庫編號照舊。
      const gFor = (c) => { const n = norm(c.name); return gs.find((g) => norm(g.name) === n) || gs.find((g) => n.length >= 4 && norm(g.name).includes(n)) || null; };
      drawResults(same.map((c) => { const g = gFor(c); return g && g.placeId ? { ...c, googlePlaceId: g.placeId } : c; }), list);
      curated = curated.filter((c) => !same.includes(c));
    }
    results.replaceChildren(top, ...googleRows(gs), cur, osmBtn);
    if (curated.length) {
      // 2026-12-10（簡化排行程投票 §0-11）：講明加這一筆才會出拍照任務——預設走 Google 之後，使用者多半點 Google 那一列（不出題）
      // 標題放在清單外面：drawResults 會 replaceChildren 整個容器（v1.102 以前標題放在同一個容器裡，一畫清單就被清掉、從沒顯示過）
      const list = h('div', {});
      cur.append(h('p', { class: 'form-hint fs-ghead fs-curhead' }, '資料庫也有（有拍照任務）：'), list);
      drawResults(curated, list);
    }
  }
  // 每一列右邊兩顆直排：「＋ 加入」在上、「🗺️ 地圖」在下（2026-12-11 Yolin：要開 Google 地圖看照片和評論）。
  // 直排不並排：320 寬時並排會把店名擠成兩三個字一行。連結開新分頁（PWA 裡會跳 Google 地圖 App），這一頁不動、搜尋結果還在、不重查。
  function rowActs(addBtn, look) {
    const url = mapsLookUrl(look);
    return h('div', { class: 'fs-acts' }, addBtn,
      url ? h('a', { class: 'btn btn-soft fs-gmap', href: url, target: '_blank', rel: 'noopener',
        'aria-label': `在 Google 地圖看「${look.name}」的照片與評論` }, ...iconText('map', '地圖')) : null);
  }
  function googleRows(list, headText = 'Google 的結果（依評論數排序）：') {
    const head = hintMore(headText, '', { cls: 'form-hint fs-ghead' });
    const rows = list.map((g) => {
      const row = h('div', { class: 'fs-row fs-grow' });
      const addBtn = h('button', { class: 'btn btn-primary fs-add', onclick: () => toggle() }, '＋ 加入');
      row.append(h('div', { class: 'fs-head' },
        h('div', { class: 'fs-main' },
          h('div', { class: 'fs-name' }, g.name),
          // ★ 評分（v1.104，§0-8）：跟評論數一樣只在這裡顯示、不存；沒有評分就不寫（不顯示 0）
          h('div', { class: 'fs-meta' }, ['Google', g.addr, Number.isFinite(g.rating) ? `★${g.rating.toFixed(1)}` : '', `${g.reviews} 則評論`].filter(Boolean).join('｜'))),
        rowActs(addBtn, { name: g.name, addr: g.addr, placeId: g.placeId })));
      let panel = null;
      function toggle() {
        if (panel) { closeSheet(row); panel = null; addBtn.textContent = '＋ 加入'; return; }
        addBtn.textContent = '收合';
        panel = settingsPanel(async (d, startMin, stayMin) => {
          // v1.114（第 6 點）：有開 Google 的行程不拿 Google 的名字去查免費地圖（條款 3.2.3(a)(c)；地圖用 place ID 在每台手機取座標）
          const pos = gTrip() ? null : await nominatimFor(g);
          await addSpot({ name: g.name, googlePlaceId: g.placeId, lat: pos ? pos.lat : null, lng: pos ? pos.lng : null, addr: g.addr || '',
            manual: !pos && !gTrip() }, d, startMin, stayMin, row);
        }, () => `加入「${g.name}」`, { title: g.name, onClose: () => toggle() });
        openSheet(row, panel, () => toggle());
      }
      return row;
    });
    return [head, ...rows];
  }
  // v1.114：有開 Google 的行程（js/gtrip.js isGoogleTrip）＝加入之後只有一種狀態，不提座標、不提補齊
  function gTrip() { return isGoogleTrip(store.get(tripId), store.spotsOf(tripId)); }
  async function nominatimFor(g) {
    // 2026-12-11（北海道神宮被標到旭川，見 js/geocode.js 的 placeMatches）：名字＋Google 地址裡的市町村去查，
    // 候選裡挑「地址有同一個市町村」的那一筆（抽不出市町村就挑名字對得上的）；都沒有就沒有座標（導航改用 place ID）
    const city = cityOfAddr(g.addr);
    const q = [g.name, city].filter(Boolean).join(' ');
    const hits = await geocodeSearch(q, { limit: 5, near: centroid() }).catch(() => null);
    const hit = (hits || []).find((x) => x.lat != null && placeMatches(x, g.name, city));
    return hit ? { lat: hit.lat, lng: hit.lng } : null;
  }

  // 底部面板：面板與半透明底都掛在那一列裡（一次只開一個：開新的先關掉別列的）
  function openSheet(row, panel, onCancel) {
    for (const r of results.querySelectorAll('.fs-row')) if (r !== row && r.querySelector('.fs-sheet')) r.querySelector('.fs-add')?.click();
    row.append(h('div', { class: 'fs-sheet-bg', onclick: onCancel }), panel);
  }
  function closeSheet(row) {
    row.querySelector('.fs-sheet-bg')?.remove();
    row.querySelector('.fs-panel')?.remove();
  }

  function drawResults(list, into = results) {
    const c = centroid();
    into.replaceChildren(...list.map((cand) => {
      const dist = c ? haversine(c, cand) : null;
      // outside：行程周圍查不到、從全世界找來的（js/geocode.js 的 nearFirst）——講明很遠，免得以為是附近那間
      // 2026-12-11 提示字精簡（協調者決定，Yolin 可推翻）：景點庫那筆不再寫「📖 景點資料庫」——旁邊的「📸 有任務」已經說明了，同一件事只說一次。
      // 列本身標 fs-crow（測試與樣式用），不靠字
      // 2026-12-11 全套抓到（plannertest）：當時把整個 cand.tag 拿掉，連免費地圖那筆的類別（「餐廳」「📚 維基百科」）也一起不見了——只拿掉景點庫那一筆的
      const meta = [cand.curated ? '' : cand.tag, cand.fullName, dist != null ? `${cand.outside ? '⚠️ 離行程很遠，' : ''}離行程約 ${fmtDist(dist)}` : (cand.outside ? '⚠️ 離行程很遠' : '')]
        .filter(Boolean).join('｜');
      const row = h('div', { class: cand.curated ? 'fs-row fs-crow' : 'fs-row' });
      const addBtn = h('button', { class: 'btn btn-primary fs-add', onclick: () => togglePanel() }, '＋ 加入');
      const head = h('div', { class: 'fs-head' },
        h('div', { class: 'fs-main' },
          h('div', { class: 'fs-name' }, cand.name),
          cand.curated ? h('span', { class: 'fs-quest' }, '📸 有任務') : null,
          h('div', { class: 'fs-meta' }, meta || 'OpenStreetMap'),
        ),
        rowActs(addBtn, { name: cand.name, addr: cand.fullName }));
      row.append(head);

      let panel = null;
      function togglePanel() {
        if (panel) { closeSheet(row); panel = null; addBtn.textContent = '＋ 加入'; return; }
        addBtn.textContent = '收合';
        panel = settingsPanel(
          (d, startMin, stayMin) => addSpot(cand, d, startMin, stayMin, row),
          () => `加入「${cand.name}」`,
          { title: cand.name, onClose: () => togglePanel() },
        );
        openSheet(row, panel, () => togglePanel());
      }
      return row;
    }));
  }

  async function addSpot(cand, d, startMin, stayMin, row) {
    day = d;
    // 走既有的產生流程（配任務、配主題）；座標以使用者挑的候選為準寫進去
    const { spots: gs, quests: gq } = await generateForTrip({
      tripId, region: t.region || '',
      // 景點資料庫的候選帶它的 id 進去（跟階層選擇同一條路）：不靠名字再比一次，確定對到的是使用者點的那一筆、會出題
      items: [{ name: cand.name, day: d, startMin, stayMin, ...(cand.curated && cand.curated.id ? { placeId: cand.curated.id } : {}),
        ...(cand.lat != null ? { at: { lat: cand.lat, lng: cand.lng } } : {}), ...(cand.addr != null ? { addr: cand.addr } : {}) }],
    });
    if (!gs.length) { toast('建立失敗，換個名字再試一次'); return; }
    // 那天最大的 order ＋1（2026-12-10）：原本用「那天有幾筆」，刪過景點留下空號時會跟最後一站同號
    const order = store.spotsOf(tripId).filter((x) => (x.day || 1) === d)
      .reduce((m, x) => Math.max(m, Number.isFinite(x.order) ? x.order : -1), -1) + 1;
    for (const sp of gs) {
      sp.day = d; sp.order = order;
      sp.startMin = startMin; sp.stayMin = stayMin;
      if ((sp.lat == null || sp.lng == null) && cand.lat != null) {
        sp.lat = cand.lat; sp.lng = cand.lng; sp.geoSrc = cand.curated ? 'db' : (cand.wiki ? 'wiki' : 'osm');
      }
      // P4：Google 挑的只存 place ID（條款准許長期存的只有它）；座標上面那行只會是 Nominatim 的。
      // v1.104 起寫 googlePlaceId：以前寫 placeId，名字對到景點庫時會把景點庫編號蓋掉（那一站就不算景點庫、拍照任務的類型也跟著錯）
      if (cand.googlePlaceId) sp.googlePlaceId = cand.googlePlaceId;
      await store.put(sp);
    }
    for (const q of gq) await store.put(q);
    // 行程日期不夠長就順手延長（沿用 plan.js 的規則）
    if (t.startDate) {
      const need = new Date(new Date(t.startDate).getTime() + (Math.max(d, totalDays()) - 1) * 86400000)
        .toISOString().slice(0, 10);
      if (!t.endDate || need > t.endDate) store.patch(tripId, { endDate: need }).catch(() => {});
    }
    enrichTrip(tripId).catch(() => {});
    addedCount++;
    addedLine.hidden = false;
    addedLine.textContent = `已加入 ${addedCount} 個景點，可以繼續搜尋下一個`;
    if (row) {
      row.classList.add('fs-done');
      closeSheet(row);
      const btn = row.querySelector('.fs-add');
      if (btn) { btn.textContent = `✔ 已加入第 ${d} 天`; btn.disabled = true; }
    }
    // 2026-12-11 (A) 完成時刻：加入一個景點 → 鬍鬍抱地圖（扣在提示上緣，js/ui.js 的 toastDone）
    toastDone(cand.manual && !gTrip()
      ? `已加入「${cand.name}」（沒有座標，之後可按「自動找出位置」補）`
      : `已加入「${cand.name}」`, 'spot');
  }
}
