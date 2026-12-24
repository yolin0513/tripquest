// 交通方式／重要／訂好位三組新欄位（npm run legtest；純 node、不開瀏覽器、不碰網路）
// 投票：docs/VOTE_2026-11-05_同步欄位.md
//   1. merge.js：三組各自 LWW，跟既有組（slot、name…）互不吃掉；任何順序合併都收斂
//   2. 顯示規則（js/legs.js，經 dayMapModel 的每一段——地圖畫段的那條真實路徑）：
//      只有「現在的前一站＝選的時候記下的那一站」才顯示所選方式；重排、夾了沒位置的站、
//      第一站、認不得的代號 → 不顯示（三票都點名：把舊選擇套到沒人選過的一段是最大的錯法）
import { mergeRecord, seedF, TRACKED, stable } from '../js/merge.js';
import { legModeOf, LEG_MODES } from '../js/legs.js';
import { dayMapModel } from '../js/daymap.js';

let pass = 0;
const yes = (c, m, x = '') => { if (c) { pass++; console.log('✓ ' + m); } else { console.log('✗ ' + m + (x ? '\n   ' + x : '')); process.exitCode = 1; } };
const J = (x) => JSON.stringify(x);

// ---------- 1. merge.js ----------
yes(J(TRACKED.spot.leg) === J(['legFrom', 'legMode']) && J(TRACKED.spot.important) === J(['important']) && J(TRACKED.spot.booked) === J(['booked']),
  '三組欄位登記在 TRACKED.spot（leg＝legFrom＋legMode 同一組）', J(TRACKED.spot));

const base = { id: 'b', type: 'spot', name: '某站', day: 1, order: 1, updatedAt: 1000, deviceId: 'a', _f: seedF({ type: 'spot' }, 1000) };
{
  // A 把這站往前移（slot，t=2000）；B 同時選了交通方式（leg，t=3000）
  const A = { ...base, order: 0, updatedAt: 2000, deviceId: 'a', _f: { ...base._f, slot: 2000 } };
  const B = { ...base, legFrom: 'x', legMode: 'train', updatedAt: 3000, deviceId: 'b', _f: { ...base._f, leg: 3000 } };
  const m1 = mergeRecord(A, B).rec, m2 = mergeRecord(B, A).rec;
  yes(m1.order === 0 && m1.legMode === 'train' && m1.legFrom === 'x', '移站（slot）與選交通方式（leg）同時發生：兩邊都保留', J(m1));
  yes(stable(m1) === stable(m2), '合併順序無關（leg 與 slot）');
  // 較晚的 A 只改了名字：不能把 B 選的交通方式吃掉（leg 不跟著整筆勝方走）
  const A2 = { ...base, name: '改名', updatedAt: 4000, deviceId: 'a', _f: { ...base._f, name: 4000 } };
  const m3 = mergeRecord(B, A2).rec;
  yes(m3.name === '改名' && m3.legMode === 'train' && m3.legFrom === 'x', '較晚的改名不吃掉較早選的交通方式（leg 自成一組）', J(m3));
  // leg 是一組：較晚者整組勝，不會出現「A 的 legFrom 配 B 的 legMode」
  const C = { ...base, legFrom: 'y', legMode: 'bus', updatedAt: 5000, deviceId: 'c', _f: { ...base._f, leg: 5000 } };
  const m4 = mergeRecord(B, C).rec, m5 = mergeRecord(C, B).rec;
  yes(m4.legFrom === 'y' && m4.legMode === 'bus' && stable(m4) === stable(m5), 'leg 整組合併：較晚者的 legFrom＋legMode 一起勝', J(m4));
}
{
  // 重要、訂好位：各自一組，互不影響
  const I = { ...base, important: true, updatedAt: 2000, deviceId: 'a', _f: { ...base._f, important: 2000 } };
  const K = { ...base, booked: true, updatedAt: 3000, deviceId: 'b', _f: { ...base._f, booked: 3000 } };
  const m = mergeRecord(I, K).rec;
  yes(m.important === true && m.booked === true && stable(m) === stable(mergeRecord(K, I).rec), '「重要」與「訂好位」兩台各標一個：兩個都保留、順序無關', J(m));
  const Off = { ...I, important: false, updatedAt: 4000, deviceId: 'c', _f: { ...I._f, important: 4000 } };
  yes(mergeRecord(I, Off).rec.important === false && mergeRecord(Off, I).rec.important === false, '較晚取消「重要」→ 取消勝（不會因為另一邊是 true 就復活）');
}
{
  // 舊版寫的記錄（_f 非空、沒有這三組）對上新版選的交通方式：新版的選擇不會被舊記錄的「沒有」蓋掉
  const old = { ...base, name: '舊手機改名', updatedAt: 9000, deviceId: 'old', _f: { name: 9000, slot: 1000, time: 1000, pinned: 1000, pos: 1000 } };
  const neu = { ...base, legFrom: 'x', legMode: 'walk', updatedAt: 3000, deviceId: 'new', _f: { ...base._f, leg: 3000 } };
  const m = mergeRecord(old, neu).rec;
  yes(m.name === '舊手機改名' && m.legMode === 'walk', '舊版較晚的整筆（沒有 leg 組）不會把新版選的交通方式清掉', J(m));
}

