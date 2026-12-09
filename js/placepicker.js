// 「國家 → 地區 → 城市 → 地點」的階層選景點（建行程頁、調整行程頁的「從景點清單挑」共用一份）。
//
// 2026-12-09 從 views/create.js 搬出來（Yolin 實機回報 #3：調整行程回不到建行程那種選法；#4b：下方輸入框
// 搜不到「定山溪」；#5：已選的框擋住畫面、框內的線不見）。三件都改在這裡，兩個畫面一起好。
//
// 改動時不要弄回去的幾條：
// 1. **免費地圖（Nominatim）只能按鈕觸發**：打字只搜本機景點庫（零請求）；要問 Nominatim 一定是使用者按
//    「🗺️ 用免費地圖找」那一下（使用規範禁止打字即搜；節流與快取在 geocode.js）。
// 2. **景點庫沒有的地點不出題、不猜類型**（v1.74）：免費地圖挑的只帶名稱與座標，產生時走 generateForTrip
//    的「沒對上景點庫」那條路——留白。座標是加入當下就寫進去的（applyPickedCoords），不事後重查。
// 3. **已選的框不准蓋住內容**：選多了預設收起來只剩一行；展開時標籤區的高度剛好是整數列（量出來的），
//    不會有一列被切掉半截（框內的線被切掉就是這樣來的：96px 裝不下兩列 46px 的標籤＋間距）。
//    layout 由 scripts/pickertest.mjs 守著。

import { h } from './ui.js';
import { placeHierarchy, placesOfCity, searchPlaces } from './quests/generate.js';
import { placeIconForEntry, placeIconImg } from './placeicon.js';

const AUTO_COLLAPSE_OVER = 3;          // 選超過這麼多個，已選的框預設收成一行
const BAR_MAX_VH = 0.3;                // 展開時已選的框最多佔畫面高度的三成

