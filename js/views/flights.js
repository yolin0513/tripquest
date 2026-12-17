// 航班頁（#/trip/:id/flights）。資料規矩見 js/flights.js 檔頭。
// 一段航程一張卡：班號（大字）＋以天計的倒數；起飛（日期 時間・地點）→ 抵達；備註；「修改」改或刪。
// 時間是機票上印的當地時間，卡片上寫明「當地時間」；倒數旁寫「依這支手機的日期」。

import * as store from '../store.js';
import { h, mount, toast, confirmDialog, hintMore } from '../ui.js';
import { uiIcon } from '../uiicons.js';
import { flightsOf, flightCountdown, checkFlight, saveFlight, removeFlight } from '../flights.js';
import { datePickField } from '../daterange.js';
import { wizardBar, wizardNav } from '../wizard.js';
import { mountPerch } from '../perch.js';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const md = (iso) => { const d = new Date(iso + 'T00:00:00'); return `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）`; };
// 2026-11-13 大數字（風格提案第 8 項）：時間與機場放大，日期維持一般字。字（textContent）跟原本一模一樣：「日期 時間・地點」。
// 沒填的照寫「日期未填」「時間未填」，不放大（不讓「未填」看起來像一個時間）。
const end = (date, time, place) => h('span', { class: 'fl-endtext' },
  h('span', { class: 'fl-date' }, date ? md(date) : '日期未填'), ' ',
  h('span', { class: time ? 'fl-time' : 'fl-time-none' }, time || '時間未填'),
  place ? '・' : null, place ? h('span', { class: 'fl-place' }, place) : null);

