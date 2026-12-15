// 當日真實地圖（2026-11-05，取代甲的示意插畫；規格 docs/SPEC_真實地圖.md）。
// 底圖是 OpenStreetMap 圖磚（js/tilemap.js）；圖釘＝當天第幾站（沒座標的站跳號、列在圖下）；
// 站與站之間畫**直線**虛線（不是真的路線——我們沒有路線資料）；地圖下一排站名標籤：「全」看整天、點一站看那一站。
// 回放沿用 daymap.js 的 dayPlayer（時鐘只在到站時顯示、沒位置的站停下來寫明）。
// 沒網路、這一天的圖磚一張都載不到 → 整個換成示意圖，並寫明「目前沒有網路」（Yolin 2026-11-05 接受）。
// 🔶 樣式（圖釘卡片、粉紅色、標籤排版）依 Dispatch 轉述、原圖未核；這一版先做骨架與互動，樣式最後定。
import { h } from './ui.js';
import { tileMap } from './tilemap.js';
import { dayMapModel, dayMap, dayPlayer, missingNote, dayAreas } from './daymap.js';
import { LEG_ICON } from './legs.js';
import { listOnly } from './gmapengine.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; };
export const Z_STOP = 15;                 // 點一站時至少放大到街區級

export function dayRealMap(daySpots, timeOf, opts = {}) {
  // engine：底圖。不給＝免費地圖（tileMap）；有開 Google 的行程由 js/gtrip.js 給 Google 那一個（v1.112）
  const { hasPhoto = () => false, photoOf = null, playKey = '', engine = null } = opts;
  const m = dayMapModel(daySpots, timeOf, hasPhoto);
  if (!m.placed.length) return dayMap(daySpots, timeOf, opts);          // 全部沒座標：沿用示意圖那份「畫不出地圖」的說明

  const wrap = h('div', { class: 'daymap is-real', dataset: { sel: '0' } });
  // 「整天」一律明講框進全部的站：引擎的 fit 會把「回家」改成最後一次 fit 的那幾點，放大過一區之後 home() 會回到那一區
  const allPts = m.placed.map((p) => ({ lat: p.lat, lng: p.lng }));
  const map = (engine || tileMap)({ height: 280, onHome: () => { map.fit(allPts); select(0, false); } });
  const lines = svg('svg', { class: 'rm-lines', 'aria-hidden': 'true' });
  const pinLayer = h('div', { class: 'rm-pins' });
  const cursor = h('div', { class: 'rm-cursor', 'aria-hidden': 'true' });
  cursor.hidden = true;
  map.over.append(lines, pinLayer, cursor);
  // 移動中、而且這一段設了交通方式（有圖示的那幾種）→ 游標換成那個圖示；到站、沒設、「其他」→ 圓點
  const setMode = (mode) => {
    const ic = (mode && LEG_ICON[mode]) || '';
    if (cursor.dataset.mode === (ic ? mode : '')) return;
    cursor.dataset.mode = ic ? mode : '';
    cursor.classList.toggle('is-mode', !!ic);
    cursor.textContent = ic;
  };

  // 圖釘：卡片＋編號。卡片裡只放有根據的東西——那一站使用者拍的最新照片；沒有就只放編號（不照名字猜圖示）
  const pins = m.placed.map((p) => {
    const card = h('span', { class: 'rm-pin-card' }, h('span', { class: 'rm-pin-big' }, String(p.n)));
    const el = h('button', { class: 'rm-pin', type: 'button', dataset: { spot: p.id, n: String(p.n) }, 'aria-label': `第 ${p.n} 站 ${p.name}`, onclick: () => select(p.n, true) },
      card, h('span', { class: 'rm-pin-n' }, String(p.n)));
    pinLayer.append(el);
    if (photoOf && hasPhoto(daySpots.find((x) => x.id === p.id))) {
      Promise.resolve(photoOf(daySpots.find((x) => x.id === p.id))).then((url) => {
        if (!url) return;
        card.replaceChildren(h('img', { class: 'rm-pin-photo', src: url, alt: '' }));
        el.classList.add('has-photo');
      }).catch(() => {});
    }
    return { p, el };
  });
  const segs = m.placed.slice(1).map((b, i) => {
    const a = m.placed[i];
    const ln = svg('line', { class: 'rm-seg' + (b.n - a.n > 1 ? ' is-gap' : ''), 'data-from': a.n, 'data-to': b.n });
    lines.append(ln);
    return { a, b, ln };
  });

  let cur = null;                                         // 回放游標的經緯度
  function draw() {
    const w = map.el.clientWidth || 340, hh = 280;
    lines.setAttribute('width', w); lines.setAttribute('height', hh);
    for (const { p, el } of pins) { const q = map.project(p.lat, p.lng); el.style.transform = `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px)`; }
    for (const { a, b, ln } of segs) {
      const qa = map.project(a.lat, a.lng), qb = map.project(b.lat, b.lng);
      ln.setAttribute('x1', qa.x.toFixed(1)); ln.setAttribute('y1', qa.y.toFixed(1)); ln.setAttribute('x2', qb.x.toFixed(1)); ln.setAttribute('y2', qb.y.toFixed(1));
    }
    if (cur) { const q = map.project(cur.lat, cur.lng); cursor.style.transform = `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px)`; }
  }
  map.onRender(draw);

  // 站名標籤列：「全」＋每一站（沒座標的也列，點了不移地圖、改寫明沒有位置）
  const steps = [...m.placed.map((p) => ({ ...p, pin: true })), ...m.missing.map((x) => ({ ...x, pin: false }))].sort((a, b) => a.n - b.n);
  const chip = (n, label, extra = '') => h('button', { class: 'rm-chip' + extra, type: 'button', dataset: { n: String(n) }, 'aria-pressed': 'false', onclick: () => select(n, true) },
    h('span', { class: 'rm-chip-n' }, n ? String(n) : '全'), h('span', { class: 'rm-chip-t' }, label));
  // 「放大這一區」（v1.125.0）：同一天有長距離移動、之後幾站擠成一點時（daymap.js 的 dayAreas），每一區一顆，排在「整天路線」後面。
  // 標籤只寫站的編號（不猜地名）。代號用 a0、a1…，跟站的編號（數字）分開。
  const areas = dayAreas(m.placed);
  const areaKey = (a) => `${m.placed.find((p) => p.n === a.from)?.id || ''}|${m.placed.find((p) => p.n === a.to)?.id || ''}`;
  const areaChips = areas.map((a, i) => h('button', { class: 'rm-chip is-area', type: 'button', dataset: { n: 'a' + i }, 'aria-pressed': 'false',
    'aria-label': `放大第 ${a.from} 到 ${a.to} 站那一帶`, onclick: () => selectArea(i, true) },
    h('span', { class: 'rm-chip-n' }, '🔍'), h('span', { class: 'rm-chip-t' }, `${a.from}–${a.to} 站一帶`)));
  const chips = [chip(0, '整天路線', ' is-all'), ...areaChips, ...steps.map((s) => chip(s.n, s.name, s.pin ? '' : ' is-missing'))];
  const strip = h('div', { class: 'rm-strip', role: 'group', 'aria-label': '選一站看地圖' }, ...chips);
  const selNote = h('p', { class: 'rm-selnote', 'aria-live': 'polite' });
  selNote.hidden = true;

  // mark：只改選中的樣子；select：再加上移動地圖
  function mark(n) {
    wrap.dataset.sel = String(n);
    for (const c of chips) c.setAttribute('aria-pressed', String(c.dataset.n === String(n)));
    const s = steps.find((x) => x.n === n);
    for (const { p, el } of pins) { el.classList.toggle('is-sel', p.n === n); el.classList.toggle('is-dim', n !== 0 && !!s?.pin && p.n !== n); }
    selNote.hidden = true;
    if (s && !s.pin) { selNote.textContent = `${s.n}. ${s.name}：這一站沒有位置，地圖上沒畫`; selNote.hidden = false; }
    return s;
  }
  function select(n, fromUser) {
    const s = mark(n);
    if (n === 0) { if (fromUser) map.fit(allPts); }
    else if (s && s.pin) map.focus(s.lat, s.lng, Z_STOP);
    if (fromUser) playZone = null;   // 使用者自己換了畫面：回放下一步重新判斷要不要跟
    remember();
    const on = chips.find((c) => c.dataset.n === String(n));
    // 只橫向捲標籤列，把選中的那顆捲到中間；不用 scrollIntoView（標籤列不完全在畫面上時，它會連整頁一起上下捲、可能把地圖捲到黏住的日期列底下）
    if (on && fromUser) strip.scrollTo({ left: Math.max(0, on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2), behavior: 'smooth' });
  }
  // 選一區：那一區以外的圖釘變淡，地圖縮放到剛好裝下那一區的站
  function markArea(i) {
    const a = areas[i];
    if (!a) return null;
    wrap.dataset.sel = 'a' + i;
    for (const c of chips) c.setAttribute('aria-pressed', String(c.dataset.n === 'a' + i));
    for (const { p, el } of pins) { el.classList.remove('is-sel'); el.classList.toggle('is-dim', !a.ns.includes(p.n)); }
    selNote.hidden = true;
    return a;
  }
  function selectArea(i, fromUser) {
    const a = markArea(i);
    if (!a) return;
    map.fit(a.pts);
    if (fromUser) playZone = null;   // 使用者自己換了畫面：回放下一步重新判斷要不要跟
    remember();
    const on = areaChips[i];
    if (on && fromUser) strip.scrollTo({ left: Math.max(0, on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2), behavior: 'smooth' });
  }
  chips[0].setAttribute('aria-pressed', 'true');

  // 回放：游標用經緯度內插（使用者縮放、拖地圖時照樣跟得上）；標籤列跟著標出目前那一站，但不移動地圖（v1）
  // 回放跟著放大（v1.126.0；Yolin 2026-12-15 影片：播到長距離之後的那幾站，游標在同一個點上原地不動）：
  // 游標在某一區裡（停在區內的站、或在區內兩站之間移動）→ 地圖放大到那一區；離開那一區（長距離那一段）→ 回到整天。
  // 這一天沒有分區（dayAreas 回空）時完全不動地圖，照舊。playZone：null＝還沒開始、-1＝整天、其餘＝第幾區。
  let playZone = null;
  function playView(ns) {
    if (!areas.length) return;
    const z = areas.findIndex((a) => ns.every((n) => a.ns.includes(n)));
    if (z === playZone) return;
    playZone = z;
    if (z >= 0) { markArea(z); map.fit(areas[z].pts); } else { mark(0); map.fit(allPts); }
  }
  const player = dayPlayer(m, {
    show: (p, dim) => { playView([p.n]); cur = { lat: p.lat, lng: p.lng }; cursor.hidden = false; cursor.classList.toggle('is-dim', !!dim); setMode(null); draw(); },
    between: (a, b, t, mode) => { playView([a.n, b.n]); cur = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }; cursor.hidden = false; cursor.classList.remove('is-dim'); setMode(mode); draw(); },
    onStep: (s) => {
      for (const c of chips) c.classList.toggle('is-now', !!s && c.dataset.n === String(s.n));
      if (!s) { cur = null; cursor.hidden = true; if (playZone !== null && playZone >= 0) { mark(0); map.fit(allPts); } playZone = null; }   // 走完：回到整天
    },
  }, map.el, playKey);

  const hasGap = segs.some((s) => s.b.n - s.a.n > 1);
  // 地圖底下那句直線說明 2026-12-11 10:01 Yolin 點名刪掉；有沒位置的站時那一句照留（它講的是淡色線，不是同一件事）
  const note = hasGap ? h('p', { class: 'dm-note' }, '淡色線中間有沒位置的站。') : null;
  wrap.append(map.el, strip, selNote, player, ...(note ? [note] : []));
  const miss = missingNote(m);
  if (miss) wrap.append(miss);

  // 沒網路：這一天要的圖磚全部載不到 → 換成示意圖並寫明（看過的圖磚由 Service Worker 留著，那種情況不會走到這裡）
  let fell = false;
  map.onStatus(({ failed, total, reason }) => {
    if (fell || !total || failed < total) return;
    fell = true;
    // Google 底圖載不起來：只列站名，不退回示意圖（示意圖會把 Google 座標畫在非 Google 的圖上；條款 15.2）
    if (engine) { wrap.replaceWith(listOnly(steps.map((s) => `${s.n}. ${s.name}`), reason || 'error')); return; }
    const alt = dayMap(daySpots, timeOf, opts);
    alt.prepend(h('p', { class: 'rm-offline', role: 'status' }, '目前沒有網路，先顯示示意圖。有網路時看過的地方，之後沒網路也看得到。'));
    wrap.replaceWith(alt);
  });

  map.fit(allPts);
  // 行程頁會因為同步進來整頁重畫：同一天重畫出來的地圖，接著用剛剛的視野與選中的那一站（用景點 id 對，站被重排也不會選錯）
  function remember() {
    if (!playKey) return;
    const sel = String(wrap.dataset.sel || '0');
    const ai = sel.startsWith('a') ? Number(sel.slice(1)) : -1;
    const n = ai >= 0 ? 0 : Number(sel);
    kept.set(playKey, { selId: n ? steps.find((x) => x.n === n)?.id || '' : '', area: ai >= 0 && areas[ai] ? areaKey(areas[ai]) : '', view: map.view() && { ...map.view() } });
  }
  const saved = playKey && kept.get(playKey);
  if (saved) {
    const s = saved.selId ? steps.find((x) => x.id === saved.selId) : null;
    const ai = saved.area ? areas.findIndex((a) => areaKey(a) === saved.area) : -1;   // 用頭尾兩站的 id 對，站被重排、區不見了就回「整天」
    if (saved.view) map.setView(saved.view);
    if (ai >= 0) markArea(ai); else mark(s ? s.n : 0);
  }
  map.onRender(remember);
  return wrap;
}
const kept = new Map();          // playKey（行程:第幾天）→ { selId, view }