// ---------- 2. 顯示規則：經 dayMapModel（地圖畫段用的就是它） ----------
const S = (id, lat, extra = {}) => ({ id, name: id, lat, lng: 135.5, ...extra });
const modes = (spots) => dayMapModel(spots).segs.map((s) => `${s.from}→${s.to}:${s.mode || '-'}`).join(' ');
{
  // 使用者在「a → b」這段選了電車（存在 b、記下前一站 a）
  const a = S('a', 34.60), b = S('b', 34.65, { legFrom: 'a', legMode: 'train' }), c = S('c', 34.70);
  const before = modes([a, b, c]);
  yes(before === '1→2:train 2→3:-', `前置：選了的那段顯示所選方式（${before}）`);
  // 重排成 c, b, a：b 的前一站變成 c——沒人在「c → b」選過任何方式
  const after = modes([c, b, a]);
  yes(after === '1→2:- 2→3:-', `重排之後，所選方式不會掛到沒人選過的一段（${after}）`);
  // 前一站被刪
  const del = modes([b, c]);
  yes(del === '1→2:-', `前一站被刪、b 變成第一站：不顯示（${del}）`);
  // 中間插進一個沒位置的站：a 不再是 b 的前一站
  const gap = modes([a, { id: 'g', name: 'g' }, b, c]);
  yes(gap === '1→3:- 3→4:-', `中間夾了沒位置的站：那段不顯示（${gap}）`);
  // 認不得的代號（未來版本新增的）：不顯示任何字
  const unk = modes([a, S('b', 34.65, { legFrom: 'a', legMode: 'hovercraft' }), c]);
  yes(unk === '1→2:- 2→3:-', `認不得的代號不顯示（${unk}）`);
  yes(legModeOf(null, b) === null, '第一站、前一晚又沒登記住宿：前面沒有東西，不顯示');
  yes(LEG_MODES.every((k) => legModeOf({ id: 'a' }, { legFrom: 'a', legMode: k }) === k), `七個代號都認得（${LEG_MODES.join('／')}）`);
}

