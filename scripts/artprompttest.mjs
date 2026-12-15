// 「複製行程圖提示詞」的內容（npm run artprompttest；js/artprompt.js；ART_行程海報生圖流程 第 1.0 節）
// 純函式、秒級、不開瀏覽器。從畫面按下去的那一條在 gmaptest 的 GM17。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（AP01…）給突變的 expect 當錨點；最後一行「N 項通過…」。
import { buildArtPrompt, seasonOf, GROUP_KM, missingStayNights, artCopyToast, buildArtPromptSimple, mdw, SIMPLE_OPENING, SIMPLE_RULES } from '../js/artprompt.js';

let pass = 0, fail = 0;
const J = JSON.stringify;
const yes = (c, m, x = '') => {
  if (c) { pass++; console.log('✓ ' + m); }
  else { fail++; console.log('✗ ' + m + (x ? '\n   ' + x : '')); }
};

// 新行程不存 region（create.js 12-10 起）：目的地由呼叫端給（畫面給國家名）
const trip = { id: 't1', title: '合成夏日小旅行', region: '', startDate: '2031-07-10', endDate: '2031-07-12' };
const spots = [
  { id: 'a', day: 1, name: '合成港町' },
  { id: 'b', day: 1, name: '合成運河', legFrom: 'a', legMode: 'walk' },
  { id: 'c', day: 2, name: '合成花田', legFrom: 'zz', legMode: 'car' },   // legFrom 對不上前一站（這天第一站）→ 不寫交通方式
  { id: 'd', day: 2, name: '合成湖', legFrom: 'c', legMode: 'train' },
];
const stays = [
  { name: '合成溫泉旅館', checkIn: '2031-07-10', checkOut: '2031-07-12' },
  { name: '合成青年旅館' },                                              // 沒填日期
  { name: '合成機場旅館', checkIn: '2031-08-01', checkOut: '2031-08-02' }, // 日期填了、但不在行程裡
];
const timeOf = (s) => (s.id === 'b' ? '14:30' : '');
const legTimes = new Map([['a>b', { min: 12, text: '約 12 分' }], ['c>d', { min: 40, text: '約 40 分' }]]);
const out = buildArtPrompt({ trip, place: '合成道', spots, stays, timeOf, legTimes });
const [, p1 = '', p2 = ''] = out.split(/^① |^② /m);

yes(out.startsWith('【TripQuest 行程圖委託】') && p1.length > 0 && p2.length > 0, 'AP01 兩塊都在：① 無字背景的提示詞、② 疊字用的資料表', out.slice(0, 120));
const names = spots.map((s) => s.name);
yes(names.every((n) => p1.includes(`(${n})`)), 'AP02 ① 列出全部景點名（放括號只定位）', names.filter((n) => !p1.includes(`(${n})`)).join('、'));
yes(names.every((n) => p2.includes(n)), 'AP02 ② 資料表列出全部景點名', names.filter((n) => !p2.includes(n)).join('、'));
yes(/never write the name/.test(p1) && /Absolutely no text of any kind/.test(p1), 'AP03 ① 寫明背景不准畫字、括號裡的名字不准寫出來');
yes(p1.includes('(合成溫泉旅館)') && p1.includes('(合成青年旅館)'), 'AP04 ① 住宿也進場景（Yolin：有些飯店是這趟最重要的點）');
yes(p1.split('(合成溫泉旅館)').length - 1 === 1, 'AP04 ① 同一間住兩晚只畫一景', String(p1.split('(合成溫泉旅館)').length - 1));
const d1 = p2.split('第 1 天')[1]?.split('第 2 天')[0] || '', d2 = p2.split('第 2 天')[1]?.split('第 3 天')[0] || '', d3 = p2.split('第 3 天')[1] || '';
yes(d1.includes('住宿：合成溫泉旅館') && d2.includes('住宿：合成溫泉旅館') && !d3.includes('住宿：合成溫泉旅館'), 'AP05 ② 住宿照入住到退房前一晚標在那幾天（7/10、7/11 兩晚）', JSON.stringify({ d1, d2, d3 }));
yes(p2.includes('住宿（日期沒填）：合成青年旅館'), 'AP05 ② 沒填日期的住宿列在最後');
yes(p2.includes('第 1 天（2031-07-10）') && p2.includes('第 3 天（2031-07-12）') && p2.includes('2031-07-10 ～ 2031-07-12（3 天）'), 'AP06 ② 每天的日期與總天數', p2.slice(0, 200));
yes(/3-day summer trip in July/.test(p1), 'AP07 ① 天數、季節、月份照出發日寫', p1.slice(0, 260));
yes(seasonOf(12) === 'winter' && seasonOf(1) === 'winter' && seasonOf(4) === 'spring' && seasonOf(8) === 'summer' && seasonOf(10) === 'autumn', 'AP07 季節對照（北半球）');
yes(/No snow anywhere/.test(p1) && !/No snow/.test(buildArtPrompt({ trip: { ...trip, startDate: '2031-01-10', endDate: '2031-01-12' }, spots, stays })), 'AP07 夏天才禁止雪，冬天不禁');
yes(d1.includes('2. 合成運河　14:30　（從上一站：走路 約 12 分）'), 'AP08 ② 有時間、交通方式、路線服務算過的交通時間的照寫', d1);
yes(d2.includes('1. 合成花田') && !d2.includes('搭車') && d2.includes('（從上一站：鐵路 約 40 分）'), 'AP08 ② 交通方式只在「從上一站」對得上時寫（每天第一站、對不上的不寫）', d2);
yes(p2.includes('標題：合成夏日小旅行') && p2.includes('目的地：合成道') && p1.includes('map of a part of (合成道)'), 'AP09 標題；目的地用呼叫端給的名字（行程沒存 region）', p1.slice(0, 120));

