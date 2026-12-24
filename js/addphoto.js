// 「加入照片」—— 任務頁與景點頁共用同一套流程。
//
// 刻意做成兩顆按鈕（拍照 / 從相簿選）而不是一顆再跳選單：長輩少按一層，
// 而且每顆按鈕的字就直接說明它會做什麼，不必先猜。
//
// 上傳時不問「照片裡有誰」—— 一次選多張時那個問題會被統一套用到每一張而標錯
// （第一張全家福、第二張只有弟弟，弟弟那張也被標成全家）。改成事後用 phototag.js 標。

import * as store from './store.js';
import { h, toast, celebrate } from './ui.js';
import { navigate } from './router.js';
import { importPhoto, blobURL } from './photos.js';
import { ensureMember } from './claim.js';
import { newlyEarned } from './badges.js';
import { photoIcon } from './glyphs.js';

// ensureQuest：選了照片之後、開始匯入之前呼叫一次，用來「照片任務還不存在就先建起來」
// （v1.74：沒有任務的地點也要能直接放照片 —— 照片仍然掛在任務底下，不動資料結構）。
export function addPhotoButtons(tripId, questId, { compact = false, icons = false, short = false, onDone, ensureQuest = null } = {}) {
  // 拍照（叫相機）與從相簿選（不加 capture）各一個 input，共用同一套處理
  const camInput = h('input', { type: 'file', accept: 'image/*', capture: 'environment', multiple: true, hidden: true });
  const libInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true });
  camInput.addEventListener('change', () => onPick(camInput));
  libInput.addEventListener('change', () => onPick(libInput));

  async function onPick(input) {
    const files = [...input.files];
    input.value = '';
    if (!files.length) return;

    const trip = store.get(tripId);
    if (ensureQuest && !store.get(questId)) { try { await ensureQuest(); } catch (e) { console.error(e); } }
    const q = store.get(questId);
    if (!trip || !q) return;
    const members = store.membersOf(trip.groupId);

    // 「這支手機是誰的」：一趟問一次就記住。這跟「照片裡有誰」是兩回事，後者已改成事後標記。
    let memberId;
    if (members.length <= 1) {
      memberId = members[0]?.id || null;
      if (memberId) store.setActiveMember(tripId, memberId);
    } else {
      memberId = await ensureMember(tripId);
      if (!memberId) return;
    }

    const wasDone = store.isQuestDone(questId);
    const prog = h('div', { class: 'upload-prog' }, `處理中 0/${files.length}…`);
    document.querySelector('.page')?.append(prog);

    let ok = 0; let lastSub = null; let why = '';
    for (const f of files) {
      try {
        lastSub = await importPhoto(f, { tripId, questId, memberId, allowGeo: !!trip.allowGeo });
        ok++;
        prog.textContent = `處理中 ${ok}/${files.length}…`;
      } catch (e) { console.error(e); why = (e && e.message) || ''; }
    }
    prog.remove();
    // 失敗的最後一次講完：幾張沒加進來、為什麼（以前一張一則，會被下一則蓋掉）
    const lost = files.length - ok;
    const lostText = lost ? `${lost} 張沒加進來${why ? '：' + why : ''}` : '';
    if (!ok) { toast(lostText, 5000); return; }
    if (lost) toast(lostText, 5000);

    const prog1 = store.tripProgress(tripId);
    if (!wasDone) {
      const allDone = prog1.done === prog1.total;
      const url = lastSub ? await blobURL(lastSub.thumbHash) : null;
      // 照片上緣探頭的那一隻（js/peeks.js；2026-11-13 第四段之二）：對得上景點庫類別的就換成那個動作，
      // 對不上（自己打字的地點、古蹟、購物…）就是小鳳打領結。沒拿到照片就不用載——慶祝畫面照舊在標題上面放整隻。
      let pk = null, say = null;
      if (url) {
        try {
          const m = await import('./peeks.js');
          pk = m.peek(await m.completionPeekKind(q, store.get(q.spotId)), 0.6);
          m.cheer(pk);   // 完成任務這一刻跳上來，再做那一張自己的動作（v1.83.0 起；v1.85.0 五張都會動）；減少動態效果時不動
        } catch (e) { console.error(e); }   // 圖或景點庫載不到：照舊放整隻小鳳，不擋住慶祝（照片已經存好了）
        // 探頭的那一隻講一句（v1.87.0；js/says.js）。載不到就不講，慶祝照樣出
        if (pk) { try { const s = await import('./says.js'); say = s.sayOnPeek(s.doneLine(allDone), pk); } catch (e) { console.error(e); } }
      }
      const res = await celebrate({
        withMascot: true,
        peek: pk,
        say,
        title: allDone ? '全部完成啦！🎉' : '完成一個任務！',
        lines: allDone
          ? [`${prog1.total} 個任務全部達成`, '可以來做回憶影片了']
          : [`「${q.title}」搞定`, `進度 ${prog1.done} / ${prog1.total}`],
        photoURL: url,
        actions: allDone
          ? [{ label: '🎬 去做回憶影片', value: 'album', primary: true }, { label: '看看大家', value: 'people' }]
          : [{ label: '繼續下一個', value: 'stay', primary: true }, { label: '看看大家', value: 'people' }],
      });
      await showNewBadges(tripId, memberId);
      if (res === 'album') return navigate(`/trip/${tripId}/album`);
      if (res === 'people') return navigate(`/trip/${tripId}/people`);
    } else {
      toast(lost ? `已加入 ${ok} 張，${lostText}` : `已加入 ${ok} 張`, lost ? 5000 : undefined);
      await showNewBadges(tripId, memberId);
    }

    if (onDone) onDone();
  }

  const done = store.isQuestDone(questId);

  // icons：收合的任務列上用。空間只夠圖示，但**照樣是兩顆、各自一下就到** ——
  // 「加照片要一眼看到、一次點到」是先前定下來不能退讓的一條，
  // 不可以為了版面把它們收進選單裡多一層。觸控區維持 48×48。
  if (icons) {
    return h('div', { class: 'addphoto-icons' },
      camInput, libInput,
      // 圖示（2026-11-13 第四段）：相機／相片是主體，吉祥物從邊上探出來；按鈕大小不變，意思由 aria-label 講
      h('button', {
        class: 'apx apx-cam', onclick: (e) => { e.stopPropagation(); camInput.click(); },
        'aria-label': done ? '再拍一張' : '拍照', title: done ? '再拍一張' : '拍照',
      }, photoIcon('cam', 32)),
      h('button', {
        class: 'apx apx-lib', onclick: (e) => { e.stopPropagation(); libInput.click(); },
        'aria-label': '從相簿選', title: '從相簿選',
      }, photoIcon('lib', 32)),
    );
  }

  // 有字的兩顆：圖示 24（原本的表情符號約 20 寬＋一個空格）；圖與字的間距在 CSS 收到 4。
  // 第一版（圖示 28、間距沒收）「從相簿選」在 390 寬的手機上被擠成兩行、按鈕從 56 長到 87（2026-11-13 截圖量到），所以縮回來。
  const cls = compact ? 'btn' : 'btn btn-block btn-big';
  return h('div', { class: compact ? 'addphoto-row' : 'big-shot-btn' },
    camInput, libInput,
    h('button', { class: `${cls} btn-primary`, onclick: () => camInput.click() },
      photoIcon('cam', 24), done ? '再拍一張' : '拍照'),
    h('button', {
      class: `${cls} btn-soft`, style: compact ? '' : 'margin-top:10px',
      'aria-label': short ? '從相簿選' : null,   // short：三顆排一列、只寫「相簿」（任務頁沒有任務的站）
      onclick: () => libInput.click(),
    }, photoIcon('lib', 24), short ? '相簿' : compact ? '從相簿選' : '從相簿選（可多張）'),
  );
}