// ---------- 3. 行程分頁的「約幾點到」（js/spottime.js 的 etaChain，v1.87.1）----------
// Yolin 看 v1.87.0 實機：第一站 10:00 到、停 3 小時，下一段搭車約 40 分，後面幾站沒帶出時間。
// 規則：只用使用者填的「幾點到」「停留多久」＋路線服務真的算出來的車程；缺一樣下一站就不推；使用者填的一律優先、鏈從那裡接上。
// 期望值全部寫死（不呼叫 etaChain 以外的東西算）。
{
  const { etaChain, stayText, fmtHHMM } = await import('../js/spottime.js');
  const legs = (m) => (a, b) => (m[`${a.id}>${b.id}`] ?? null);
  const L = { 'p1>p2': 40, 'p2>p3': 16, 'p3>p4': 10 };
  const brief = (c) => c.map((x) => (x.arrive == null ? (x.noData ? '沒車程' : x.missStay ? '缺停留' : '—') : (x.est ? '約' : '') + fmtHHMM(x.arrive))).join(' ');
  // E1：第一站 10:00、停 3 小時 → 第二站 13:40（停 1 小時）→ 第三站 14:56（沒停留）→ 第四站只差上一站的停留
  const e1 = etaChain([{ id: 'p1', startMin: 600, stayMin: 180 }, { id: 'p2', stayMin: 60 }, { id: 'p3' }, { id: 'p4' }], legs(L));
  yes(brief(e1) === '10:00 約13:40 約14:56 缺停留' && !e1[0].est && e1[1].est && e1[2].est,
    '行程推算：10:00＋停 3 小時＋車程 40 分 → 約 13:40；再＋停 1 小時＋16 分 → 約 14:56；第三站沒設停留 → 第四站標「缺停留」', brief(e1));
  // E2：上一站沒設停留 → 不推（不拿猜的停留補）
  const e2 = etaChain([{ id: 'p1', startMin: 600 }, { id: 'p2', stayMin: 60 }], legs(L));
  yes(brief(e2) === '10:00 缺停留' && e2[1].arrive == null, '行程推算：上一站沒設停留時間 → 下一站不推、標「缺停留」', brief(e2));
  // E2b（2026-12-11，SPEC §0-4）：給了推算停留 → 上一站沒設停留也接著推（10:00＋推算 90 分＋40 分 → 約 12:10），標用了推算的幾分鐘；
  // 自己有設停留的那一站不用推算（第二站 60 分 → 第三站 12:10＋60＋16 → 約 13:26、stayGuess 是空的）
  const e2b = etaChain([{ id: 'p1', startMin: 600 }, { id: 'p2', stayMin: 60 }, { id: 'p3' }], legs(L), () => false, () => 90);
  yes(brief(e2b) === '10:00 約12:10 約13:26' && e2b[1].stayGuess === 90 && e2b[2].stayGuess == null,
    '行程推算（給推算停留）：上一站沒設停留 → 用推算的接著推、標用了推算；有設停留的那一站不推算', J(e2b));
  // E3：使用者自己填的時間優先（推出來是 13:40，他填 15:00 → 用 15:00，下一站從 15:00 接）
  const e3 = etaChain([{ id: 'p1', startMin: 600, stayMin: 180 }, { id: 'p2', startMin: 900, stayMin: 60 }, { id: 'p3' }], legs(L));
  yes(brief(e3) === '10:00 15:00 約16:16' && !e3[1].est, '行程推算：使用者自己填的時間優先、不覆蓋，鏈從他填的那一站接上（15:00＋1 小時＋16 分 → 約 16:16）', brief(e3));
  // E4：那一段算不出車程（電車、公車沒有班次資料；路線服務沒回）→ 不推，也不標缺停留（缺的不是停留）
  const e4 = etaChain([{ id: 'p1', startMin: 600, stayMin: 180 }, { id: 'p2', stayMin: 60 }, { id: 'p3' }], legs({ 'p2>p3': 16 }));
  yes(brief(e4) === '10:00 — —', '行程推算：那一段沒有車程 → 下一站不推、不標缺停留，再下一站也不推', brief(e4));
  // E5：第一站沒填時間 → 整天都不推（不拿預設的 9 點出發）
  const e5 = etaChain([{ id: 'p1', stayMin: 180 }, { id: 'p2', stayMin: 60 }, { id: 'p3' }], legs(L));
  yes(brief(e5) === '— — —', '行程推算：第一站沒填幾點到 → 整天不推（不用預設的出發時間）', brief(e5));
  // E6：舊資料只有字串（startTime／endTime）也讀得到；推過午夜寫「隔天」
  const e6 = etaChain([{ id: 'p1', startTime: '22:00', endTime: '23:50' }, { id: 'p2' }], legs({ 'p1>p2': 40 }));
  yes(brief(e6) === '22:00 約隔天 00:30', '行程推算：舊的字串時間（22:00～23:50）也算得到，過午夜寫「隔天 00:30」', brief(e6));
  // E7（v1.87.1 Dispatch 加，可推翻）：選了鐵路或公車的那一段沒有車程資料 → 那一站標「沒車程」（畫面寫「鐵路／公車沒有車程資料…」），之後幾站不推。
  // 上一站也沒設停留時照樣標沒車程（補了停留也推不出來，不叫人去補）；鏈在更前面就斷了（第一站沒填幾點到）不標。
  const { LEG_NO_DURATION } = await import('../js/legs.js');
  const nd = (pairs) => (a, b) => pairs.includes(`${a.id}>${b.id}`);
  const e7a = etaChain([{ id: 'p1', startMin: 600, stayMin: 180 }, { id: 'p2', stayMin: 60 }, { id: 'p3' }, { id: 'p4' }], legs({ 'p2>p3': 16, 'p3>p4': 10 }), nd(['p1>p2']));
  const e7b = etaChain([{ id: 'p1', startMin: 600 }, { id: 'p2' }], legs({}), nd(['p1>p2']));
  yes(brief(e7a) === '10:00 沒車程 — —' && brief(e7b) === '10:00 沒車程' && J(LEG_NO_DURATION) === J(['train', 'bus']),
    `行程推算：選了鐵路或公車的那一段 → 那一站標「沒車程」、之後幾站不推；上一站也沒設停留照樣標沒車程（${brief(e7a)}｜${brief(e7b)}；${J(LEG_NO_DURATION)}）`);
  const e7c = etaChain([{ id: 'p1', stayMin: 180 }, { id: 'p2' }], legs({}), nd(['p1>p2']));
  yes(brief(e7c) === '— —', `行程推算：鏈在前面就斷了（第一站沒填幾點到）→ 鐵路那一段不標（${brief(e7c)}）`);
  yes(stayText(180) === '停留 3 小時' && stayText(90) === '停留 1 小時 30 分' && stayText(45) === '停留 45 分',
    `停留時間的字：180→「${stayText(180)}」、90→「${stayText(90)}」、45→「${stayText(45)}」`);
}