// ---------- v1.116.2：12-12 第一次真的跑看出來的四件 ----------
// AP13 地圖範圍：不畫整個國家，只畫這些地點所在的那一塊
yes(p1.includes('only the part of (合成道) where the places listed below are') && p1.includes('not the whole country') && !p1.includes('map of (合成道)'),
  'AP13 地圖範圍寫成「這個國家裡、這些地點所在的那一塊」，不是整個國家', p1.slice(0, 400));
// AP14 同一個地點只畫一景：同一個 place ID（兩種叫法）、同名兩次、座標相距 150 公尺內；不同地點照樣分開
const dupSpots = [
  { id: 'q1', day: 1, name: '合成鐘樓', googlePlaceId: 'ChIJsynthClock0001' },
  { id: 'q2', day: 1, name: '合成公園' },
  { id: 'q3', day: 2, name: '合成鐘塔', googlePlaceId: 'ChIJsynthClock0001' },        // 同一個 place ID、另一種叫法
  { id: 'q4', day: 2, name: '合成公園' },                                            // 同名第二次
  { id: 'q5', day: 2, name: '合成甲橋', lat: 43.0, lng: 141.0 },
  { id: 'q6', day: 3, name: '合成乙橋', lat: 43.0009, lng: 141.0 },                  // 相距約 100 公尺
  { id: 'q7', day: 3, name: '合成丙站', lat: 43.05, lng: 141.0 },                    // 相距約 5.5 公里：不同地點
];
const dp1 = buildArtPrompt({ trip, place: '合成道', spots: dupSpots, stays: [] }).split(/^① |^② /m)[1] || '';
const cnt = (t, n) => t.split(n).length - 1;
yes(cnt(dp1, '(合成鐘樓 / 合成鐘塔)') === 1 && cnt(dp1, '合成鐘塔') === 1, 'AP14 同一個 place ID 的兩種叫法併成一景（括號裡兩個名字）', dp1.split('SCENES')[1]);
yes(cnt(dp1, '(合成公園)') === 1, 'AP14 同一個地點排了兩天，只畫一景', String(cnt(dp1, '(合成公園)')));
yes(cnt(dp1, '(合成甲橋 / 合成乙橋)') === 1, 'AP14 座標相距 150 公尺內的併成一景', dp1.split('SCENES')[1]);
yes(cnt(dp1, '(合成丙站)') === 1 && /\(合成[^)]*\): a small watercolor scene/.test(dp1) && (dp1.match(/^- \(/gm) || []).length === 4,
  'AP14 對照：不同地點照樣各一景（7 站 → 4 景）', String((dp1.match(/^- \(/gm) || []).length));
yes(/same city are painted as one small cluster/.test(dp1) && /paint it once/.test(dp1), 'AP14 同一個城市畫成一群、兩個名字的那一列只畫一次（寫給生圖的通則）');
// AP15 交通時間跟行程頁一致：存著的優先；自動查的（Google）不帶出 App、也不改寫路線服務的數字；自己填的照寫
const legSpots = [
  { id: 'm1', day: 1, name: '合成一' },
  { id: 'm2', day: 1, name: '合成二', legFrom: 'm1', legMode: 'walk', legMin: 135, legMinOf: 'm1>walk', legAutoFrom: 'm1' },   // 自動查的
  { id: 'm3', day: 1, name: '合成三', legFrom: 'm2', legMode: 'car', legMin: 65, legMinOf: 'm2>car' },                        // 自己填的
  { id: 'm4', day: 1, name: '合成四', legFrom: 'm3', legMode: 'car' },                                                        // 沒存
  { id: 'm5', day: 1, name: '合成五', legFrom: 'm4', legMode: 'walk', legMin: 20, legMinOf: 'm4>car' },                       // 存的是另一種方式的：不算
];
const lt2 = new Map([['m1>m2', { text: '約 14 分' }], ['m3>m4', { text: '約 9 分' }], ['m4>m5', { text: '約 7 分' }]]);
const lp2 = buildArtPrompt({ trip, place: '合成道', spots: legSpots, stays: [], legTimes: lt2 }).split(/^① |^② /m)[2] || '';
yes(lp2.includes('2. 合成二　（從上一站：走路）') && !lp2.includes('約 14 分') && !lp2.includes('2 小時 15 分'),
  'AP15 存著的是自動查的（Google）：只寫方式，不寫 Google 的時間、也不寫一個跟畫面不一樣的路線服務數字', lp2);
yes(lp2.includes('3. 合成三　（從上一站：搭車 約 1 小時 5 分）'), 'AP15 使用者自己填的約略時間照寫（跟行程頁同一個寫法）', lp2);
yes(lp2.includes('4. 合成四　（從上一站：搭車 約 9 分）') && lp2.includes('5. 合成五　（從上一站：走路 約 7 分）'),
  'AP15 沒存（或存的是另一種方式的）才用路線服務算的', lp2);
// AP16 空白區照地圖的長寬（v1.120.0 起照定案成品放框）：南北長 → 地圖左右兩側；東西長 → 地圖上下；沒有座標 → 兩種都寫給生圖挑
const tallP = buildArtPrompt({ trip, place: '合成道', spots: [{ id: 'x1', day: 1, name: '合成北', lat: 45, lng: 141 }, { id: 'x2', day: 1, name: '合成南', lat: 42, lng: 141.5 }], stays: [] });
const wideP = buildArtPrompt({ trip, place: '合成道', spots: [{ id: 'y1', day: 1, name: '合成西', lat: 35, lng: 133 }, { id: 'y2', day: 1, name: '合成東', lat: 35.5, lng: 139.5 }], stays: [] });
const noP = buildArtPrompt({ trip, place: '合成道', spots: [{ id: 'z1', day: 1, name: '合成谷', googlePlaceId: 'ChIJsynthOnly00001' }], stays: [] });
const RIGHT = 'the left side from 1% to 24% of the width and the right side from 76% to 99% of the width', BELOW = 'the full width from 13% to 30% of the height above the map, and the full width from 67% to 84% of the height below it';
yes(tallP.includes(RIGHT) && !tallP.includes(BELOW) && tallP.includes('from about 25% to 75% of the width'), 'AP16 南北長的地圖：空白區在地圖左右兩側（定案成品的擺位）、地圖留在中間', tallP.split('LAYOUT')[1]?.slice(0, 600));
yes(wideP.includes(BELOW) && !wideP.includes(RIGHT), 'AP16 東西長的地圖：空白區在地圖上下（不寫死兩側）', wideP.split('LAYOUT')[1]?.slice(0, 600));
yes(noP.includes(RIGHT) && noP.includes(BELOW) && /pick the layout that fits the real shape/.test(noP), 'AP16 沒有座標：兩種版面都寫、交給生圖照實際形狀挑', noP.split('LAYOUT')[1]?.slice(0, 600));
// v1.121.0：框數照合併框（7/10、7/11 連住溫泉旅館一框＋第 3 天一框＝2 框），外加資訊區兩塊
yes(/together big enough for 2 itinerary boxes and two small info boxes/.test(out) && /the cards go only in the empty areas/.test(out) && /one itinerary card per stay/.test(out), 'AP16 空白區要裝得下的框數＝照住宿合併後的框數＋資訊區兩塊', out.split('LAYOUT')[1]?.slice(0, 600));
// AP17 有景點自己的座標才附經緯度範圍；只有 Google 地點（座標不在記錄裡）就不附
// v1.121.0：四邊留邊（跨度 15%、至少 0.2 度）再往外取整到 0.1 度：緯度 42～45 → 41.5～45.5；經度 141～141.5（跨度小、留 0.2）→ 140.8～141.7
yes(tallP.includes('roughly latitude 41.5° to 45.5°, longitude 140.8° to 141.7°') && !noP.includes('roughly latitude'),
  'AP17 經緯度範圍只從記錄裡的座標算（Google 的座標不用）、四邊留邊', tallP.match(/roughly latitude[^)]*/)?.[0]);
