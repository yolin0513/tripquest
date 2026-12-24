// 找附近 —— 停車場 / 廁所 / 便利商店 / 加油站（v1.59；藥局在 SOS 頁，不重複）。
//
// 為什麼是獨立頁、不塞進 SOS：SOS 是「走失、急救」的緊急畫面，人在最慌的
// 時候打開它，不該先滾過停車場跟超商；把生活設施混進去會稀釋它的緊急性。

// 機制（Overpass 免金鑰、雙鏡像、12 秒逾時、離線回快取）跟 SOS 完全共用。
//
// 誠實原則：OSM 的車位數（capacity）是地圖上登記的「總車位」，不是即時剩餘。
// 台灣的即時剩餘車位查過：北市舊的免金鑰 JSON 已停、各縣市格式不一、主要管道
// TDX 要註冊金鑰；日本沒有可靠的免費來源。所以這頁只給靜態資料並講明白，
// 即時資訊列為未來的自帶金鑰選配。

import * as store from '../store.js';
import { h, busyIco, mount } from '../ui.js';
import { iconText } from '../uiicons.js';
import { currentPosition, navUrl, fmtDist } from '../geo.js';
import { nearbyLife, LIFE } from '../nearby.js';
import { nearbyParkingGoogle, placesErr } from '../places.js';
import { getMapsKey, mapsBudget, addMapsCalls } from '../aikeys.js';
import { haversine } from '../geo.js';
import { googlePlaceIdOf } from '../maps.js';
import { mountPerch } from '../perch.js';
import { dayForToday, hereSpotOf, nextStop } from '../here.js';

// 找附近裡走代理的類別（廁所 Google 沒有對應類型，照舊只用 OSM）
const PROXY_LIFE = ['parking', 'convenience', 'fuel'];

const KIND_KEY = 'tripquest.nearKind';   // 上次看的是哪一種（只記在這支手機）：旅程中常常反覆找同一種，不用每次從停車場換過去

