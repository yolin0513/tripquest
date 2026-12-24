// 一站的快速面板（2026-12-24）：行程分頁點站卡、調整行程點那一站，開的都是這一張。
// 改幾點到、停留多久、搬到別天、刪掉，都不用換頁；改名字、標籤、位置在「更多設定」那一頁（js/views/spot.js）。
// 以前改今天第二站的時間：行程分頁 → 調整每天的行程（一律從第 1 天開始）→ 往下找 → 設定（換一頁）→ 改 → 儲存 → 回來；
// 搬到別天只能拖，要從第 7 天一路拖到第 3 天。
//
// 按「儲存」才寫，點外面、按「取消」都不寫；只送改過的欄位（整組送會把旅伴剛改的蓋回打開時的舊值）。
// 時間跟同一天的站打架，或搬到別天：照使用者填的時間排進去（js/dayorder.js），儲存前先寫出來會排在哪。
// 畫面不在這裡重畫：寫進去之後，行程分頁（watchHere）與調整行程（store.subscribe）自己會畫。
import * as store from './store.js';
import { h, toast } from './ui.js';
import { uiIcon, UI_ICON_NAMES } from './uiicons.js';
import { navigate } from './router.js';
import { spotTimes, stayOptions } from './spottime.js';
import { placeStop } from './dayorder.js';
import { offerTimeFix } from './timefix.js';
import { tripSpanDays, dayDate } from './daystrip.js';
import { spotMark } from './placeicon.js';
import { placeLookupSync } from './quests/generate.js';

const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const timeOf = (s) => spotTimes(s).startMin;

let shut = null;                       // 開著的那一張怎麼收