// ---------- 同一天分區（v1.125.0；js/daymap.js 的 dayAreas；Yolin 2026-12-15：長距離移動後那幾站擠成一點） ----------
{
  const { dayAreas, AREA_SPLIT, AREA_TIGHT } = await import('../js/daymap.js');
  const P = (n, lat, lng) => ({ n, lat, lng });
  const brief = (a) => a.map((x) => `${x.from}-${x.to}:${x.ns.join(',')}`).join('｜');
  // 遠的一站（北邊約 110 公里）＋三站擠在 1 公里內
  const far = [P(1, 44.06, 141.35), P(2, 43.060, 141.350), P(3, 43.064, 141.356), P(4, 43.062, 141.360)];
  const a1 = dayAreas(far);
  yes(brief(a1) === '2-4:2,3,4' && a1[0].pts.length === 3 && a1[0].pts[0].lat === 43.06,
    '分區 DA1：先長距離移動、之後三站擠在一起 → 那三站是一區（第 2 到 4 站），遠的那一站不算', brief(a1));
  // 整天都在附近走（每段差不多長）：沒有長距離 → 不分區
  const near = [P(1, 43.06, 141.35), P(2, 43.063, 141.352), P(3, 43.066, 141.354), P(4, 43.069, 141.356), P(5, 43.072, 141.358)];
  yes(dayAreas(near).length === 0, '分區 DA2：整天都在附近（沒有長距離的那一段）→ 不分區，畫面上不多東西', brief(dayAreas(near)));
  // 兩頭各一群：兩區都列，站的編號照原本的（中間缺號照留）
  const two = [P(1, 43.06, 141.35), P(2, 43.062, 141.352), P(4, 44.06, 141.35), P(5, 44.062, 141.353), P(6, 44.064, 141.351)];
  yes(brief(dayAreas(two)) === '1-2:1,2｜4-6:4,5,6', '分區 DA3：上午一區、長距離移動、下午另一區 → 兩區都列，編號照當天第幾站', brief(dayAreas(two)));
  // 每一站都離很遠（一站一段）：沒有「擠在一起」的 → 不分區
  const hop = [P(1, 43.0, 141.0), P(2, 43.5, 141.0), P(3, 44.0, 141.0)];
  yes(dayAreas(hop).length === 0, '分區 DA4：每一站都隔很遠（沒有兩站以上擠在一起的）→ 不分區', brief(dayAreas(hop)));
  // 那一群自己就佔了整天跨度的一大塊（不夠擠）：不算一區
  const loose = [P(1, 43.0, 141.0), P(2, 43.45, 141.0), P(3, 43.57, 141.0), P(4, 43.69, 141.0)];
  yes(dayAreas(loose).length === 0, '分區 DA5：長距離之後那幾站自己也散得開（超過整天跨度的兩成）→ 不算一區', brief(dayAreas(loose)));
  yes(dayAreas([]).length === 0 && dayAreas([P(1, 43, 141), P(2, 43, 141)]).length === 0 && dayAreas([P(1, 43, 141), P(2, 43, 141), P(3, 43, 141)]).length === 0
    && AREA_SPLIT === 0.3 && AREA_TIGHT === 0.2,
    '分區 DA6：沒有站、只有兩站、三站都在同一點 → 不分區（不會除以 0）', J([AREA_SPLIT, AREA_TIGHT]));
}

