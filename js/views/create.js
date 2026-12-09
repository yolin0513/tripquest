import * as store from '../store.js';
import { h, toast, mountPose } from '../ui.js';
import { navigate } from '../router.js';
import { uuid } from '../ids.js';
import { generateForTrip, placeHierarchy } from '../quests/generate.js';
import { createPlacePicker, pickedItems, applyPickedCoords } from '../placepicker.js';
import { enrichTrip } from '../enrich.js';
import { dateRangeField } from '../daterange.js';
import { myDeviceId } from '../identity.js';

export default async function create({ drawPage, setTop }) {
  setTop({ title: '建立新旅程' });

  const state = {
    members: ['我'],
    picked: null,               // placepicker 的 Map（景點庫 id 或 osm:座標 → 摘要）
    dates: { start: '', end: '' },
  };

  // ---- 基本欄位 ----
  const titleField = h('input', { class: 'field', type: 'text', placeholder: '例：京都家族旅行', maxlength: 40 });
  const dateField = dateRangeField(state.dates);

  const memberList = h('div', { class: 'chip-input' });
  const memberField = h('input', { class: 'field', type: 'text', placeholder: '打名字後按 Enter', maxlength: 16 });
  let lastMemberDel = 0;
  const removeMember = (name) => {
    // 依名字（不是索引）刪，且擋掉重繪後 350ms 內的第二次觸發 —— 避免手機上一個
    // tap 產生的殘留點擊落到「移位後」的鄰居身上，把旁邊的也一起刪掉。
    if (Date.now() - lastMemberDel < 350) return;
    lastMemberDel = Date.now();
    const idx = state.members.indexOf(name);
    if (idx > -1) { state.members.splice(idx, 1); drawMembers(); }
  };
  const drawMembers = () => memberList.replaceChildren(...state.members.map((name) =>
    h('span', { class: 'chip' }, name,
      h('button', { class: 'chip-x', type: 'button', 'aria-label': '移除 ' + name, onclick: () => removeMember(name) }, '×'))));
  memberField.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addMember(memberField.value); memberField.value = ''; }
  });
  const addMember = (v) => { v = v.trim(); if (v && !state.members.includes(v)) { state.members.push(v); drawMembers(); } };
  drawMembers();

  // ---- 階層選景點（js/placepicker.js；調整行程頁的「從景點清單挑」用同一份）----
  const pp = await createPlacePicker();
  const idx = await placeHierarchy();
  state.picked = pp.picked;

  // ---- 進階：貼行程文字 ----
  const itinField = h('textarea', {
    class: 'field mono', rows: 5,
    placeholder: '一行一個景點，或用「、」分隔：\n第1天 清水寺、金閣寺\n第2天 大阪城、道頓堀\n（不在景點庫的也可以加，只是不會自動出題）',
  });
  const aiChk = h('input', { type: 'checkbox' });

  // ---- 進階：匯入行程表（照片 / PDF / 文字）----
  state.imported = [];
  const importBar = h('div', { class: 'imp-bar', hidden: true });
  const drawImported = () => {
    importBar.hidden = !state.imported.length;
    if (!state.imported.length) return;
    const days = new Set(state.imported.map((i) => i.day)).size;
    importBar.replaceChildren(
      h('span', {}, `📋 已匯入 ${state.imported.length} 個景點（${days} 天）`),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { state.imported = []; drawImported(); } }, '清除'),
    );
  };
  const importBtn = h('button', { class: 'btn btn-block', type: 'button', onclick: async () => {
    const { default: openImport } = await import('./import.js');
    const picks = [...state.picked.values()];
    const res = await openImport({ cityHint: picks.length ? (picks[0].cityName || '') : '' });
    if (!res) return;
    state.imported = res.items;
    if (res.usedAi) aiChk.checked = true;      // 已經有金鑰了，順手把 AI 加值打開
    // 行程表上寫了名字就幫他填 —— 但不覆蓋他自己已經打好的
    let filled = '';
    if (res.title && !titleField.value.trim()) {
      titleField.value = res.title;
      filled = `，旅程名稱填「${res.title}」`;
    }
    drawImported();
    toast(`讀到 ${res.items.length} 個景點` + filled);
  } }, '📋 匯入行程表（照片／PDF／文字）');

  const advDetails = h('details', {},
    h('summary', { style: 'cursor:pointer;font-weight:700;padding:10px 0' }, '進階（可略過）'),
    h('div', { style: 'margin-top:8px' },
      h('div', { class: 'form-field' },
        h('span', { class: 'form-label' }, '有現成的行程表？'),
        importBtn,
        h('div', { class: 'form-hint' }, '旅行社給的 PDF、家人傳的照片、或是 LINE 上複製的文字都可以。讀完會先給你確認再建立。'),
        importBar),
      field('直接貼上完整行程文字', itinField),
      h('label', { class: 'switch-row' },
        h('div', {}, h('div', { style: 'font-weight:700' }, '建立後開啟 AI 加值'),
          h('div', { class: 'form-hint' }, '預設關閉。開了之後到「旅程設定」貼你自己的 API 金鑰即可（只存這台手機）。不開一切照舊。')),
        aiChk),
    ));

  // 字放在自己的 span：新姿勢的阿灰掛在這顆按鈕裡（點牠＝點按鈕），換字時只換 span，不能用 textContent 把整顆按鈕清掉
  const submitLabel = h('span', {}, '產生拍照任務');
  const submitBtn = h('button', { class: 'btn btn-primary btn-block btn-big', onclick: submit }, submitLabel);
  // 新姿勢（Yolin 2026-11-18 晚上；規劃 C1～C3）：阿灰拿望遠鏡從這顆按鈕上緣探頭。這一頁只在導覽進來時畫一次（沒有自己重畫），
  // 所以畫好就跳上來；按下去「產生中…」時拿望遠鏡左右看（等待時一直重複，跟載入中同一個意思）；
  // 名稱沒填被擋下 → 搖頭一次；產生失敗 → 停下、回到靜止圖。成功就換頁，不另外做反應。圖載不到：按鈕照舊。
  const pk = await import('../peeks.js').catch(() => null);
  const scout = pk ? pk.pose('scout', 'l') : null;
  if (scout) { mountPose(submitBtn, scout); pk.cheer(scout); }
  // 建立行程的另一條路（規劃第 2 批）：不先選景點，建好就進「搜尋景點」邊查邊排
  const plannerBtn = h('button', {
    class: 'btn btn-soft btn-block', style: 'margin-top:8px',
    onclick: () => submit({ planner: true }),
  }, '🔍 幫我規劃行程（用搜尋一個一個加）');

  async function submit(opts = {}) {
    // planner 只屬於這一次按鈕：不能存在 state —— 存了的話，名稱沒填被擋下之後，
    // 使用者改按「產生拍照任務」也會被帶去規劃流程（實機回報的怪流程之一）
    const planner = !!opts.planner;
    const title = titleField.value.trim();
    if (!title) {
      toast('先幫這趟旅程取個名字');
      if (scout) pk.nudge(scout, 'pk-shake');
      titleField.scrollIntoView({ block: 'center', behavior: document.documentElement.classList.contains('reduce-motion') ? 'auto' : 'smooth' });
      titleField.focus();
      titleField.classList.add('field-attn');
      setTimeout(() => titleField.classList.remove('field-attn'), 1800);
      return;
    }
    if (memberField.value.trim()) addMember(memberField.value);
    if (!state.members.length) state.members.push('我');

    const itineraryText = itinField.value.trim();
    if (!state.picked.size && !itineraryText && !state.imported.length && !planner) {
      toast('選幾個景點，或按「幫我規劃行程」用搜尋來排');
      if (scout) pk.nudge(scout, 'pk-shake');   // 一樣是按了被擋下，跟沒填名稱同一個反應
      return;
    }

    submitBtn.disabled = true;
    submitLabel.textContent = '產生中…';
    if (scout) pk.busy(scout, true);
    try {
      const groupId = uuid();
      const tripId = uuid();
      const picks = [...state.picked.keys()];
      const firstNamed = [...state.picked.values()].find((v) => v.cityName);
      const region = firstNamed ? firstNamed.cityName : '';
      const firstCurated = [...state.picked.values()].find((v) => v.cityId);
      const country = pp.nav().country || countryOfCity(idx, firstCurated && firstCurated.cityId) || '';

      // 依旅程天數把選到的景點平均分配（免費地圖挑的也一樣分；座標在下面 applyPickedCoords 寫進去）
      const days = tripDays(state.dates.start, state.dates.end);
      const items = pickedItems(state.picked, (i) => (days > 1 ? Math.min(days, Math.floor(i / Math.ceil(picks.length / days)) + 1) : 1));
      // 匯入的自己帶了第幾天與時間，不要被上面那套平均分配蓋掉
      for (const im of state.imported) items.push({ name: im.name, day: im.day, startMin: im.startMin, stayMin: im.stayMin, region });

      await store.put({ id: groupId, type: 'group', name: title + ' 旅伴', joinCode: '' });
      for (const name of state.members) await store.put({ id: uuid(), type: 'member', groupId, displayName: name });
      await store.put({
        id: tripId, type: 'trip', groupId, title,
        startDate: state.dates.start || '', endDate: state.dates.end || '',
        region: region, country, allowGeo: false, allowWiki: true,
        createdByDevice: myDeviceId(),
        aiEnabled: !!aiChk.checked,
      });

      // 這台手機已經有預設金鑰的話，複製一份給這趟（各自算自己的花費上限）。
      // 不複製的話使用者要在「旅程設定」再貼一次同一支金鑰。
      if (aiChk.checked) {
        try { const { adoptDeviceKey } = await import('../aikeys.js'); await adoptDeviceKey(tripId); } catch { /* 沒有就算了 */ }
      }

      const { spots, quests } = await generateForTrip({ tripId, items, itineraryText, region });
      if (!spots.length && !planner) {
        toast('沒抓到景點，再試一次'); submitBtn.disabled = false; submitLabel.textContent = '產生拍照任務';
        if (scout) pk.busy(scout, false);
        return;
      }
      applyPickedCoords(spots, state.picked);
      for (const s of spots) await store.put(s);
      for (const q of quests) await store.put(q);

      // 建立者也要有身分：不然旅伴會看到「他還沒加入」、他的位置也傳不出去（v1.63）
      try { await (await import('../claim.js')).claimAsCreator(tripId); } catch { /* 之後行程頁還會問 */ }

      const { syncEnabled } = await import('../sync.js');
      if (syncEnabled()) { const { ensureGroupSync } = await import('../share.js'); await ensureGroupSync(groupId); }

      if (planner) {
        toast('旅程建好了，開始搜尋景點');
        navigate(`/trip/${tripId}/findspot?day=1`, { replace: true });
      } else {
        toast(`建立了 ${spots.length} 個景點、${quests.length} 個任務`);
        navigate(`/trip/${tripId}`, { replace: true });
      }
      enrichTrip(tripId).catch(() => {});
    } catch (err) {
      console.error(err);
      toast('產生失敗：' + err.message);
      submitBtn.disabled = false;
      submitLabel.textContent = '產生拍照任務';
      if (scout) pk.busy(scout, false);
    }
  }

  drawPage(h('div', { class: 'page form' },
    field('旅程名稱', titleField),
    field('哪幾天去？', dateField),
    fieldGroup('有誰要一起', h('div', {}, memberList, memberField)),

    h('div', { class: 'section-label' }, '選景點'),
    pp.crumb,
    pp.picker,
    pp.searchBox,
    pp.pickedBar,

    h('div', { style: 'margin-top:14px' }, advDetails),
    submitBtn,
    plannerBtn,
  ));
}