// 邊上的點：以前四捨五入到 0.1 度，42.775 會被切成 42.8（點在範圍外）。現在每一點都落在範圍裡、離邊至少 0.15 度
const edge = buildArtPrompt({ trip, place: '合成道', spots: [{ id: 'e1', day: 1, name: '合成機場', lat: 42.775, lng: 141.692 }, { id: 'e2', day: 1, name: '合成湖', lat: 42.6, lng: 140.82 }, { id: 'e3', day: 2, name: '合成高原', lat: 43.07, lng: 142.63 }], stays: [] });
const bb = edge.match(/roughly latitude ([\d.]+)° to ([\d.]+)°, longitude ([\d.]+)° to ([\d.]+)°/)?.slice(1).map(Number) || [];
yes(bb.length === 4 && 42.6 - bb[0] >= 0.15 && bb[1] - 43.07 >= 0.15 && 140.82 - bb[2] >= 0.15 && bb[3] - 142.63 >= 0.15, 'AP17 範圍四邊都留邊：最外圈的點離邊至少 0.15 度（12-14 洞爺、Tomamu 被切在外面）', J(bb));
const oneMiss = buildArtPrompt({ trip, place: '合成道', spots: [{ id: 'm1', day: 1, name: '合成北', lat: 45, lng: 141 }, { id: 'm2', day: 1, name: '合成南', lat: 42, lng: 141.5 }, { id: 'm3', day: 2, name: '合成谷' }], stays: [] });
yes(!oneMiss.includes('roughly latitude') && tallP.includes('roughly latitude'), 'AP17 有一個景點沒座標就不給範圍（缺的常是邊上的點，給了反而切掉）', oneMiss.match(/MAP[^\n]*/)?.[0]);
yes(p2.includes('住宿（不在行程日期內）：合成機場旅館（2031-08-01～2031-08-02）'), 'AP12 ② 日期不在行程裡的住宿照實列出、不默默丟掉');
// ---------- v1.117.0：兩種版面都給（Yolin 12-12 16:56）：③ 沿路示意版放在 ② 後面，① ② 不變 ----------
const p3 = out.split(/^③ .*$/m)[1] || '';
yes(p3.length > 0 && out.indexOf('\n③ 沿路示意版') > out.indexOf('\n② 疊字用的'), 'AP18 ③ 沿路示意版的背景提示詞在 ② 後面（① ② 的切法不變）', out.slice(-200));
yes(p3.includes('Day 1 area: (合成港町), (合成運河), (合成溫泉旅館') && p3.includes('Day 2 area: (合成花田), (合成湖).') && p3.split('合成溫泉旅館').length - 1 === 1 && p3.includes('(合成青年旅館: a hotel or inn)'),
  'AP18 ③ 每天一區、照天數由上到下列景點與住宿（同一間只列一次、沒日期的列在最後）', p3.split('SCENES')[1]?.slice(0, 700));
