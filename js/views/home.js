import * as store from '../store.js';
import { h, ring, fmtDate, avatar, toast, mountPose } from '../ui.js';
import { iconText } from '../uiicons.js';
import { navigate, refreshPage } from '../router.js';
import { hashHue } from '../ids.js';
import { isStandalone, shouldOfferInstall } from '../install.js';
import { takeInvite } from '../invitebridge.js';
import { countdownText, tripPhase } from '../tripday.js';
import { mascot, MASCOT_SPOT, moveMascot } from '../glyphs.js';

// 用邀請連結加入：直接開貼上視窗（v1.135.0；以前先讀剪貼簿，iPhone 會在按鈕旁跳出系統「貼上」，看起來像按鈕變了）
async function joinFromLink() {
  const { joinByCode } = await import('./settings.js');
  await joinByCode();
}

export default async function home({ fresh = false, drawPage, setTop }) {
  setTop({ title: 'TripQuest', back: false });
  // 進行中的排最前面，卡片寫今天第幾天、下一站去哪（2026-12-24；跟主頁同一份答案 js/here.js）。沒有進行中的旅程就不載那兩支
  const isOn = (t) => tripPhase(t.startDate, t.endDate).phase === 'during';
  const trips = store.trips().sort((a, b) => isOn(b) - isOn(a));
  const here = trips.some(isOn)
    ? await Promise.all([import('../here.js'), import('../theme.js').then((m) => m.loadThemes()).catch(() => null)]).then(([m]) => m).catch(() => null) : null;
  const nowLine = (t) => {
    if (!here || !isOn(t)) return null;
    const next = here.nextStop(t.id, t);
    // 兩段各自不拆開：一列放不下時「下一站…」整段折到第二行
    return h('div', { class: 'trip-card-now' }, h('span', {}, `今天第 ${here.dayForToday(t)} 天`),
      next && next.spot ? h('span', {}, `下一站 ${next.spot.name}`) : next && next.stay ? h('span', {}, `今晚住 ${next.stay.name}`) : null);
  };
  const std = isStandalone();

  // 剛裝好、從主畫面第一次打開，而且一個旅程都沒有 —— 十之八九是「在 Safari 點了
  // 旅伴的連結、裝了 App，結果打開是空的」那個情境（iPhone 的儲存空間是分開的）。
  // 這時候最該給的不是「建立新旅程」，是「把剛剛那個邀請貼進來」。
  const justInstalledEmpty = std && trips.length === 0;
  // v1.136.0：iOS 17.2 起，加到主畫面時 Safari 的 cookie 會一起帶過來——有帶到邀請就直接進加入頁，不用再貼一次
  if (justInstalledEmpty) {
    const inv = takeInvite();
    if (inv) { navigate('/join?' + inv, { replace: true }); return; }
  }
  // 新姿勢（Yolin 2026-11-18 晚上）：還沒有旅程時，棉棉不再站在「還沒有旅程」上面，改從這一頁的主要按鈕上緣探頭揮手
  // （平常是「＋ 建立新旅程」；剛裝好那種情境是「貼上邀請連結」）。圖載不到：照舊站在字上面。
  // v1.100.0 第 9 格（Yolin 2026-11-19 13:3x「全照建議」）：已經有旅程時，鬍鬍從行李箱探頭、立在「＋ 建立新旅程」上緣（置中），
  // 導覽進來（fresh）跳一次——所以有沒有旅程都要載 peeks.js。圖載不到：有旅程時照舊沒有吉祥物。
  const pk = await import('../peeks.js').catch(() => null);

  const page = h('div', { class: 'page' },
    h('div', { class: 'hero' },
      h('h2', {}, '把旅行變成拍照任務'),
    ),

    justInstalledEmpty
      ? h('div', { class: 'join-hint' },
          h('div', { class: 'join-hint-t' }, ...iconText('link', '旅伴給你邀請連結了嗎？')),
          h('p', { class: 'join-hint-p' }, '瀏覽器加入的旅程要在這裡再貼一次連結。'),
          h('button', { class: 'btn btn-primary btn-block btn-big', onclick: joinFromLink }, '貼上邀請連結'),
        )
      : null,

    trips.length
      ? h('div', { class: 'stack' }, ...trips.map((t) => tripCard(t, nowLine(t))))
      : h('div', { class: 'empty' },
          // 2026-11-13 起放空白頁那一隻吉祥物（原本是 🧳；見 js/glyphs.js 的 MASCOT_SPOT）；新姿勢起只在圖載不到時站這裡
          pk ? null : h('div', { class: 'empty-mascot' }, mascot(MASCOT_SPOT.empty, 120)),
          h('p', {}, '還沒有旅程'),
        ),

    h('button', {
      class: (justInstalledEmpty ? 'btn btn-soft btn-block' : 'btn btn-primary btn-block btn-big') + ' home-new',
      onclick: () => navigate('/new'),
    }, '＋ 建立新旅程'),

    justInstalledEmpty
      ? null
      : h('button', { class: 'btn btn-ghost btn-block', onclick: joinFromLink }, ...iconText('link', '用邀請連結加入旅伴的旅程')),

    // 還沒裝成 App 的話，在首頁給一個不吵的入口（可以永久關掉）
    (!std && shouldOfferInstall())
      ? h('button', {
          class: 'btn btn-ghost btn-block',
          onclick: async () => {
            const { openInstallGuide } = await import('./installguide.js');
            await openInstallGuide({ after: '裝好之後，主畫面就會有 TripQuest 的圖示。' });
            refreshPage();
          },
        }, ...iconText('phoneAdd', '把 TripQuest 放到主畫面'))
      : null,
  );
  if (pk) {
    const host = justInstalledEmpty ? page.querySelector('.join-hint .btn') : page.querySelector('.home-new');
    if (host) {
      const el = trips.length ? pk.pose('suitcase', 'c') : pk.pose('hi', 'r');
      mountPose(host, el);
      if (fresh) pk.cheer(el);
    }
  }
  drawPage(page);
  // 還沒有旅程：白兔揮手兩下（v1.85.0）。只有真的導覽到這一頁才動——這一頁自己重畫（refreshPage）時停在靜止圖，不會每重畫一次就再揮一次
  // 新姿勢起是上面那一張探頭揮手（同一條規矩：fresh 才動）；這一行只剩圖載不到、站在字上面那一隻
  if (fresh && !pk) moveMascot(page.querySelector('.empty-mascot svg.gl-mascot'));
}