// opts.startCity：城市名（例：行程的 region「札幌」），對得上就直接打開那個城市
// opts.already：Set(景點庫 id)——這趟已經有的，卡片標「已在行程」、不能再選
// opts.onChange()：已選的有變動時叫
export async function createPlacePicker({ startCity = '', already = new Set(), onChange = () => {} } = {}) {
  const idx = await placeHierarchy();
  const picked = new Map();            // key -> 景點庫那一筆的摘要｜{ osm:true, name, lat, lng, fullName, cityName }
  let nav = { country: null, region: null, city: null, district: null };
  let barOpen = null;                  // null＝照預設（選太多就收）；true／false＝使用者自己按過
  let lastPickDel = 0;

  const cget = (id) => idx.countries.find((c) => c.id === id);
  const cget2 = (cid, rid) => cget(cid).regions.find((r) => r.id === rid);
  const cget3 = (cid, rid, ciId) => cget2(cid, rid).cities.find((c) => c.id === ciId);

  if (startCity) {
    outer: for (const c of idx.countries || []) for (const r of c.regions || []) for (const ci of r.cities || []) {
      if (ci.name === startCity) { nav = { country: c.id, region: r.id, city: ci.id, district: null }; break outer; }
    }
  }

  const crumb = h('div', { class: 'crumb' });
  const picker = h('div', { class: 'picker' });
  const pickedBar = h('div', { class: 'picked-bar', hidden: true });

  function changed() { drawPickedBar(); try { onChange(); } catch { /* noop */ } }

  function drawCrumb() {
    const n = nav;
    const steps = [{ label: '選地區', to: {} }];
    if (n.country) steps.push({ label: cget(n.country).emoji + ' ' + cget(n.country).name, to: { country: n.country } });
    if (n.region) steps.push({ label: cget2(n.country, n.region).name, to: { country: n.country, region: n.region } });
    if (n.city) steps.push({ label: cget3(n.country, n.region, n.city).name, to: nav });
    crumb.replaceChildren(...steps.map((s, i) => h('span', {},
      i > 0 ? h('span', { class: 'crumb-sep' }, '›') : null,
      h('button', {
        class: 'crumb-btn' + (i === steps.length - 1 ? ' cur' : ''),
        onclick: () => { nav = { ...s.to }; draw(); },
      }, s.label),
    )));
  }

  function draw() {
    drawCrumb();
    const n = nav;
    picker.replaceChildren();
    if (!n.country) {
      picker.append(grid(idx.countries.map((c) => bigBtn(`${c.emoji} ${c.name}`, () => { nav = { country: c.id }; draw(); }))));
      return;
    }
    if (!n.region) {
      picker.append(grid(cget(n.country).regions.map((r) => bigBtn(r.name, () => { nav = { country: n.country, region: r.id }; draw(); }))));
      return;
    }
    if (!n.city) {
      const r = cget2(n.country, n.region);
      picker.append(grid(r.cities.map((ci) =>
        bigBtn(`${ci.emoji} ${ci.name}`, () => { nav = { country: n.country, region: n.region, city: ci.id, district: null }; draw(); }))));
      // 景點庫只收了這幾個城市（例：北海道目前只有札幌）。照實講、指向下面的免費地圖搜尋，不臨時編景點（v1.74）
      picker.append(h('p', { class: 'form-hint pk-few' },
        `${r.name}的景點庫目前只收了${r.cities.map((c) => c.name).join('、')}。其他地方用下面的搜尋框，景點庫沒有的可以按「用免費地圖找」。`));
      return;
    }
    drawCity();
  }

  async function drawCity() {
    const ci = cget3(nav.country, nav.region, nav.city);
    picker.replaceChildren(h('div', { class: 'center-fill', style: 'min-height:120px' }, h('div', { class: 'spinner' })));
    const all = await placesOfCity(ci.id);
    const districts = ['全部', ...ci.districts.filter((d) => all.some((p) => matchDistrict(p.district, d)))];
    const active = nav.district || '全部';
    const chips = h('div', { class: 'quick-pick' }, ...districts.map((d) =>
      h('button', { class: (active === d ? 'on' : '') + ' chip-sm', onclick: () => { nav.district = d === '全部' ? null : d; drawCity(); } }, d)));
    const shown = active === '全部' ? all : all.filter((p) => matchDistrict(p.district, active));
    picker.replaceChildren(chips, h('div', { class: 'stack' }, ...shown.map((p) => placeCard(p, ci.id))));
  }

  function matchDistrict(placeDist, chip) {
    if (!placeDist) return false;
    const base = chip.split('（')[0];
    return placeDist === chip || placeDist.startsWith(base) || placeDist.includes(base);
  }

  function cityNameNow() {
    try { return nav.city ? cget3(nav.country, nav.region, nav.city).name : ''; } catch { return ''; }
  }

  function placeCard(p, cityId) {
    const inTrip = already.has(p.id);
    const on = picked.has(p.id);
    const card = h('button', {
      class: 'place-card' + (on ? ' on' : '') + (inTrip ? ' in-trip' : ''),
      disabled: inTrip,
      onclick: () => {
        if (picked.has(p.id)) picked.delete(p.id);
        else picked.set(p.id, { name: p.name, cityId, cityName: p.cityName || cityNameNow(), blurb: p.blurb, emoji: p.emoji, primary: p.primary });
        card.classList.toggle('on');
        card.querySelector('.pc-add').textContent = picked.has(p.id) ? '✓ 已選' : '＋';
        changed();
        drawSearch();
      },
    },
      h('span', { class: 'pc-emoji' }, placeIconForEntry(p) ? placeIconImg(placeIconForEntry(p), p.emoji || '📍') : (p.emoji || '📍')),
      h('span', { class: 'pc-main' },
        h('span', { class: 'pc-name' }, p.name, p.hot ? h('span', { class: 'tag tag-hot' }, '熱門') : null),
        p.blurb ? h('span', { class: 'pc-blurb' }, p.blurb) : null,
        h('span', { class: 'pc-tags' }, ...(p.must || []).slice(0, 3).map((m) => h('span', { class: 'tag tag-must' }, m))),
      ),
      h('span', { class: 'pc-add' }, inTrip ? '已在行程' : on ? '✓ 已選' : '＋'),
    );
    return card;
  }

  // ---- 搜尋：打字只搜景點庫（本機、零請求）；免費地圖要按鈕 ----
  const searchField = h('input', { class: 'field', type: 'search', enterkeyhint: 'search', placeholder: '🔍 找不到？打幾個字搜（士林夜市、淡水、定山溪…）' });
  const searchResults = h('div', { class: 'stack', style: 'margin-top:8px' });
  const osmResults = h('div', { class: 'stack pk-osm', style: 'margin-top:8px' });
  let searchTimer = null;
  let osmFor = '';                      // osmResults 目前是哪個關鍵字的結果
  searchField.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(drawSearch, 220); });
  searchField.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); osmSearch(); } });

  function osmBtn(q) {
    return h('button', { class: 'btn btn-soft btn-block pk-osm-btn', type: 'button', onclick: () => osmSearch() },
      `🗺️ 用免費地圖找「${q}」`);
  }
  async function drawSearch() {
    const q = searchField.value.trim();
    if (q !== osmFor) { osmResults.replaceChildren(); osmFor = ''; }
    if (!q) { searchResults.replaceChildren(); return; }
    const hits = await searchPlaces(q);
    if (searchField.value.trim() !== q) return;                    // 打字中又變了
    const cards = hits.map((p) => {
      const card = placeCard(p, p.cityId);
      card.prepend(h('span', { class: 'pc-city' }, `${p.cityName} · `));
      return card;
    });
    searchResults.replaceChildren(
      ...(hits.length ? cards : [h('p', { class: 'muted sm', style: 'padding:8px 2px' }, `景點庫裡沒有「${q}」。`)]),
      ...(osmFor === q ? [] : [osmBtn(q)]));
  }

  // 帶地區（目前點到的地區或城市）提高命中：「定山溪 北海道」。有城市就拿那個城市景點的中心當偏好（不是限制）
  async function osmSearch() {
    const q = searchField.value.trim();
    if (!q) { searchField.focus(); return; }
    clearTimeout(searchTimer);
    await drawSearch();
    osmFor = q;
    searchResults.querySelector('.pk-osm-btn')?.remove();
    osmResults.replaceChildren(h('p', { class: 'form-hint center' }, '免費地圖搜尋中…'));
    let region = '';
    let near = null;
    try {
      if (nav.region) region = cget2(nav.country, nav.region).name;
      else if (nav.country) region = cget(nav.country).name;
      if (nav.city) {
        const ps = (await placesOfCity(nav.city)).filter((p) => p.lat != null && p.lng != null);
        if (ps.length) near = { lat: ps.reduce((n, p) => n + p.lat, 0) / ps.length, lng: ps.reduce((n, p) => n + p.lng, 0) / ps.length };
      }
    } catch { /* 沒有地區就不帶 */ }
    const { geocodeSearch, geoTypeLabel } = await import('./geocode.js');
    const list = await geocodeSearch(q, { region, near });
    if (osmFor !== q) return;
    if (list === null) {
      osmResults.replaceChildren(h('p', { class: 'muted sm' }, '沒有網路，免費地圖搜尋需要連線。'));
      return;
    }
    if (!list.length) {
      osmResults.replaceChildren(h('p', { class: 'muted sm' },
        `免費地圖也找不到「${q}」。可以換個寫法再試，或在下面「進階」直接打字（不在景點庫的地點不會自動出題）。`));
      return;
    }
    osmResults.replaceChildren(h('p', { class: 'form-hint' }, '免費地圖（OpenStreetMap）的結果：'), ...list.map((o) => {
      const key = `osm:${o.lat},${o.lng}`;
      const on = picked.has(key);
      const card = h('button', {
        class: 'place-card pk-osm-card' + (on ? ' on' : ''), type: 'button',
        onclick: () => {
          if (picked.has(key)) picked.delete(key);
          else picked.set(key, { osm: true, name: o.name, lat: o.lat, lng: o.lng, fullName: o.fullName || '', cityName: cityNameNow() || region });
          card.classList.toggle('on', picked.has(key));
          card.querySelector('.pc-add').textContent = picked.has(key) ? '✓ 已選' : '＋';
          changed();
        },
      },
        h('span', { class: 'pc-emoji' }, '📍'),
        h('span', { class: 'pc-main' },
          h('span', { class: 'pc-name' }, o.name),
          h('span', { class: 'pc-blurb' }, [o.wiki ? '維基百科' : geoTypeLabel(o.cls, o.type), o.fullName].filter(Boolean).join('｜') || 'OpenStreetMap')),
        h('span', { class: 'pc-add' }, on ? '✓ 已選' : '＋'));
      return card;
    }));
  }

  // ---- 已選的框 ----
  const isOpen = () => (barOpen === null ? picked.size <= AUTO_COLLAPSE_OVER : barOpen);
  function drawPickedBar() {
    pickedBar.hidden = picked.size === 0;
    if (!picked.size) { pickedBar.replaceChildren(); return; }
    const open = isOpen();
    const names = [...picked.values()].map((v) => v.name);
    const chips = h('div', { class: 'pb-chips' }, ...[...picked.entries()].map(([id, v]) =>
      h('span', { class: 'chip chip-sm' }, !v.osm && placeIconForEntry(v) ? [placeIconImg(placeIconForEntry(v), v.emoji || '📍'), ' ', v.name] : `${v.emoji || '📍'} ${v.name}`,
        h('button', { class: 'chip-x', type: 'button', 'aria-label': '移除 ' + v.name, onclick: () => {
          if (Date.now() - lastPickDel < 350) return;
          lastPickDel = Date.now();
          picked.delete(id); changed(); draw(); drawSearch();
          if (osmFor) { osmFor = ''; osmResults.replaceChildren(); }
        } }, '×'))));
    pickedBar.classList.toggle('pb-closed', !open);
    pickedBar.replaceChildren(
      h('div', { class: 'pb-head' },
        h('span', { class: 'pb-count' }, `已選 ${picked.size} 個`),
        open ? null : h('span', { class: 'pb-sum' }, names.slice(-2).join('、') + (names.length > 2 ? ' …' : '')),
        h('button', { class: 'pb-toggle', type: 'button', 'aria-expanded': String(open),
          onclick: () => { barOpen = !open; drawPickedBar(); } }, open ? '收起' : '展開')),
      ...(open ? [chips] : []),                                      // replaceChildren(null) 會插進一個「null」字
    );
    if (open) requestAnimationFrame(() => fitChips(chips));
  }
  // 標籤區的高度收在「整數列」：量每一列的底，取不超過上限的最後一列。超過的部分捲動看。
  function fitChips(chips) {
    if (!chips.isConnected) return;
    const kids = [...chips.children];
    if (!kids.length) return;
    const top = chips.getBoundingClientRect().top;
    const cap = Math.max(60, window.innerHeight * BAR_MAX_VH - 50);
    const bottoms = [...new Set(kids.map((k) => Math.ceil(k.getBoundingClientRect().bottom - top)))].sort((a, b) => a - b);
    let fit = bottoms[0];
    for (const b of bottoms) if (b <= cap) fit = b;
    const all = bottoms[bottoms.length - 1];
    chips.style.maxHeight = (all <= cap ? all : fit) + 4 + 'px';    // +4：標籤的框線與內距，不被切到
  }

  draw();

  return {
    crumb, picker, pickedBar, picked,
    searchBox: h('div', { style: 'margin-top:12px' }, searchField, searchResults, osmResults),
    nav: () => ({ ...nav }),
    redraw: () => { draw(); drawPickedBar(); },
    clear: () => { picked.clear(); barOpen = null; draw(); drawSearch(); drawPickedBar(); },
  };
}

// 已選的 → generateForTrip 的 items。景點庫的帶 placeId；免費地圖的只帶名稱（座標之後由 applyPickedCoords 寫）。
export function pickedItems(picked, dayOf) {
  return [...picked.entries()].map(([key, v], i) => (v.osm ? { name: v.name, day: dayOf(i) } : { placeId: key, day: dayOf(i) }));
}
// 免費地圖挑的，加入當下就把座標寫進去（generateForTrip 沒對上景點庫的會是 null）。同名只配一次。
export function applyPickedCoords(spots, picked) {
  const left = [...picked.values()].filter((v) => v.osm);
  for (const sp of spots) {
    if (sp.lat != null && sp.lng != null) continue;
    const i = left.findIndex((v) => v.name === sp.name);
    if (i < 0) continue;
    sp.lat = left[i].lat; sp.lng = left[i].lng; sp.geoSrc = 'osm';
    left.splice(i, 1);
  }
  return spots;
}

function grid(children) { return h('div', { class: 'quick-pick' }, ...children); }
function bigBtn(label, onclick) { return h('button', { class: 'pick-big', onclick }, label); }
