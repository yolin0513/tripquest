// 建立新旅程（v1.103「一個畫面」，簡化排行程 2026-12-10）
//
// 這一頁只收基本資料：名稱、日期、旅伴、國家（選填）。按「建立，開始找景點」就建好行程與群組，
// 直接進「找景點」（js/views/findspot.js）——加景點只剩那一個畫面（Yolin 2026-12-10：「設定行程景點的介面只有一種」）。
//
// 改動時不要弄回去：
// 1. **不問城市／地區**（Yolin 2026-12-10 07:42：行程會跨縣市甚至跨國家）。以前把第一個景點的城市存成 trip.region，
//    免費地圖搜尋每次都在字尾加上它——北海道行程搜「星野」變成「星野 札幌」、只查到學校。新行程 region 一律空字串；
//    搜尋的位置偏向改用行程已有景點的位置（findspot.js）。
// 2. **國家選填**：只用在幣別預設、時區、緊急電話；跨國或還沒決定就不選（各處都有退路，見 SPEC_簡化排行程 §13-9）。
// 3. **階層選景點、貼行程文字、兩顆送出鈕都拿掉了**：景點庫的清單搬到找景點頁還沒打字時（有拍照任務）。
// 4. 「匯入行程表」留成一行小連結（§13-3）：匯入了就照匯入的建景點、進行程頁；沒匯入就進找景點。
import * as store from '../store.js';
import { h, toast, mountPose } from '../ui.js';
import { navigate } from '../router.js';
import { uuid } from '../ids.js';
import { generateForTrip, placeHierarchy } from '../quests/generate.js';
import { enrichTrip } from '../enrich.js';
import { dateRangeField } from '../daterange.js';
import { myDeviceId } from '../identity.js';