export async function showNewBadges(tripId, memberId) {
  try {
    const fresh = await newlyEarned(tripId, memberId);
    const member = store.getRaw(memberId);
    for (const b of fresh) {
      // v1.95.0（吉祥物融入介面第一版，Yolin 2026-11-18 同意）：小鳳不再站在標題上彈跳，改從「太棒了」按鈕上緣探頭、
      // 跳上來揮翅膀（跟完成任務那一刻同一張、同一個動作；減少動態效果時 cheer 不動）。
      // 圖載不到：照舊在標題上面放整隻小鳳（不動），不擋住慶祝。
      // 新姿勢（Yolin 2026-11-18 晚上）：換成小鳳雙翅抱一枚無字的星星（融入九宮格第 9 格），縮放跟其他新姿勢一樣（peeks.js 的 POSE_K）。
      let btnPeek = null;
      try {
        const m = await import('./peeks.js');
        btnPeek = m.pose('star', 'c');
        m.cheer(btnPeek);
      } catch (e) { console.error(e); }
      await celebrate({
        title: '解鎖新徽章！',
        lines: [`${b.emoji}　${b.name}`, b.desc + (member ? `（${member.displayName}）` : '')],
        withMascot: true, btnPeek,
        actions: [{ label: '太棒了', value: 'ok', primary: true }],
      });
    }
  } catch (e) { console.warn('badge', e); }
}