export default async function nearbyView(tripId, { drawPage, setTop }) {
  setTop({ title: '找附近' });
  // v1.136.0（Yolin 2026-12-17）：用 Google 加入的站也列。那種站只存 place ID、記錄裡沒有座標（條款），以前整站被濾掉；
  // 選到時才取座標（js/gcoords.js，只放這支手機、最多 30 天）。
  const own = (s) => s.lat != null && s.lng != null;
  const spots = tripId ? store.spotsOf(tripId).filter((s) => own(s) || googlePlaceIdOf(s)) : [];
  const page = h('div', { class: 'page nl' });

  let center = null;                                   // { lat, lng, label, google }；google＝座標是 Google 的，只拿去問 Google，不送 OSM
  let pickGen = 0;                                      // 取座標要等：等的時候又換了中心，舊的作廢
  let kind = 'parking';
  try { const k = localStorage.getItem(KIND_KEY); if (k && Object.hasOwn(LIFE, k)) kind = k; } catch { /* 讀不到就從停車場 */ }
  let gen = 0;                                          // 換分類/換中心時作廢舊查詢
  // Google 的結果只活在這一次的畫面上 —— Places 的內容不准長期儲存（除了 place_id），
  // 所以不寫快取、換分類或換中心就丟掉。這也是為什麼 OSM 仍然是預設：離線時要有東西看。
  let gResults = null;
  let mapsKey = '';
  getMapsKey(tripId).then((k) => { mapsKey = k || ''; if (k) refresh(); }).catch(() => {});
  // 2026-12-09 地圖代理（T1）：開行程者為這趟開了「Google 地圖全行程共用」→ 停車場、便利商店、加油站
  // 先用 Google（經同步伺服器、任何旅伴都能用），OSM 照查（離線來源與退路、它的快取要照常更新），
  // 兩份不合併成一張清單；Google 那份不存。沒開 → mp.shared() 是 false，這一段完全不送、畫面照舊。
  let mp = null;
  let useOsm = false;                                   // 使用者按了「回到地圖資料」
  try { mp = await (await import('../mapsproxy.js')).live(); } catch { mp = null; }
  const proxyOn = (k) => !!(mp && tripId && mp.shared(tripId) && PROXY_LIFE.includes(k));

  // ---- 中心：目前位置優先，拿不到就用「現在這一站」，也可手動選景點 ----
  const centerSel = h('select', { class: 'field nl-center', onchange: () => pickCenter(centerSel.value) },
    h('option', { value: 'gps' }, '📍 我的目前位置'),
    ...spots.map((s) => h('option', { value: s.id }, `第 ${s.day || 1} 天 · ${s.name}`)),
  );
  const centerLine = h('p', { class: 'sm muted nl-centerline' }, '正在定位…');

  // ---- 分類大按鈕 ----
  const catBar = h('div', { class: 'nl-cats' });
  const drawCats = () => {
    mount(catBar, ...Object.entries(LIFE).map(([k, m]) =>
      h('button', { class: 'nl-cat' + (k === kind ? ' on' : ''), onclick: () => { kind = k; gResults = null; try { localStorage.setItem(KIND_KEY, k); } catch { /* noop */ } drawCats(); refresh(); } },
        h('span', { class: 'nl-cat-emoji' }, m.emoji),
        h('span', { class: 'nl-cat-label' }, m.label))));
  };
  drawCats();

  const note = h('div', { class: 'nl-note', hidden: true });
  const listBox = h('div', { class: 'nl-list' });
  // 退回免費資料時講出是哪一種（額度用完、到期、關掉了、離線、其他）；沒開時永遠不出現
  const pnote = h('div', { class: 'nl-note nl-pnote', hidden: true });
  page.append(centerSel, centerLine, catBar, note, pnote, listBox);
  drawPage(page);

  async function googlePos(s) {
    if (!mp || !mp.shared(tripId)) return null;
    const pid = googlePlaceIdOf(s);
    try {
      const { coords } = await (await import('../gcoords.js')).live().ensure([pid], (ids) => mp.coords(tripId, ids));
      return coords.get(pid) || null;
    } catch { return null; }
  }
  async function pickCenter(v) {
    const mine = ++pickGen;
    if (v === 'gps') {
      centerLine.textContent = '正在定位…（最多約 10 秒）';
      const pos = await currentPosition({ maxAgeMs: 120000 });
      if (mine !== pickGen) return;
      if (pos) {
        center = { lat: pos.lat, lng: pos.lng, label: '目前位置' };
        gResults = null;
        centerLine.textContent = pos.stale ? '用的是稍早的定位（拿不到新的）' : '以你的目前位置為中心';
      } else if (spots.length) {
        // 沒開定位：退回主頁指到的那一站（旅程中以今天為準，js/here.js；沒有就第一個有座標的景點），並把選單同步過去
        const here = hereSpotOf(tripId) || (dayForToday(store.get(tripId)) > 0 ? nextStop(tripId)?.spot?.id : null);
        const fb = spots.find((s) => s.id === here) || spots.find(own) || spots[0];
        centerSel.value = fb.id;
        return pickCenter(fb.id);
      } else {
        center = null;
        centerLine.textContent = '拿不到位置。請開啟定位權限，或先在行程裡加一個有地點的景點。';
        mount(listBox);
        return;
      }
    } else {
      const s = spots.find((x) => x.id === v);
      if (!s) return;
      if (own(s)) center = { lat: s.lat, lng: s.lng, label: s.name };
      else {
        centerLine.textContent = `正在取得「${s.name}」的位置…`;
        const pos = await googlePos(s);
        if (mine !== pickGen) return;
        if (!pos) {
          center = null; gen++;
          centerLine.textContent = mp && mp.shared(tripId)
            ? `這次拿不到「${s.name}」的位置。等一下再選一次，或改選別站。`
            : `「${s.name}」是用 Google 加入的，要開著 Google 地圖全行程共用才拿得到位置。`;
          mount(listBox);
          return;
        }
        center = { ...pos, label: s.name, google: true };
      }
      centerLine.textContent = `以「${s.name}」為中心`;
      gResults = null;
    }
    refresh();
  }

  async function refresh({ fresh = false } = {}) {
    if (!center) return;
    const my = ++gen;
    const meta = LIFE[kind];
    // 停車場的誠實標示：總車位不是即時剩餘
    if (kind === 'parking') {
      note.hidden = false;
      note.textContent = '🅿️ 車位數是地圖上登記的「總車位」，不是現在剩幾格；收費與否也以現場為準。（即時剩餘車位目前沒有免金鑰的資料來源，先不提供）';
    } else { note.hidden = true; }
    pnote.hidden = true;
    mount(listBox, h('div', { class: 'nl-loading' }, busyIco('lens', 36), `正在找附近的${meta.label}…`));
    // OSM 一定要跑（離線退路；它的快取只有這裡會更新），跟 Google 並行
    // 中心是 Google 的座標：不送去 OSM（條款），只問 Google
    const onlyG = !!center.google;
    const osmP = onlyG ? Promise.resolve({ results: [], stale: false, failed: true, at: 0 }) : nearbyLife(center.lat, center.lng, kind, { fresh });
    let proxyNote = null;
    if (proxyOn(kind) && (!useOsm || onlyG)) {
      const c0 = center;
      const g = await mp.nearby(tripId, kind, c0.lat, c0.lng, { radius: meta.radius, timeoutMs: 8000 });
      if (my !== gen) return;
      if (g.ok && g.results.length) {
        const rows = g.results
          .map((x) => ({ ...x, kind, src: 'google', dist: Math.round(haversine({ lat: c0.lat, lng: c0.lng }, { lat: x.lat, lng: x.lng })) }))
          .sort((a, b) => a.dist - b.dist);
        drawProxy(rows, meta);
        osmP.catch(() => {});                           // 背景照樣跑完、寫快取
        return;
      }
      proxyNote = g.ok ? 'Google 這附近沒有找到，下面是地圖資料。' : mp && (await import('../mapsproxy.js')).fallbackNotice(g.reason);
    }
    const { results, stale, failed, at } = await osmP;
    if (my !== gen) return;                             // 使用者已經切到別的分類/中心
    // v1.116.1：廁所查不到（地圖資料沒有、或服務忙）而這趟有開 Google 共用：改列 Google 的便利商店當備援，標明是「通常可以借廁所」
    if (kind === 'toilets' && !results.length && proxyOn('convenience') && (!useOsm || onlyG)) {
      const c0 = center;
      const g = await mp.nearby(tripId, 'convenience', c0.lat, c0.lng, { radius: LIFE.convenience.radius, timeoutMs: 8000 });
      if (my !== gen) return;
      if (g.ok && g.results.length) {
        const rows = g.results
          .map((x) => ({ ...x, kind: 'convenience', src: 'google', dist: Math.round(haversine({ lat: c0.lat, lng: c0.lng }, { lat: x.lat, lng: x.lng })) }))
          .sort((a, b) => a.dist - b.dist);
        drawProxy(rows, LIFE.convenience);
        listBox.prepend(h('p', { class: 'form-hint nl-toilet-alt' },
          `${onlyG ? '這一站是用 Google 加入的，查不了廁所的地圖資料' : failed ? '廁所的地圖資料這次查不到（服務可能正忙）' : '這附近的地圖資料沒有登記廁所'}。下面是附近的便利商店——通常可以借廁所，進去先問店員。`));
        return;
      }
    }
    if (onlyG) {
      mount(listBox, h('div', { class: 'empty' },
        h('p', {}, kind === 'toilets' ? '這一站是用 Google 加入的，查不了廁所的地圖資料。'
          // 退回的說明都接一句「先用免費的地圖資料」——這裡沒有地圖資料可以退，那半句拿掉
          : proxyNote && !/下面是/.test(proxyNote) ? proxyNote.replace(/[，；]先用[^（。]*地圖資料/, '') : `Google 這附近沒有找到${meta.label}。`),
        h('p', { class: 'form-hint' }, '想看地圖資料，上面改選「我的目前位置」。'),
        mountPerch(h('button', { class: 'btn btn-soft', onclick: () => refresh({ fresh: true }) }, '再試一次'), 'lens', 'c')));
      return;
    }
    if (proxyNote) { pnote.hidden = false; pnote.textContent = proxyNote; }
    if (failed && !results.length) {
      mount(listBox, h('div', { class: 'empty' },
        h('p', {}, navigator.onLine === false ? '現在沒有網路，查不了附近設施。' : '查不到附近設施（服務可能正忙）。'),
        mountPerch(h('button', { class: 'btn btn-soft', onclick: () => refresh({ fresh: true }) }, '再試一次'), 'lens', 'c')));
      return;
    }
    // Google 的結果（按了「再查一次」才會有）取代清單，但 OSM 那份還在，可以切回去
    const useG = kind === 'parking' && gResults && gResults.length;
    const shown = useG ? gResults : results;
    const rows = shown.slice(0, 15).map((it) => card(it, meta));
    mount(listBox,
      h('p', { class: 'sm muted nl-count' },
        useG
          ? `Google 找到 ${shown.length} 個停車場（依距離）`
          : `${meta.radius >= 1000 ? (meta.radius / 1000) + ' 公里' : meta.radius + ' 公尺'}內找到 ${results.length} 個${meta.label}`
            + (results.length > 15 ? '，先列最近 15 個' : '')
            + (stale ? `（離線，這是 ${fmtAge(at)}的結果）` : '')),
      ...(rows.length ? rows : [h('div', { class: 'empty' }, h('p', {}, `這附近查不到${meta.label}`))]),
      // Places 的條款不准把內容存下來，所以這份結果離線就沒有了 —— 要講明白，
      // 不然使用者會以為 App 壞掉
      useG ? h('p', { class: 'sm muted nl-gnote' },
        '這份是 Google 的資料，依規定不會存在手機裡 —— 離線時看不到，會回到地圖資料那一份。')
        : null,
      useG ? h('button', { class: 'btn btn-ghost btn-block', style: 'margin-top:6px',
        onclick: () => { gResults = null; refresh(); } }, '↩︎ 回到地圖資料（可離線）') : null,
      // 全行程共用中、使用者自己切回地圖資料：給一顆切回 Google 的鈕
      (proxyOn(kind) && useOsm) ? h('button', {
        class: 'btn btn-soft btn-block nl-proxy-back', style: 'margin-top:6px', onclick: () => { useOsm = false; refresh(); },
      }, ...iconText('search', '改用 Google 的結果')) : null,
      // 直連的「再查一次」（只有貼了金鑰的那台）：共用開著時 Google 已經是第一順位，不再多一條 Google 路
      (!useG && kind === 'parking' && mapsKey && !proxyOn(kind)) ? h('button', {
        class: 'btn btn-soft btn-block nl-google', style: 'margin-top:6px', onclick: googleAgain,
      }, ...iconText('search', '用 Google 再查一次')) : null,
      h('button', { class: 'btn btn-ghost btn-block', style: 'margin-top:6px', onclick: () => refresh({ fresh: true }) }, '🔄 重新整理'),
    );
  }

  // 「用 Google 再查一次」。OSM 的停車場資料在市區常常只有一塊地、什麼都沒填
  // （v1.66 已經把那種排到後面），資料還是不夠時可以按這顆拿第二意見。
  // Google 的強項是 businessStatus（歇業的直接不列）與營業場所的名稱。
  async function googleAgain() {
    if (!center) return;
    const btn = listBox.querySelector('.nl-google');
    if (btn) { btn.disabled = true; btn.textContent = '查詢中…'; }
    const budget = await mapsBudget(tripId);
    if (!budget.ok) {
      const { toast } = await import('../ui.js');
      toast(budget.noKey ? '還沒設定地圖金鑰' : `這個月的查詢次數用完了（${budget.used}/${budget.cap}）`);
      if (btn) { btn.disabled = false; btn.replaceChildren(...iconText('search', '用 Google 再查一次')); }
      return;
    }
    const my = gen;
    const r = await nearbyParkingGoogle(center.lat, center.lng, mapsKey, { radius: LIFE.parking.radius });
    // **先記帳再看結果作不作廢**。請求已經送到 Google 了，使用者在等待中途換了分類
    // 或換了中心並不會讓那次呼叫變成沒發生 —— 記在作廢檢查後面等於漏記，而這個
    // 計數器是使用者的花費保險絲，漏記就是把保險絲弄鬆。
    await addMapsCalls(tripId, 1);
    if (my !== gen) return;
    if (!r.ok) {
      const { toast } = await import('../ui.js');
      // v1.73.2：placesErr 的文案（「請到旅程設定確認已啟用 Places API (New)、
        // 參照網址限制允許這個網站」）是寫給「正在辦金鑰的那個人」看的，而那個人
        // 在設定頁。「找附近 → 停車場」是長輩自己會按的頁面，API 名詞丟給他沒有意義。
        toast(r.reason === 'key' || r.reason === 'billing'
          ? 'Google 查詢暫時不能用（旅程設定那邊要調一下），先用免費的資料'
          : placesErr(r.reason));
      if (btn) { btn.disabled = false; btn.replaceChildren(...iconText('search', '用 Google 再查一次')); }
      return;
    }
    gResults = r.results
      .map((x) => ({ ...x, dist: Math.round(haversine({ lat: center.lat, lng: center.lng }, { lat: x.lat, lng: x.lng })) }))
      .sort((a, b) => a.dist - b.dist);
    if (!gResults.length) {
      const { toast } = await import('../ui.js');
      toast('Google 這附近也沒有停車場資料');
      gResults = null;
    }
    refresh();
  }

  // 全行程共用的 Google 結果（T1）。跟上面「再查一次」那份一樣只活在這次畫面上、不寫快取。
  function drawProxy(rows, meta) {
    mount(listBox,
      h('p', { class: 'sm muted nl-count nl-proxy' }, `Google 找到 ${rows.length} 個${meta.label}（依距離）`),
      ...rows.map((it) => card(it, meta)),
      h('p', { class: 'sm muted nl-gnote' },
        '這份是 Google 的資料，依規定不會存在手機裡 —— 離線時看不到，會回到地圖資料那一份。'),
      center.google ? null : h('button', { class: 'btn btn-ghost btn-block nl-proxy-osm', style: 'margin-top:6px',
        onclick: () => { useOsm = true; refresh(); } }, '↩︎ 回到地圖資料（可離線）'),
      h('button', { class: 'btn btn-ghost btn-block', style: 'margin-top:6px', onclick: () => refresh({ fresh: true }) }, '🔄 重新整理'),
    );
  }

  function card(it, meta) {
    const chips = [];
    if (it.kind === 'parking') {
      if (it.entrance) chips.push('停車場入口');        // 導航點＝入口，開車最好用
      if (it.cap) chips.push(`總車位 ${it.cap}`);
      if (it.capDis) chips.push(`♿ 無障礙 ${it.capDis} 格`);
      if (it.ptype) chips.push(it.ptype);
      if (it.fee) chips.push(it.fee);
      if (it.customers) chips.push('限顧客');
      // 地圖上只畫了一塊地、什麼都沒填的 —— 排在後面了，但也要講明為什麼它看起來這麼空
      if (it.thin) chips.push('⚠️ 只有位置資料');
    } else if (it.kind === 'toilets') {
      if (it.attached) chips.push('附設廁所');          // 掛在店家/車站上的，不是獨立公廁
      if (it.wheelchair) chips.push('♿ 無障礙');
      if (it.changing) chips.push('🚼 尿布台');
      if (it.fee) chips.push(it.fee);
    } else {
      if (it.h24) chips.push('🕐 24 小時');
    }
    if (!it.h24 && it.hours && it.hours.length <= 30) chips.push(`🕒 ${it.hours}`);
    if (it.src === 'google' && it.openNow === true) chips.push('營業中');
    if (it.src === 'google' && it.openNow === false) chips.push('現在沒營業');
    // 標示出處是 Places 條款的要求，也讓使用者知道這一份跟平常那一份不一樣
    if (it.src === 'google') chips.push('Google');
    if (it.addr) chips.push(it.addr.slice(0, 24));
    // 這類設施多半沒有店名——導航一律用座標（家附近同品牌分店太多，用店名會被
    // 地圖帶去別間；這是「地名優先」規則的合理例外）
    return h('div', { class: 'nl-card' },
      h('div', { class: 'nl-card-main' },
        h('div', { class: 'nl-name' }, `${meta.emoji} ${it.name || defName(it.kind)}`),
        h('div', { class: 'nl-dist' }, fmtDist(it.dist)),
        chips.length ? h('div', { class: 'nl-chips' }, ...chips.map((c) => h('span', { class: 'nl-chip' }, c))) : null,
      ),
      h('a', { class: 'btn btn-primary nl-go', href: navUrl(it.lat, it.lng), target: '_blank', rel: 'noopener' }, '🧭 導航'),
    );
  }

  function defName(k) {
    return { parking: '停車場', toilets: '公共廁所', convenience: '便利商店', fuel: '加油站' }[k] || '設施';
  }
  function fmtAge(at) {
    const m = Math.round((Date.now() - at) / 60000);
    return m < 60 ? `${m} 分鐘前` : m < 1440 ? `${Math.round(m / 60)} 小時前` : `${Math.round(m / 1440)} 天前`;
  }

  await pickCenter('gps');
}
