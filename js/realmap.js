// 當日真實地圖（2026-11-05，取代甲的示意插畫；規格 docs/SPEC_真實地圖.md）。
// 底圖是 OpenStreetMap 圖磚（js/tilemap.js）；圖釘＝當天第幾站（沒座標的站跳號、列在圖下）；
// 站與站之間畫**直線**虛線（不是真的路線——我們沒有路線資料）；地圖下一排站名標籤：「全」看整天、點一站看那一站。
// 回放沿用 daymap.js 的 dayPlayer（時鐘只在到站時顯示、沒位置的站停下來寫明）。
// 沒網路、這一天的圖磚一張都載不到 → 整個換成示意圖，並寫明「目前沒有網路」（Yolin 2026-11-05 接受）。
// 🔶 樣式（圖釘卡片、粉紅色、標籤排版）依 Dispatch 轉述、原圖未核；這一版先做骨架與互動，樣式最後定。
import { h } from './ui.js';
import { tileMap } from './tilemap.js';
import { dayMapModel, dayMap, dayPlayer, missingNote, dayAreas, hasPos } from './daymap.js';
import { LEG_ICON } from './legs.js';
import { listOnly } from './gmapengine.js';

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v)); return el; };
export const Z_STOP = 15;                 // 點一站時至少放大到街區級