function countryOfCity(idx, cityId) {
  if (!idx || !cityId) return '';
  for (const c of idx.countries || []) {
    for (const r of c.regions || []) {
      if ((r.cities || []).some((ci) => ci.id === cityId)) return c.id;
    }
  }
  return '';
}

function tripDays(start, end) {
  if (!start || !end) return 1;
  const d = Math.round((new Date(end) - new Date(start)) / 86400000) + 1;
  return d > 0 && d < 30 ? d : 1;
}

// 包「單一輸入框」用：點標題字會聚焦那個框，這是對的。
function field(label, control) {
  return h('label', { class: 'form-field' }, h('span', { class: 'form-label' }, label), control);
}

// 包「一組控制項」用：不能用 <label>，它會把點擊轉發給裡面第一個控制項（見 expenses.js 同名函式）。
// 「有誰要一起」裡第一個控制項是第一位旅伴的「×」——手指落在標題字上就會把他刪掉。
function fieldGroup(label, control) {
  return h('div', { class: 'form-field', role: 'group', 'aria-label': label }, h('span', { class: 'form-label' }, label), control);
}
function grid(children) { return h('div', { class: 'quick-pick' }, ...children); }
function bigBtn(label, onclick) { return h('button', { class: 'pick-big', onclick }, label); }