export default async function flightsView(tripId, { drawPage, setTop, query = {} }) {
  const t = store.get(tripId);
  setTop({ title: query && query.setup ? '設定新旅程' : '航班' });   // 精靈中三步同一個頁首（js/wizard.js）
  if (!t) { drawPage(h('div', { class: 'page' }, h('div', { class: 'empty' }, h('p', {}, '找不到這個旅程')))); return; }
  const page = h('div', { class: 'page fl-page' });
  const listBox = h('div', { class: 'fl-list' });
  const formBox = h('div', { class: 'fl-formbox' });
  const addBtn = h('button', { class: 'btn btn-primary btn-block fl-addbtn', type: 'button', onclick: () => openForm(null) }, '＋ 加一段航班');
  mountPerch(addBtn, 'ticket');   // 只掛一次、掛在按鈕上：draw() 每次同步都重畫清單，不會動到牠；打開表單時按鈕藏起來，牠跟著藏
  page.append(listBox, addBtn, formBox,
    hintMore('時間填機票上的當地時間。', '', { cls: 'sm muted fl-foot' }));
  // 建好行程的設定精靈（js/wizard.js）：① 航班 → ② 住宿 → ③ 景點，頁首進度條、底下「下一步」與「略過，之後再設定」
  if (query && query.setup) { page.prepend(wizardBar(1)); page.append(wizardNav(tripId, 1)); }
  drawPage(page);
  draw();
  const off = store.subscribe(() => { if (!page.isConnected) { off(); return; } if (!formBox.firstChild) draw(); });

  function draw() {
    const items = flightsOf(tripId);
    if (!items.length) { mount(listBox, h('p', { class: 'fl-empty' }, '還沒加航班。')); return; }
    mount(listBox, ...items.map((f) => {
      const cd = flightCountdown(f);
      return h('article', { class: 'fl-card', dataset: { id: f.id } },
        h('div', { class: 'fl-head' },
          h('span', { class: 'fl-ic', 'aria-hidden': 'true' }, uiIcon('plane', 24)),
          h('h3', { class: 'fl-no' }, f.flightNo || '（沒填班號）'),
          h('button', { class: 'btn btn-soft fl-edit', type: 'button', onclick: () => openForm(f) }, '修改')),
        cd ? h('p', { class: 'fl-cd', role: 'status' }, cd) : null,
        h('div', { class: 'fl-legs' },
          h('p', { class: 'fl-end' }, h('span', { class: 'fl-tag' }, '起飛'), end(f.depDate, f.depTime, f.depPlace)),
          h('p', { class: 'fl-end' }, h('span', { class: 'fl-tag' }, '抵達'), end(f.arrDate, f.arrTime, f.arrPlace))),
        f.note ? h('p', { class: 'fl-note' }, f.note) : null);
    }));
  }

  function openForm(existing) {
    // 新的一段：起飛日預設帶旅程第一天（2026-12-10 12:16 定案優先 1）。抵達日不預填：使用者在月曆選了起飛日才自動帶（onPick）——
    // 沒動過的抵達日不能憑空存成一個日期（2026-11-05 投票：抵達沒填就寫「日期未填」、不從起飛日推；recordstest 那條守著）
    const tt = store.get(tripId) || t;
    const v = existing ? { ...existing } : { flightNo: '', depDate: tt.startDate || '', depTime: '', depPlace: '', arrDate: '', arrTime: '', arrPlace: '', note: '' };
    const mark = tt.startDate ? { start: tt.startDate, end: tt.endDate || tt.startDate } : null;
    const defDep = existing ? null : (tt.startDate || '');
    // 日期用自訂月曆（定案 2）；時間保留 iOS 原生滾輪。選了起飛日、抵達日還沒填或早於起飛日 → 抵達日自動帶起飛日
    let arrField = null;
    const depField = datePickField(v, 'depDate', { mark, title: '起飛日期', onPick: (x) => { if (!x.arrDate || x.arrDate < x.depDate) { x.arrDate = x.depDate; arrField && arrField.repaint(); } } });
    arrField = datePickField(v, 'arrDate', { mark, title: '抵達日期' });
    const dateBox = (label, el) => h('div', { class: 'fl-field', role: 'group', 'aria-label': label }, h('span', { class: 'fl-label' }, label), el);
    const inp = (k, label, props = {}) => h('label', { class: 'fl-field' }, h('span', { class: 'fl-label' }, label),
      h('input', { class: 'field', value: v[k] || '', oninput: (e) => { v[k] = e.target.value; }, 'data-k': k, ...props }));
    const err = h('p', { class: 'fl-err', role: 'alert' });
    addBtn.hidden = true;
    let saving = false;
    mount(formBox, h('form', { class: 'fl-form', onsubmit: async (e) => {
      e.preventDefault();
      // 起飛日是幫他預填的（行程第一天）：除了它什麼都沒填就按儲存＝還是空的，照樣擋下（不存一筆只有日期的空航班）
      const untouched = !existing && v.depDate === defDep && !String(v.flightNo || '').trim()
        && !v.depTime && !v.depPlace && !v.arrTime && !v.arrPlace && !v.note && (!v.arrDate || v.arrDate === defDep);
      const msg = untouched ? '至少填班號或起飛日期' : checkFlight(v);
      err.textContent = msg;
      if (msg || saving) return;
      saving = true;                                   // 連點兩下不要存成兩筆
      await saveFlight(tripId, v, existing);
      toast(existing ? '已更新' : '已加上去');
      close();
    } },
    h('h3', { class: 'fl-form-t' }, existing ? '修改航班' : '加一段航班'),
    inp('flightNo', '班號', { placeholder: '例如 BR 198', maxlength: 20, autocapitalize: 'characters' }),
    h('p', { class: 'fl-sec' }, '起飛（當地時間）'),
    h('div', { class: 'fl-row' }, dateBox('日期', depField), inp('depTime', '時間', { type: 'time' })),
    inp('depPlace', '從哪裡（可不填）', { placeholder: '例如 桃園 T2', maxlength: 60 }),
    h('p', { class: 'fl-sec' }, '抵達（當地時間）'),
    h('div', { class: 'fl-row' }, dateBox('日期', arrField), inp('arrTime', '時間', { type: 'time' })),
    inp('arrPlace', '到哪裡（可不填）', { placeholder: '例如 成田 T1', maxlength: 60 }),
    inp('note', '備註（可不填）', { placeholder: '例如 訂位代號、行李幾公斤', maxlength: 200 }),
    err,
    h('div', { class: 'fl-actions' },
      h('button', { class: 'btn btn-primary', type: 'submit' }, '儲存'),
      h('button', { class: 'btn', type: 'button', onclick: () => close() }, '取消'),
      existing ? h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => {
        if (await confirmDialog(`把「${existing.flightNo || '這段航班'}」刪掉？`, { danger: true, okLabel: '刪除' })) { await removeFlight(existing.id); toast('已刪除'); close(); }
      } }, '刪除') : null)));
    formBox.querySelector('input').focus();
    formBox.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  function close() { mount(formBox); addBtn.hidden = false; draw(); }
}