const dp3 = buildArtPrompt({ trip, place: '合成道', spots: dupSpots, stays: [] }).split(/^③ .*$/m)[1] || '';
// v1.121.0：重遊的那幾天也有自己那一區（以前第 2 天整天沒列）：第一次寫全名，之後寫「again」＋第一次是哪天
const d3area = (n) => dp3.match(new RegExp(`Day ${n} area: ([^\\n]*)`))?.[1] || '';
yes(cnt(dp3, '(合成公園)') === 1 && cnt(dp3, '(合成鐘樓 / 合成鐘塔)') === 1 && d3area(2).includes('(合成鐘樓 / 合成鐘塔, again: the same place as on Day 1') && d3area(2).includes('(合成公園, again: the same place as on Day 1'),
  'AP18 ③ 同一個地點只列一次全名（跟 ① 同一套去重），重遊那天寫「again」', [1, 2, 3].map(d3area).join(' ／ '));
// 一整天都是重遊的地方（12-14 第 10、11 天就是這樣整天沒列）：第 3 天只回到第 1 天去過的港町
const rv3 = buildArtPrompt({ trip, place: '合成道', spots: [{ id: 'r1', day: 1, name: '合成港町' }, { id: 'r2', day: 2, name: '合成花田' }, { id: 'r3', day: 3, name: '合成港町' }], stays: [] }).split(/^③ .*$/m)[1] || '';
yes(/Day 3 area: \(合成港町, again: the same place as on Day 1/.test(rv3) && cnt(rv3, '(合成港町)') === 1, 'AP24 ③ 一整天都是重遊的地方，那天也有自己那一區（12-14 第 10、11 天整天沒列）', rv3.split('SCENES')[1]?.slice(0, 500));
yes(/It is NOT a real map/.test(p3) && /layout guide/.test(p3) && /about 4% of the picture's height \(about 60 pixels tall/.test(p3) && /Absolutely no text of any kind/.test(p3) && /No roads, paths/.test(p3),
  'AP19 ③ 寫明是示意圖、照版面示意圖留空、角色寫小（4%／60 像素的經驗值）、不准畫字和路', p3.slice(0, 300));
const dupOut = buildArtPrompt({ trip, place: '合成道', spots: dupSpots, stays: [] });
yes(dupOut.includes('同一個地點排在不同天的：3 個。') && out.includes('同一個地點排在不同天的：0 個。') && /路線交錯少用 ①、交錯多用 ③/.test(out),
  'AP20 開頭寫兩種版面怎麼挑，附一個事實：同一個地點排在不同天的有幾個', dupOut.slice(0, 300));

// AP21 v1.120.0（Yolin 12-14 09:30）：開頭寫照定案成品的框（不列時間、交通；虛線拉到編號圈）與依地區分群的點；門檻跟疊字工具同一個數字
const { GROUP_KM: libKm } = await import('./art-poster-lib.mjs');
yes(/連住同一間住宿的連續幾天合成一個框（框頭「第 a～b 天」＋日期區間，路上的編號圈寫「a-b」）；只列站名與住宿（不列時間、交通）/.test(out) && /用虛線拉到那天路上的編號圈/.test(out) && out.includes('照住宿合併後：2 個框（第 1～2 天、第 3 天）。'),
  'AP21 開頭寫行程框照定案成品、連住合併：只列站名與住宿、虛線拉到編號圈、合併後幾個框', out.slice(0, 500));
yes(out.includes(`彼此 ${GROUP_KM} 公里內的站併成一個點`) && /距離遠的站另成一個點/.test(out) && /點旁不標名字/.test(out) && GROUP_KM === 15 && libKm === GROUP_KM,
  'AP21 開頭寫依地區分群（15 公里、遠的另成一點、不標名字），門檻跟疊字工具同一個數字', JSON.stringify({ GROUP_KM, libKm }));

// 人名不放：buildArtPrompt 根本不收旅伴資料（參數只有行程、景點、住宿、時間），結構上帶不進去——不為它寫斷言（會恆真）
// 沒日期的行程：照景點的天數、寫明沒填
const nd = buildArtPrompt({ trip: { title: '合成', region: '' }, spots, stays: [] });
yes(nd.includes('沒有填日期（2 天）') && !/ in (January|February|March|April|May|June|July|August|September|October|November|December)/.test(nd), 'AP11 沒填日期：天數照景點、不寫月份季節', nd.slice(0, 300));

// ---------- v1.121.0（Yolin 12-14） ----------
// AP22 住宿跟景點同名（住的度假村也排成景點）：① ③ 都只畫一景，景點那一列寫明也是住的地方
const samePrompt = buildArtPrompt({ trip, place: '合成道', spots: [{ id: 's1', day: 1, name: '合成度假村' }, { id: 's2', day: 2, name: '合成湖' }], stays: [{ name: '合成度假村', checkIn: '2031-07-10', checkOut: '2031-07-12' }] });
const sp1 = samePrompt.split(/^① |^② /m)[1] || '', sp3 = samePrompt.split(/^③ .*$/m)[1] || '';
yes(cnt(sp1, '(合成度假村)') === 1 && /\(合成度假村\): [^\n]*also the hotel or inn of this trip/.test(sp1) && cnt(sp3, '合成度假村') === 1,
  'AP22 住宿跟景點同名：① ③ 都只畫一景，景點那一列寫「也是住的地方、畫大一點」', sp1.split('SCENES')[1]?.slice(0, 400));
// AP23 沒填住宿的晚上：開頭寫出來、複製時畫面提醒（文字由 artCopyToast 給 trip.js）；最後一天不算；沒填日期算不出來
const gapTrip = { ...trip, startDate: '2031-07-10', endDate: '2031-07-14' };
const gapStays = [{ name: '合成溫泉旅館', checkIn: '2031-07-10', checkOut: '2031-07-11' }, { name: '合成站前旅館', checkIn: '2031-07-12', checkOut: '2031-07-13' }];
const gapOut = buildArtPrompt({ trip: gapTrip, place: '合成道', spots, stays: gapStays });
yes(J(missingStayNights({ trip: gapTrip, spots, stays: gapStays })) === '[2,4]' && gapOut.includes('沒對到住宿的晚上：第 2、4 天（沒填住宿，或住宿沒填日期') && !out.includes('沒對到住宿的晚上'),
  'AP23 沒填住宿的晚上：第 2、4 天（第 5 天回家不算）寫在開頭；都填了就不寫', gapOut.slice(0, 700));
// 住宿有填、但沒填日期：排不進哪一晚，一樣點名（用詞寫「沒對到住宿」，不說成沒填）
const undOnly = { trip: gapTrip, spots, stays: [{ name: '合成青年旅館' }] };
yes(J(missingStayNights(undOnly)) === '[1,2,3,4]' && buildArtPrompt({ ...undOnly, place: '合成道' }).includes('沒對到住宿的晚上：第 1、2、3、4 天（沒填住宿，或住宿沒填日期'),
  'AP23 住宿有填但沒填日期：每一晚都點名，用詞是「沒對到住宿（沒填住宿，或住宿沒填日期）」', J(missingStayNights(undOnly)));
yes(J(missingStayNights({ trip: { title: '合成' }, spots, stays: [] })) === '[]' && J(missingStayNights({ trip, spots, stays })) === '[]', 'AP23 沒填日期算不出來就不提醒（開頭另寫「沒有填日期」）；都填了也不提醒');
yes(artCopyToast([2, 4]).includes('第 2、4 天晚上沒對到住宿（沒填住宿，或住宿沒填日期）') && artCopyToast([]) === '已複製。貼到討論串給 Claude，就會幫你生行程圖', 'AP23 複製後的提醒字：有缺就點名哪幾天、沒缺照舊', artCopyToast([2, 4]));
// AP25 資訊區與 ④：美食、天氣不是 App 資料（做圖時上網查、店名至少兩個來源、天氣往年平均並註明）；④ 吉祥物吃美食小圖（2×2、洋紅底、無字）
const p4 = out.split(/^④ .*$/m)[1] || '';
yes(/資訊區（當地美食、天氣提醒）的字不是 App 的資料：做圖時上網查/.test(out) && /店名至少兩個來源都有提到才放/.test(out) && /往年同月的平均、註明「往年 N 月平均」/.test(out),
  'AP25 開頭寫資訊區的規則：不是 App 資料、上網查、店名兩個來源、天氣往年平均並註明', out.slice(0, 900));
yes(p4.length > 0 && out.indexOf('\n④ 吉祥物吃美食') > out.indexOf('\n③ 沿路示意版') && /2×2 grid/.test(p4) && /pure magenta color #FF00FF/.test(p4) && /Absolutely no text of any kind/.test(p4) && /eating ONE local summer dish of \(合成道\)/.test(p4) && /〔Claude 補/.test(p4),
  'AP25 ④ 吉祥物吃美食小圖：在 ③ 後面、2×2、洋紅底、無字、季節與目的地照行程、吉祥物與菜留給 Claude 補', p4.slice(0, 300));

// ---------- AS：v1.122.0 精簡提示詞（App 現在複製的那一份；buildArtPromptSimple） ----------
// 合成的 11 天（形狀照 12-14 Yolin 給 ChatGPT 的那份：同一天兩站、連住、第 10 天沒住宿；日期與名稱全換成合成的，
// 那份帶具體日期與飯店，拿不準是不是真的要成行，照附錄 A 當個資、不進 repo）：星期要對、連住合併成一行
const hk = { title: '合成-十一天', startDate: '2031-01-12', endDate: '2031-01-22' };
const hkSpots = [[1, '合成機場'], [1, '合成甲館'], [2, '合成滑雪場'], [3, '合成乙館 Risonare'],
  [4, '合成動物園'], [5, '合成花田'], [6, '合成鐘樓'], [6, '合成運河'], [7, '合成公園'], [8, '合成市場'], [9, '合成湖'], [10, '合成湖'], [11, '合成機場']]
  .map(([day, name], i) => ({ id: 's' + i, day, name, legFrom: i ? 's' + (i - 1) : '', legMode: 'car' }));
const hkStays = [
  { name: '合成甲館 The Tower', checkIn: '2031-01-12', checkOut: '2031-01-15' },
  { name: '合成丙 Hotel', checkIn: '2031-01-15', checkOut: '2031-01-17' },
  { name: '合成丁飯店', checkIn: '2031-01-17', checkOut: '2031-01-19' },
  { name: '合成湖景 戊之風', checkIn: '2031-01-19', checkOut: '2031-01-21' },
];
const sp = buildArtPromptSimple({ trip: hk, place: '合成國', spots: hkSpots, stays: hkStays });
const spLines = sp.split('\n');
yes(sp.startsWith(SIMPLE_OPENING) && spLines.includes('標題：合成-十一天') && spLines.includes('目的地：合成國') && spLines.includes('日期：2031-01-12 ～ 2031-01-22（11 天）'),
  'AS01 開頭一句、標題、目的地、日期（11 天）', sp.slice(0, 200));
const want = ['第 1 天 1/12（日）：合成機場、合成甲館', '第 2 天 1/13（一）：合成滑雪場', '第 3 天 1/14（二）：合成乙館 Risonare',
  '第 4 天 1/15（三）：合成動物園', '第 5 天 1/16（四）：合成花田', '第 6 天 1/17（五）：合成鐘樓、合成運河', '第 7 天 1/18（六）：合成公園', '第 8 天 1/19（日）：合成市場',
  '第 9 天 1/20（一）：合成湖', '第 10 天 1/21（二）：合成湖', '第 11 天 1/22（三）：合成機場'];
// 12-14 poster17 甲：寫成「第 1 天 1/16（日）：甲、乙」，codex 把冒號照抄進框頭 → 改成天數一行、地點一站一行（・開頭）
const wantBlock = want.map((w) => { const [h, l] = w.split('：'); return h + '\n' + l.split('、').map((n) => '・' + n).join('\n'); }).join('\n');
yes(sp.includes('\n\n' + wantBlock + '\n\n') && spLines.filter((l) => /^第 \d+ 天/.test(l)).length === 11 && !/^第 \d+ 天.*：/m.test(sp), 'AS02 每天：日期＋正確的星期一行、地點一站一行（照順序、逐字、框頭不帶冒號）',
  sp.slice(0, 600));
yes(mdw('2028-02-29') === '2/29（二）' && mdw('2031-05-20') === '5/20（二）' && mdw('2030-12-31') === '12/31（二）', 'AS02 星期對照（閏日、跨年；用 UTC 算，不看手機時區）', mdw('2028-02-29'));
const lodgeAt = spLines.indexOf('住宿安排：');
yes(lodgeAt > 0 && J(spLines.slice(lodgeAt + 1, lodgeAt + 5)) === J(['1/12 ～ 1/14（共3晚）合成甲館 The Tower', '1/15 ～ 1/16（共2晚）合成丙 Hotel',
  '1/17 ～ 1/18（共2晚）合成丁飯店', '1/19 ～ 1/20（共2晚）合成湖景 戊之風']) && spLines[lodgeAt + 5] === '',
  'AS03 住宿安排：連住同一間一行（入住那晚～最後一晚、共 N 晚），照時間排', J(spLines.slice(lodgeAt, lodgeAt + 6)));
yes(!/\d{1,2}:\d{2}/.test(sp) && !/搭車|走路|鐵路|從上一站/.test(sp) && !/TripQuest 行程圖委託|Absolutely no text/.test(sp),
  'AS04 不帶時間、交通方式，也不帶疊字流程的 ①②③④', sp.match(/\d{1,2}:\d{2}|搭車|從上一站/)?.[0]);
const tm = buildArtPromptSimple({ trip, place: '合成道', spots, stays });
yes(!tm.includes('14:30') && tm.includes('第 1 天 7/10（四）\n・合成港町\n・合成運河\n') && tm.includes('（日期沒填）合成青年旅館') && tm.includes('（不在行程日期內）合成機場旅館（2031-08-01～2031-08-02）')
  && tm.includes('7/10 ～ 7/11（共2晚）合成溫泉旅館'), 'AS05 原本那份合成行程：有時間也不寫；沒填日期、日期不在行程裡的住宿照實列出', tm);
yes(SIMPLE_RULES.every((r) => spLines.includes(r)) && /由上往下/.test(sp) && /不要由下往上/.test(sp) && /繁體中文/.test(sp) && /當地美食/.test(sp) && /示意即可/.test(sp) && /七隻吉祥物每隻都要出現/.test(sp) && /同一隻不要重複/.test(sp),
  'AS06 結尾的要求：繁中逐字、星期照寫、小框由上往下、底部吃當地美食、地圖示意即可、七隻都要出現不重複', SIMPLE_RULES.join(' / '));
// v1.128.0：這段是貼給 Claude 的，貼的人沒有附圖——整份不能出現「附圖」，開頭要寫明照哪一份流程、圖在哪兩個資料夾、是哪幾個檔
yes(!sp.includes('附圖') && !tm.includes('附圖') && spLines[0].includes('docs/ART_行程海報生圖流程.md 第 0.6 節') && spLines[0].includes('art-inbox/ref/') && spLines[0].includes('docs/art-ref/')
  && ['style_ref_1214.jpg', 'mascots_poses_A_1214.jpg', 'mascots_poses_B_1214.jpg', 'mascots6_front_sheet.png', 'mascot7_feifei_sheet.jpg'].every((f) => spLines[0].includes(f)),
  'AS08 開頭不寫「附圖」：寫明照哪一份流程、樣式範例與吉祥物圖各在哪個資料夾、是哪幾個檔', spLines[0]);
// 開頭點名的吉祥物檔真的在 repo 裡（檔名改了、這句沒跟上就會紅）
{
  const { existsSync } = await import('node:fs');
  const named = spLines[0].match(/mascot[\w]*\.(?:jpg|png)/g) || [];
  yes(named.length === 4 && named.every((f) => existsSync(new URL('../docs/art-ref/' + f, import.meta.url))) && existsSync(new URL('../docs/ART_行程海報生圖流程.md', import.meta.url)),
    'AS09 開頭點名的四個吉祥物檔與流程文件，repo 裡真的有', J(named));
}
const nd2 = buildArtPromptSimple({ trip: { title: '合成' }, spots: [{ id: 'x', day: 2, name: '合成乙' }], stays: [] });
yes(nd2.includes('日期：沒有填日期（2 天）') && nd2.includes('第 1 天\n（沒有排景點）') && nd2.includes('第 2 天\n・合成乙') && !nd2.includes('住宿安排：') && !/（[日一二三四五六]）/.test(nd2),
  'AS07 沒填日期：不寫日期與星期、沒排的那天照實寫、沒住宿就沒有住宿安排', nd2);
const split = buildArtPromptSimple({ trip: { title: '合成', startDate: '2031-07-10', endDate: '2031-07-13' }, spots: [],
  stays: [{ name: '合成甲館', checkIn: '2031-07-10', checkOut: '2031-07-11' }, { name: '合成乙館', checkIn: '2031-07-11', checkOut: '2031-07-12' }, { name: '合成甲館', checkIn: '2031-07-12', checkOut: '2031-07-13' }] });
// 第二份：中間那晚沒住宿（不是換一間）——同一間前後兩段也要分開
const gapStay = buildArtPromptSimple({ trip: { title: '合成', startDate: '2031-07-10', endDate: '2031-07-13' }, spots: [],
  stays: [{ name: '合成甲館', checkIn: '2031-07-10', checkOut: '2031-07-11' }, { name: '合成甲館', checkIn: '2031-07-12', checkOut: '2031-07-13' }] });
yes(split.includes('7/10（共1晚）合成甲館\n7/11（共1晚）合成乙館\n7/12（共1晚）合成甲館') && gapStay.includes('7/10（共1晚）合成甲館\n7/12（共1晚）合成甲館'),
  'AS08 同一間不連續住：分成兩行（不併成 7/10～7/12）；只住一晚不寫「～」', split + '\n' + gapStay);
const dupDay = buildArtPromptSimple({ trip: { title: '合成', startDate: '2031-07-10', endDate: '2031-07-10' },
  spots: [{ id: 'p', day: 1, name: '合成市場' }, { id: 'q', day: 1, name: '合成塔' }, { id: 'r', day: 1, name: '合成市場' }], stays: [] });
yes(dupDay.includes('第 1 天 7/10（四）\n・合成市場\n・合成塔\n\n'), 'AS09 同一天去兩次同一個地方：只列一次（不同天照樣各列，見 AS02 第 9、10 天）', dupDay);

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