// acts：最上面那一排各頁自己的動作 [{ icon, label, href | onclick, on }]；「更多設定」每一頁都有，固定排最後。
export function openStop(tripId, spotId, acts = []) {
  if (shut) shut();
  const t = store.get(tripId), s = store.get(spotId);
  if (!t || !s) return;
  const from = document.activeElement;
  const day0 = s.day || 1, was = spotTimes(s);
  const start0 = was.startMin ?? null, stay0 = was.stayMin ?? null;
  const lastDay = Math.max(1, tripSpanDays(t), ...store.spotsOf(tripId).map((x) => x.day || 1));

  const daySel = h('select', { class: 'field stop-day', onchange: () => say() },
    ...Array.from({ length: lastDay }, (_, i) => i + 1).map((d) =>
      h('option', { value: d, selected: d === day0 }, `第 ${d} 天${dayDate(t, d) ? '・' + dayDate(t, d) : ''}`)));
  const staySel = h('select', { class: 'field stop-stay' },
    ...stayOptions(stay0).map((o) => h('option', { value: o.v, selected: o.v === String(stay0 || '') }, o.label)));
  const timeIn = h('input', { class: 'field fs-time stop-time', type: 'time', 'aria-label': '幾點到', value: start0 == null ? '' : hhmm(start0), onchange: () => say() });
  const pickedMin = () => { const m = /^(\d{1,2}):(\d{2})/.exec(timeIn.value || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };

  const note = h('p', { class: 'form-hint stop-note', role: 'status', hidden: true });
  const plan = () => placeStop(store.spotsOf(tripId), spotId, Number(daySel.value), pickedMin(), timeOf);
  function say() {
    const d = Number(daySel.value), { near, side } = d !== day0 || pickedMin() !== start0 ? plan() : {};
    note.textContent = near ? `會排在${d !== day0 ? `第 ${d} 天的` : ''}「${near.name || '（沒有名字）'}」${side === 'before' ? '前面' : '後面'}` : '';
    note.hidden = !near;
  }

  async function save() {
    if (!store.get(spotId)) { close(); toast('這一站剛剛被刪掉了'); return; }
    const d = Number(daySel.value), startMin = pickedMin(), stayMin = staySel.value ? Number(staySel.value) : null;
    const retimed = startMin !== start0 || stayMin !== stay0;
    if (!retimed && d === day0) { close(); return; }
    // 只改停留：不碰順序（本來就排得跟時間不一樣的，是他自己排的）
    const { patches, near, side } = d !== day0 || startMin !== start0 ? plan() : { patches: [] };
    if (retimed) {
      const time = { startMin, stayMin, startTime: '', endTime: '' };      // 舊的字串欄位清掉，只留一套
      const mine = patches.find(([id]) => id === spotId);
      if (mine) Object.assign(mine[1], time); else patches.push([spotId, time]);
    }
    saveBtn.disabled = true;
    try { await store.writeAll([], patches); } catch (e) { console.error(e); saveBtn.disabled = false; toast('沒有存成功，再試一次'); return; }
    close();
    toast(d !== day0 ? `已搬到第 ${d} 天` : near ? `已儲存，排到「${near.name || '（沒有名字）'}」${side === 'before' ? '前面' : '後面'}` : '已儲存');
    if (retimed) await offerTimeFix(tripId, spotId);
  }

  const act = (a) => h(a.href ? 'a' : 'button', {
    class: 'th-q' + (a.on ? ' is-on' : ''), ...(a.href ? { href: a.href, target: '_blank', rel: 'noopener' } : { type: 'button' }),
    ...(a.on == null ? {} : { 'aria-pressed': String(!!a.on) }),
    onclick: () => { if (a.href) { setTimeout(close, 0); return; } close(); a.onclick(); },     // 連結：先讓瀏覽器開出去再收
  }, UI_ICON_NAMES.includes(a.icon) ? uiIcon(a.icon, 24) : h('span', { class: 'stop-emo', 'aria-hidden': 'true' }, a.icon), h('span', { class: 'th-q-t' }, a.label));

  const saveBtn = h('button', { class: 'btn btn-primary stop-save', type: 'button', onclick: save }, '儲存');
  const bg = h('div', { class: 'fs-sheet-bg stop-bg', onclick: () => close() });
  const el = h('div', { class: 'fs-panel fs-sheet stop-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': s.name || '這一站', tabindex: '-1' },
    h('div', { class: 'fs-sheet-head' }, h('b', { class: 'fs-sheet-t' }, spotMark(s, placeLookupSync()), ' ', s.name || '（沒有名字）'),
      h('button', { class: 'btn btn-ghost btn-sm fs-sheet-x', type: 'button', onclick: () => close() }, '取消')),
    h('div', { class: 'th-quick stop-acts' }, ...[...acts, { icon: 'gear', label: '更多設定', onclick: () => navigate(`/trip/${tripId}/spot/${spotId}`) }].map(act)),
    h('div', { class: 'fs-grid2' },
      lastDay > 1 ? h('label', {}, h('span', { class: 'form-label' }, '哪一天'), daySel) : null,
      h('label', {}, h('span', { class: 'form-label' }, '停留多久'), staySel)),
    h('div', { class: 'fs-timerow', role: 'group', 'aria-label': '幾點到（可不填）' },
      h('span', { class: 'form-label' }, '幾點到（可不填）'),
      h('span', { class: 'fs-hm' }, timeIn, h('button', { class: 'btn btn-ghost btn-sm fs-tclear', type: 'button', onclick: () => { timeIn.value = ''; say(); } }, '清除'))),
    note,
    h('div', { class: 'stop-end' },
      h('button', { class: 'btn btn-ghost stop-del', type: 'button', onclick: async () => {
        const { askRemoveSpot } = await import('./views/spot.js');
        if (await askRemoveSpot(spotId)) close();
      } }, '刪除'),
      saveBtn));

  const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal-overlay')) close(); };
  function close() {
    if (shut !== close) return;
    shut = null;
    bg.remove(); el.remove();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    if (from && from.isConnected && from.focus) from.focus({ preventScroll: true });
  }
  shut = close;
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close);        // 換頁就收（返回鍵、更多設定）
  document.body.append(bg, el);
  el.focus({ preventScroll: true });
}