export function dayRealMap(daySpots, timeOf, opts = {}) {
  // engine：底圖。不給＝免費地圖（tileMap）；有開 Google 的行程由 js/gtrip.js 給 Google 那一個（v1.112）
  // originStay（v1.129.0，Yolin 2026-12-15「路線圖自動從前一晚住宿出發」）：前一晚住的那一間 { name, lat?, lng? }。
  // 有位置 → 地圖上多一根不編號的「住」圖釘、一條線接到當天第一個有位置的站，回放從它出發；它不是一站（不進標籤列、不佔編號、不產生任務）。
  // 沒位置 → 不畫；Google 底圖時在圖下寫明（免費地圖的行程住宿本來就沒有位置資料，不每天提醒）。
  const { hasPhoto = () => false, photoOf = null, playKey = '', engine = null, originStay = null } = opts;
  const m = dayMapModel(daySpots, timeOf, hasPhoto);
  if (!m.placed.length) return dayMap(daySpots, timeOf, opts);          // 全部沒座標：沿用示意圖那份「畫不出地圖」的說明

  const wrap = h('div', { class: 'daymap is-real', dataset: { sel: '0' } });
  // 「整天」一律明講框進全部的站：引擎的 fit 會把「回家」改成最後一次 fit 的那幾點，放大過一區之後 home() 會回到那一區
  const origin = originStay && hasPos(originStay) ? { stay: true, n: 0, name: originStay.name || '住宿', lat: Number(originStay.lat), lng: Number(originStay.lng) } : null;
  wrap.dataset.origin = origin ? 'stay' : (originStay ? 'nopos' : '');
  const allPts = [...(origin ? [{ lat: origin.lat, lng: origin.lng }] : []), ...m.placed.map((p) => ({ lat: p.lat, lng: p.lng }))];
  const map = (engine || tileMap)({ height: 280, onHome: () => { map.fit(allPts); playZone = null; select(0, false); } });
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

  // 前一晚的住宿：不是按鈕（點了沒有東西可選）、不編號；線用點線，跟站與站之間的虛線分得出來
  const stayPin = origin ? h('div', { class: 'rm-stay', role: 'img', 'aria-label': `前一晚住宿 ${origin.name}` }, h('span', { class: 'rm-stay-dot' }, '住')) : null;
  const staySeg = origin ? svg('line', { class: 'rm-seg is-stay', 'data-from': 'stay', 'data-to': m.placed[0].n }) : null;
  if (origin) { pinLayer.append(stayPin); lines.append(staySeg); }

  let cur = null;                                         // 回放游標的經緯度
  function draw() {
    const w = map.el.clientWidth || 340, hh = 280;
    lines.setAttribute('width', w); lines.setAttribute('height', hh);
    for (const { p, el } of pins) { const q = map.project(p.lat, p.lng); el.style.transform = `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px)`; }
    for (const { a, b, ln } of segs) {
      const qa = map.project(a.lat, a.lng), qb = map.project(b.lat, b.lng);
      ln.setAttribute('x1', qa.x.toFixed(1)); ln.setAttribute('y1', qa.y.toFixed(1)); ln.setAttribute('x2', qb.x.toFixed(1)); ln.setAttribute('y2', qb.y.toFixed(1));
    }
    if (origin) {
      const qo = map.project(origin.lat, origin.lng), q1 = map.project(m.placed[0].lat, m.placed[0].lng);
      stayPin.style.transform = `translate(${qo.x.toFixed(1)}px,${qo.y.toFixed(1)}px)`;
      staySeg.setAttribute('x1', qo.x.toFixed(1)); staySeg.setAttribute('y1', qo.y.toFixed(1)); staySeg.setAttribute('x2', q1.x.toFixed(1)); staySeg.setAttribute('y2', q1.y.toFixed(1));
    }
    if (cur) { const q = map.project(cur.lat, cur.lng); cursor.style.transform = `translate(${q.x.toFixed(1)}px,${q.y.toFixed(1)}px)`; }
  }
  map.onRender(draw);

  // 站名標籤列：「全」＋每一站（沒座標的也列，點了不移地圖、改寫明沒有位置）
  const steps = [...m.placed.map((p) => ({ ...p, pin: true })), ...m.missing.map((x) => ({ ...x, pin: false }))].sort((a, b) => a.n - b.n);
  const chip = (n, label, extra = '') => h('button', { class: 'rm-chip' + extra, type: 'button', dataset: { n: String(n) }, 'aria-pressed': 'false', onclick: () => select(n, true) },
    h('span', { class: 'rm-chip-n' }, n ? String(n) : '全'), h('span', { class: 'rm-chip-t' }, label));
  // 分區（daymap.js 的 dayAreas）：同一天有長距離移動、之後幾站擠成一點時，回放走到那一區會自動放大（見下面 playView）。
  // v1.125.0 原本另有「N–M 站一帶」的按鈕，v1.126.0 Yolin 2026-12-15：「路線圖會自動放大的話就不需要按鈕了」，拿掉。
  // v1.129.0：有住宿出發點時把它當第 0 站一起算——換住宿那天長距離是「住宿→第 1 站」，只看景點的話看不到那一段，
  // 當天幾站擠在一起就不會放大（Yolin 以前是把飯店排成第 1 站才有那一段；現在不用排了，這裡要自己補上）。
  const areas = dayAreas(origin ? [origin, ...m.placed] : m.placed);
  const chips = [chip(0, '整天路線', ' is-all'), ...steps.map((s) => chip(s.n, s.name, s.pin ? '' : ' is-missing'))];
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
    map.fit(z >= 0 ? areas[z].pts : allPts);
  }
  const player = dayPlayer(m, {
    show: (p, dim) => { playView([p.n]); cur = { lat: p.lat, lng: p.lng }; cursor.hidden = false; cursor.classList.toggle('is-dim', !!dim); setMode(null); draw(); },
    between: (a, b, t, mode) => { playView([a.n, b.n]); cur = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t }; cursor.hidden = false; cursor.classList.remove('is-dim'); setMode(mode); draw(); },
    onStep: (s) => {
      for (const c of chips) c.classList.toggle('is-now', !!s && c.dataset.n === String(s.n));
      if (!s) { cur = null; cursor.hidden = true; if (playZone !== null && playZone >= 0) map.fit(allPts); playZone = null; }   // 走完：回到整天
    },
    // 這一天第一個放得上地圖的站，從前一晚的住宿出發（還沒有「上一站」的時候）
    originOf: (s, last) => (origin && !last ? origin : null),
  }, map.el, playKey);

  const hasGap = segs.some((s) => s.b.n - s.a.n > 1);
  // 地圖底下那句直線說明 2026-12-11 10:01 Yolin 點名刪掉；有沒位置的站時那一句照留（它講的是淡色線，不是同一件事）
  const note = hasGap ? h('p', { class: 'dm-note' }, '淡色線中間有沒位置的站。') : null;
  wrap.append(map.el, strip, selNote, player, ...(note ? [note] : []));
  if (originStay && !origin && engine) wrap.append(h('p', { class: 'dm-note rm-staynote' }, originStay.picked
    ? `前一晚住「${originStay.name || '住宿'}」這次取不到地圖位置，地圖上沒畫出發點。`
    : `前一晚住「${originStay.name || '住宿'}」沒有地圖位置，地圖上沒畫出發點。住宿用「用 Google 找」選過就會有。`));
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
    const n = Number(wrap.dataset.sel);
    kept.set(playKey, { selId: n ? steps.find((x) => x.n === n)?.id || '' : '', view: map.view() && { ...map.view() } });
  }
  const saved = playKey && kept.get(playKey);
  if (saved) {
    const s = saved.selId ? steps.find((x) => x.id === saved.selId) : null;
    if (saved.view) map.setView(saved.view);
    mark(s ? s.n : 0);
  }
  map.onRender(remember);
  return wrap;
}
const kept = new Map();          // playKey（行程:第幾天）→ { selId, view }