function tripCard(trip, now = null) {
  const p = store.tripProgress(trip.id);
  const members = store.membersOf(trip.groupId);
  const spots = store.spotsOf(trip.id);
  return h('button', {
    // v1.84.0：點旅程卡先到主頁（打開這一趟的第一眼＝現在該做什麼）；任務在第二格
    class: 'card trip-card', onclick: () => navigate(`/trip/${trip.id}/home`),
  },
    h('div', { class: 'trip-card-main' },
      h('div', { class: 'trip-card-title' }, trip.title || '未命名旅程'),
      h('div', { class: 'muted sm' },
        [trip.region, spots.length ? `${spots.length} 個景點` : null,
         trip.startDate ? `${fmtDate(trip.startDate)}${trip.endDate ? '–' + fmtDate(trip.endDate) : ''}` : null]
          .filter(Boolean).join('　')),
      countdownText(trip.startDate, trip.endDate)
        ? h('div', { class: 'trip-card-cd' }, countdownText(trip.startDate, trip.endDate)) : null,
      now,
      members.length ? h('div', { class: 'avatars' }, ...members.slice(0, 6).map((m) => avatar(m.displayName, hashHue(m.id)))) : null,
    ),
    ring(p.ratio, { size: 60, label: `${p.done}/${p.total}` }),
  );
}