export default async function create({ drawPage, setTop }) {
  setTop({ title: '建立新旅程' });

  const state = {
    members: ['我'],
    dates: { start: '', end: '' },
    imported: [],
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

  // ---- 國家（選填）：清單取自景點庫有收的國家；不選＝跨國或還沒決定 ----
  const idx = await placeHierarchy().catch(() => null);
  const countrySel = h('select', { class: 'field', 'aria-label': '去哪個國家（選填）' },
    h('option', { value: '', selected: true }, '不選（跨國或還沒決定）'),
    ...((idx && idx.countries) || []).map((c) => h('option', { value: c.id }, `${c.emoji || ''} ${c.name}`.trim())));

  // ---- 加值金鑰（2026-12-10 12:16 Yolin 定案：金鑰區移出建行程頁）----
  // 建行程頁不放金鑰欄位。這支手機記住的金鑰（tripSecrets 的 __device__：不同步、不進備份、不進邀請連結）建立時自動帶入：
  //   有 Claude 金鑰 → 這趟自動開 AI 加值；有 Google 金鑰 → 建好自動開「全行程共用」（不顯示勾選框），建好馬上能用 Google 找景點、找住宿。
  // 這取代了 SPEC_簡化排行程 §13-1「新行程不自動上傳、要另按按鈕」——Yolin 本人 12:16 的決定（記在 STATUS）。
  // 沒記過金鑰的手機：只留一行提示，到「旅程設定」的加值卡貼；貼過一次就記成這支手機的預設（ai-config.js saveKey）。
  const ak = await import('../aikeys.js');
  const { syncEnabled: syncOn } = await import('../sync.js');
  const dev0 = (await ak.getDeviceKey()) || {};
  const keyHint = h('p', { class: 'form-hint cr-keyhint' },
    (dev0.key || dev0.mapsKey)
      ? `會自動帶入這支手機記住的${[dev0.key && 'Claude', dev0.mapsKey && 'Google'].filter(Boolean).join('、')}金鑰`
        + (dev0.mapsKey && syncOn() ? '，建好就能用 Google 找景點、找住宿。' : '。')
      : 'AI、Google 可之後在「旅程設定」開啟。');

  // ---- 匯入行程表（照片 / PDF / 文字）：一行小連結 ----
  const importBar = h('div', { class: 'imp-bar', hidden: true });
  const drawImported = () => {
    importBar.hidden = !state.imported.length;
    submitLabel.textContent = '建立旅程';
    if (!state.imported.length) return;
    const days = new Set(state.imported.map((i) => i.day)).size;
    importBar.replaceChildren(
      h('span', {}, `📋 已匯入 ${state.imported.length} 個景點（${days} 天）`),
      h('button', { class: 'btn btn-sm', type: 'button', onclick: () => { state.imported = []; drawImported(); } }, '清除'),
    );
  };
  const importLink = h('button', { class: 'btn btn-ghost btn-block cr-import', type: 'button', onclick: async () => {
    const { default: openImport } = await import('./import.js');
    const res = await openImport({ cityHint: '' });
    if (!res) return;
    state.imported = res.items;
    // 行程表上寫了名字就幫他填 —— 但不覆蓋他自己已經打好的
    let filled = '';
    if (res.title && !titleField.value.trim()) {
      titleField.value = res.title;
      filled = `，旅程名稱填「${res.title}」`;
    }
    drawImported();
    toast(`讀到 ${res.items.length} 個景點` + filled);
  } }, '匯入現有行程表 ›');

  // 字放在自己的 span：新姿勢的阿灰掛在這顆按鈕裡（點牠＝點按鈕），換字時只換 span，不能用 textContent 把整顆按鈕清掉
  const submitLabel = h('span', {}, '建立旅程');
  const submitBtn = h('button', { class: 'btn btn-primary btn-block btn-big', onclick: submit }, submitLabel);
  // 新姿勢（Yolin 2026-11-18 晚上；規劃 C1～C3）：阿灰拿望遠鏡從這顆按鈕上緣探頭。這一頁只在導覽進來時畫一次（沒有自己重畫），
  // 所以畫好就跳上來；按下去「建立中…」時拿望遠鏡左右看（等待時一直重複，跟載入中同一個意思）；
  // 名稱沒填被擋下 → 搖頭一次；建立失敗 → 停下、回到靜止圖。成功就換頁，不另外做反應。圖載不到：按鈕照舊。
  const pk = await import('../peeks.js').catch(() => null);
  const scout = pk ? pk.pose('scout', 'l') : null;
  if (scout) { mountPose(submitBtn, scout); pk.cheer(scout); }

  async function submit() {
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

    // 這支手機記住的金鑰（匯入行程表時也可能剛記下 Claude 金鑰）→ 自動開 AI 加值、自動開 Google 全行程共用
    const dev = (await ak.getDeviceKey().catch(() => null)) || {};
    const aiOn = !!dev.key, mapsOn = !!dev.mapsKey;
    submitBtn.disabled = true;
    const idleLabel = submitLabel.textContent;
    submitLabel.textContent = '建立中…';
    if (scout) pk.busy(scout, true);
    try {
      const groupId = uuid();
      const tripId = uuid();
      const country = countrySel.value || '';
      const imported = state.imported.map((im) => ({ name: im.name, day: im.day, startMin: im.startMin, stayMin: im.stayMin }));

      await store.put({ id: groupId, type: 'group', name: title + ' 旅伴', joinCode: '' });
      for (const name of state.members) await store.put({ id: uuid(), type: 'member', groupId, displayName: name });
      await store.put({
        id: tripId, type: 'trip', groupId, title,
        startDate: state.dates.start || '', endDate: state.dates.end || '',
        region: '', country, allowGeo: false, allowWiki: true,
        createdByDevice: myDeviceId(),
        aiEnabled: aiOn,
      });

      // 這台手機已經有預設金鑰的話，複製一份給這趟（各自算自己的花費上限）。
      // 不複製的話使用者要在「旅程設定」再貼一次同一支金鑰。
      if (aiOn) {
        try { await ak.adoptDeviceKey(tripId); } catch { /* 沒有就算了 */ }
      }
      // Google 金鑰不看 AI：這支手機貼過就複製一份給這趟（複製本身只在本機；上傳在下面「自動開全行程共用」）
      try { await ak.adoptDeviceMapsKey(tripId); } catch { /* 沒有就算了 */ }

      let made = { spots: [], quests: [] };
      if (imported.length) {
        made = await generateForTrip({ tripId, items: imported, region: '' });
        for (const s of made.spots) await store.put(s);
        for (const q of made.quests) await store.put(q);
      }

      // 建立者也要有身分：不然旅伴會看到「他還沒加入」、他的位置也傳不出去（v1.63）
      try { await (await import('../claim.js')).claimAsCreator(tripId); } catch { /* 之後行程頁還會問 */ }

      const { syncEnabled } = await import('../sync.js');
      if (syncEnabled()) { const { ensureGroupSync } = await import('../share.js'); await ensureGroupSync(groupId); }

      // 這支手機有 Google 金鑰 → 自動開「全行程共用」：先把這趟推上同步伺服器（PUT /maps/key 要 D1 裡已經有這趟，不然 404），再開共用。
      // 沒開成照實講，找景點那顆「用這支手機的 Google 金鑰為這趟開啟」還在、可以再按，不擋建行程。
      if (mapsOn && !syncEnabled()) toast('這支手機沒開雲端同步，Google 地圖沒辦法全行程共用（到「設定」開同步後，可在找景點開啟）');
      if (mapsOn && syncEnabled()) {
        submitLabel.textContent = '開啟 Google 共用中…';
        try {
          const { drain } = await import('../outbox.js');
          await drain({ force: true }).catch(() => {});
          const mp = await (await import('../mapsproxy.js')).live();
          const r = await mp.enable(tripId);
          if (r.ok && r.capDay) await ak.setTripSecretFields(tripId, { mapsCapDay: r.capDay });
          toast(r.ok ? '已開啟：這趟全行程共用 Google 地圖' : `Google 共用沒開成：${r.message}（之後可在找景點或旅程設定再開）`);
        } catch (e) { console.error(e); toast('Google 共用沒開成，之後可在找景點或旅程設定再開'); }
      }

      if (imported.length) {
        toast(`建立了 ${made.spots.length} 個景點、${made.quests.length} 個任務`);
        navigate(`/trip/${tripId}`, { replace: true });
        enrichTrip(tripId).catch(() => {});
      } else {
        // 2026-12-10 Yolin 實機（第 4 點選甲）：建好之後先問要不要先設定航班與住宿——住宿設一次就出現在住的每一晚，
        // 不用把飯店當景點每天加、每天設停留時間。在同一頁畫，不另開路由（重新整理回到建行程頁，不會重建）。
        drawPage(h('div', { class: 'page form cr-next' },
          h('h2', { class: 'cr-next-title' }, '旅程建好了'),
          h('p', { class: 'form-hint' }, '住宿設定一次，住的每一晚都會出現在當天行程的最後；航班出現在起飛、抵達那天。之後也能在「行程」分頁的旅途資訊改。'),
          h('button', { class: 'btn btn-primary btn-block btn-big cr-next-setup', type: 'button',
            onclick: () => navigate(`/trip/${tripId}/flights?setup=1`, { replace: true }) }, '✈️🏨 先設定航班與住宿'),
          h('button', { class: 'btn btn-soft btn-block cr-next-find', type: 'button', style: 'margin-top:10px',
            onclick: () => navigate(`/trip/${tripId}/findspot?day=1`, { replace: true }) }, '📍 直接找景點')));
      }
    } catch (err) {
      console.error(err);
      toast('建立失敗：' + err.message);
      submitBtn.disabled = false;
      submitLabel.textContent = idleLabel;
      if (scout) pk.busy(scout, false);
    }
  }

  drawPage(h('div', { class: 'page form' },
    field('旅程名稱', titleField),
    field('哪幾天去？', dateField),
    fieldGroup('有誰要一起', h('div', {}, memberList, memberField)),
    h('label', { class: 'form-field' },
      h('span', { class: 'form-label' }, '去哪個國家？（選填）'),
      countrySel,
      h('span', { class: 'form-hint' }, '用來定記帳幣別、時區和緊急電話；跨國可不選。')),
    keyHint,
    submitBtn,
    importLink,
    importBar,
  ));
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