// ---------- 從住宿出發、回住宿那兩段（v1.150.0；js/staylegs.js；docs/VOTE_20261224_住宿兩段怎麼去.md） ----------
// 三票都點名：最大的錯法一樣是「把舊選擇套到沒人選過的一段」。這裡用真的 stayKey／endsOf／legSlot 存、用真的 legModeOf／storedLegMin 讀，
// 把投票列的八種情況走一遍（⑧ 兩個人各改不同天＝兩筆記錄，不必測；哪一晚住哪一間、畫面寫什麼，在 legviewtest）。期望值全部寫死。
{
  const { stayKey, endsOf, legSlot } = await import('../js/staylegs.js');
  const { storedLegMin } = await import('../js/autolegs.js');
  yes(J(TRACKED.spot.legback) === J(['backTo', 'backMode', 'backMin']), 'SL1 回住宿自成一組（legback＝backTo＋backMode＋backMin），從住宿出發沿用 leg／legmin', J(TRACKED.spot));

  const P = (c) => `ChIJlegInn${c}0001`;                     // 合成的 Google 地點代號（格式對得上才算，js/maps.js googlePlaceIdOf）
  const inn = { id: 'st1', type: 'stay', name: '合成旅館甲', placeId: P('A'), checkIn: '2024-03-09', checkOut: '2024-03-12', note: '' };
  const other = { id: 'st2', type: 'stay', name: '合成旅館乙', placeId: P('B') };
  const k0 = stayKey(inn);
  yes(/^st1@[0-9a-z]+$/.test(k0) && stayKey({ ...inn, note: '改了備註', address: '改了地址', checkIn: '2024-03-10' }) === k0,
    'SL2 住宿的鑰匙＝記錄 id＋短雜湊（看不到飯店名稱與地點代號）；只改備註、地址、日期，鑰匙不變', k0);
  yes(new Set([k0, stayKey({ ...inn, name: '改成別間' }), stayKey({ ...inn, placeId: P('C') }), stayKey({ ...inn, id: 'st9' }), stayKey(other)]).size === 5,
    'SL3 名稱、地點代號、記錄 id 只要一個不同就是另一把（同一筆改成別間、兩台合併出「新名稱配舊代號」都對不上）');

  const spot = (id, x = {}) => ({ id, type: 'spot', name: `站${id}`, ...x });
  const pick = (spots, from, to, end, mode, min) => {             // 使用者在那一列選了、按儲存：寫到 legSlot 說的那一站
    const e = endsOf({ from, to }, spots), sl = end === 'out' ? legSlot(e.out, spots[0]) : legSlot(spots.at(-1), e.back);
    Object.assign(spots.find((s) => s.id === sl.spot), mode ? sl.set(mode, min) : sl.none);
    return sl;
  };
  const one = (a, b) => (!a || !b ? '沒有這一列' : `${legModeOf(a, b) || '還沒設定'}${storedLegMin(a, b) != null ? storedLegMin(a, b) : ''}`);
  const see = (spots, from, to) => { const e = endsOf({ from, to }, spots); return `${one(e.out, spots[0])}／${one(spots.at(-1), e.back)}`; };

  // 沒選過 → 還沒設定；選了 → 各自寫在第 1 站、最後一站，站與站之間的那一段不動
  const day = [spot('a'), spot('b', { legFrom: 'a', legMode: 'walk', legMin: 5, legMinOf: 'a>walk' }), spot('c')];
  const s0 = see(day, inn, inn);
  const w1 = pick(day, inn, inn, 'out', 'car', 10), w2 = pick(day, inn, inn, 'back', 'bus', 20);
  yes(s0 === '還沒設定／還沒設定' && see(day, inn, inn) === 'car10／bus20' && w1.spot === 'a' && w2.spot === 'c' && w2.row === 'back:c'
    && day[0].legFrom === k0 && day[2].backTo === k0 && day[2].legFrom === undefined && one(day[0], day[1]) === 'walk5',
    `SL4 出發寫在第 1 站、回住宿寫在最後一站自己那一組；站與站之間的那一段不動（${s0} → ${see(day, inn, inn)}）`, J(day));
  // ①② 行程往後挪、住宿改日期：那一天變成別間、沒有住宿、又回到同一間
  yes([see(day, other, other), see(day, null, null), see(day, inn, null), see(day, inn, inn)].join(' ') === '還沒設定／還沒設定 沒有這一列／沒有這一列 car10／沒有這一列 car10／bus20',
    'SL5 那一晚變成別間 → 還沒設定；那一晚沒有住宿 → 沒有那一列；換回同一間 → 原本選的還在', [see(day, other, other), see(day, null, null), see(day, inn, null), see(day, inn, inn)].join(' '));
  // ③ 刪掉再加一筆同名的（新的 id）；改名再改回來
  yes(see(day, { ...inn, id: 'st1b' }, { ...inn, id: 'st1b' }) === '還沒設定／還沒設定' && see(day, { ...inn, name: '改名' }, { ...inn, name: '改名' }) === '還沒設定／還沒設定'
    && see(day, { ...inn, note: '改備註' }, { ...inn, note: '改備註' }) === 'car10／bus20',
    'SL6 住宿刪掉重加、改成別的名字 → 還沒設定；只改備註 → 照舊');
  // ④⑥ 換第 1 站、換最後一站，再換回來
  const swap = [day[1], day[0], day[2]], tail = [day[0], day[2], day[1]];
  yes(see(swap, inn, inn) === '還沒設定／bus20' && one(swap[0], swap[1]) === '還沒設定' && see(tail, inn, inn) === 'car10／還沒設定' && see(day, inn, inn) === 'car10／bus20',
    `SL7 換了第 1 站、換了最後一站 → 新的那一段是還沒設定，也不會漏到站與站之間；排回來就還在（${see(swap, inn, inn)}｜${see(tail, inn, inn)}）`);
  // ⑤ 第 1 站搬到別天：在那天也是第 1 站、前一晚同一間才照舊
  yes(see([day[0], spot('z')], inn, null) === 'car10／沒有這一列' && see([day[0], spot('z')], other, null) === '還沒設定／沒有這一列' && one(spot('z'), day[0]) === '還沒設定',
    'SL8 第 1 站搬到別天：那天也是第 1 站、前一晚同一間才照舊，其餘是還沒設定');
  // ⑦ 只有一站：去、回掛在同一站，各存各的；清除一邊不動另一邊
  const solo = [spot('x')];
  pick(solo, inn, inn, 'out', 'walk', 8); pick(solo, inn, inn, 'back', 'car', null);
  const both = see(solo, inn, inn), keep = J(solo[0]);
  pick(solo, inn, inn, 'back', null);
  const after = see(solo, inn, inn);
  pick(solo, inn, inn, 'out', null);
  yes(both === 'walk8／car' && after === 'walk8／還沒設定' && see(solo, inn, inn) === '還沒設定／還沒設定' && solo[0].legAutoFrom === undefined,
    `SL9 只有一站：去、回各存各的，清掉回程不動去程；清掉從住宿出發那一段不留「自動查過」的記號（${both} → ${after}）`, keep);
  yes(legSlot(spot('p'), spot('q')).none.legAutoFrom === 'p', 'SL9 對照：站與站之間清掉時照舊記「查過了」，不會又被自動填回來');
  // 那一站就是住的那一間（同一個 Google 地點、60 公尺內、都沒位置而名字一樣）→ 沒有那一段，地圖上照樣有那個點
  const at = { ...inn, lat: 35.0, lng: 139.0 };
  const same = [[{ ...inn }, spot('a', { googlePlaceId: P('A') })], [at, spot('a', { lat: 35.0004, lng: 139.0 })], [{ ...inn, placeId: '' }, spot('a', { name: '合成旅館甲' })]];
  const far = [[at, spot('a', { lat: 35.0007, lng: 139.0 })], [{ ...inn }, spot('a', { googlePlaceId: P('D'), name: '合成旅館甲' })], [{ ...inn, placeId: '' }, spot('a', { name: '合成旅館' })]];
  const shown = (list) => list.map(([st, s]) => { const e = endsOf({ from: st, to: st }, [s]); return `${e.out ? 1 : 0}${e.back ? 1 : 0}${e.origin && e.tonight ? '點' : ''}`; }).join(' ');
  yes(shown(same) === '00點 00點 00點' && shown(far) === '11點 11點 11點',
    `SL10 第 1 站（最後一站）就是住的那一間 → 沒有那一段；差 78 公尺、不同的 Google 地點、名字不一樣 → 照樣有（${shown(same)}｜${shown(far)}）`);
  const none = endsOf({ from: inn, to: inn }, []);
  yes(!none.out && !none.back && !!none.tonight && J(endsOf({}, [spot('a')])) === J({ origin: null, tonight: null, out: null, back: null }), 'SL11 那天沒有站、那天沒有住宿 → 兩段都沒有，不出錯');
  // 補寫分鐘之前確認還是同一筆（存完之後 Google 才回來）
  const sl = legSlot(day[2], endsOf({ to: inn }, day).back), sf = legSlot(endsOf({ from: inn }, day).out, day[0]);
  yes(sl.has(day[2], 'bus', 20) && !sl.has(day[2], 'car', 20) && !sl.has(day[2], 'bus', null) && !sl.has({ ...day[2], backTo: stayKey(other) }, 'bus', 20)
    && sf.has(day[0], 'car', 10) && !sf.has({ ...day[0], legMode: 'walk' }, 'car', 10) && !sf.has({ ...day[0], legFrom: 'b' }, 'car', 10),
    'SL12 晚回來的分鐘只補在還是同一筆的時候：方式、分鐘、住哪一間有一個變了就不補');
}
{
  // legback 與別組互不吃掉、整組一起贏；舊版手機晚一點改同一站別的欄位，選好的回程還在
  const f = (g, t) => ({ ...base._f, [g]: t });
  const A = { ...base, backTo: 'k@1', backMode: 'bus', backMin: 90, updatedAt: 2000, deviceId: 'a', _f: f('legback', 2000) };
  const B = { ...base, name: '改名', legFrom: 'k@1', legMode: 'car', updatedAt: 3000, deviceId: 'b', _f: { ...f('name', 3000), leg: 3000 } };
  const C = { ...base, backTo: 'k@2', backMode: 'walk', backMin: 15, updatedAt: 4000, deviceId: 'c', _f: f('legback', 4000) };
  const old = { ...base, name: '舊手機改名', updatedAt: 9000, deviceId: 'old', _f: { name: 9000, slot: 1000, time: 1000, pinned: 1000, pos: 1000, leg: 1000, legmin: 1000 } };
  const m1 = mergeRecord(A, B).rec, m2 = mergeRecord(A, C).rec, m3 = mergeRecord(old, A).rec;
  yes(m1.name === '改名' && m1.legMode === 'car' && m1.backMode === 'bus' && m1.backMin === 90 && stable(m1) === stable(mergeRecord(B, A).rec),
    'SL13 一人選回住宿、另一人較晚改名又選了出發那一段：都留下、順序無關', J(m1));
  yes(m2.backTo === 'k@2' && m2.backMode === 'walk' && m2.backMin === 15 && stable(m2) === stable(mergeRecord(C, A).rec), 'SL14 回住宿整組一起贏：不會合出「較晚的方式配較早的分鐘」', J(m2));
  yes(m3.name === '舊手機改名' && m3.backMode === 'bus' && m3.backMin === 90, 'SL15 舊版手機（不認得這一組）晚一點改同一站，選好的回住宿還在', J(m3));
}

console.log(`\n交通方式等三組欄位、住宿那兩段\n${pass} 項通過${process.exitCode ? '，有失敗' : ''}`);   // 「N 項通過」要在行首：突變執行器照這一行認跑完了沒
