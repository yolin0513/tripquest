// 「複製行程圖提示詞」的內容（npm run artprompttest；js/artprompt.js；ART_行程海報生圖流程 第 1.0 節）
// 純函式、秒級、不開瀏覽器。從畫面按下去的那一條在 gmaptest 的 GM17。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（AP01…）給突變的 expect 當錨點；最後一行「N 項通過…」。
import { buildArtPrompt, seasonOf, GROUP_KM } from '../js/artprompt.js';

let pass = 0, fail = 0;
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
yes(/together big enough for 3 day boxes/.test(out) && /the cards go only in the empty areas/.test(out), 'AP16 空白區要裝得下的框數＝天數', out.split('LAYOUT')[1]?.slice(0, 600));
// AP17 有景點自己的座標才附經緯度範圍；只有 Google 地點（座標不在記錄裡）就不附
yes(tallP.includes('roughly latitude 42.0° to 45.0°, longitude 141.0° to 141.5°') && !noP.includes('roughly latitude'),
  'AP17 經緯度範圍只從記錄裡的座標算（Google 的座標不用）', tallP.slice(0, 500));
yes(p2.includes('住宿（不在行程日期內）：合成機場旅館（2031-08-01～2031-08-02）'), 'AP12 ② 日期不在行程裡的住宿照實列出、不默默丟掉');
// ---------- v1.117.0：兩種版面都給（Yolin 12-12 16:56）：③ 沿路示意版放在 ② 後面，① ② 不變 ----------
const p3 = out.split(/^③ .*$/m)[1] || '';
yes(p3.length > 0 && out.indexOf('\n③ 沿路示意版') > out.indexOf('\n② 疊字用的'), 'AP18 ③ 沿路示意版的背景提示詞在 ② 後面（① ② 的切法不變）', out.slice(-200));
yes(p3.includes('Day 1 area: (合成港町), (合成運河), (合成溫泉旅館') && p3.includes('Day 2 area: (合成花田), (合成湖).') && p3.split('合成溫泉旅館').length - 1 === 1 && p3.includes('(合成青年旅館: a hotel or inn)'),
  'AP18 ③ 每天一區、照天數由上到下列景點與住宿（同一間只列一次、沒日期的列在最後）', p3.split('SCENES')[1]?.slice(0, 700));
const dp3 = buildArtPrompt({ trip, place: '合成道', spots: dupSpots, stays: [] }).split(/^③ .*$/m)[1] || '';
yes(dp3.split('合成公園').length - 1 === 1 && dp3.includes('(合成鐘樓 / 合成鐘塔)'), 'AP18 ③ 同一個地點只列一次（跟 ① 同一套去重）', dp3.split('SCENES')[1]?.slice(0, 500));
yes(/It is NOT a real map/.test(p3) && /layout guide/.test(p3) && /about 4% of the picture's height \(about 60 pixels tall/.test(p3) && /Absolutely no text of any kind/.test(p3) && /No roads, paths/.test(p3),
  'AP19 ③ 寫明是示意圖、照版面示意圖留空、角色寫小（4%／60 像素的經驗值）、不准畫字和路', p3.slice(0, 300));
const dupOut = buildArtPrompt({ trip, place: '合成道', spots: dupSpots, stays: [] });
yes(dupOut.includes('同一個地點排在不同天的：3 個。') && out.includes('同一個地點排在不同天的：0 個。') && /路線交錯少用 ①、交錯多用 ③/.test(out),
  'AP20 開頭寫兩種版面怎麼挑，附一個事實：同一個地點排在不同天的有幾個', dupOut.slice(0, 300));

// AP21 v1.120.0（Yolin 12-14 09:30）：開頭寫照定案成品的框（不列時間、交通；虛線拉到編號圈）與依地區分群的點；門檻跟疊字工具同一個數字
const { GROUP_KM: libKm } = await import('./art-poster-lib.mjs');
yes(/每天一個框、只列站名與住宿（不列時間、交通）/.test(out) && /用虛線拉到那天路上的編號圈/.test(out), 'AP21 開頭寫行程框照定案成品：只列站名與住宿、虛線拉到編號圈', out.slice(0, 400));
yes(out.includes(`彼此 ${GROUP_KM} 公里內的站併成一個點`) && /距離遠的站另成一個點/.test(out) && /點旁不標名字/.test(out) && GROUP_KM === 15 && libKm === GROUP_KM,
  'AP21 開頭寫依地區分群（15 公里、遠的另成一點、不標名字），門檻跟疊字工具同一個數字', JSON.stringify({ GROUP_KM, libKm }));

// 人名不放：buildArtPrompt 根本不收旅伴資料（參數只有行程、景點、住宿、時間），結構上帶不進去——不為它寫斷言（會恆真）
// 沒日期的行程：照景點的天數、寫明沒填
const nd = buildArtPrompt({ trip: { title: '合成', region: '' }, spots, stays: [] });
yes(nd.includes('沒有填日期（2 天）') && !/ in (January|February|March|April|May|June|July|August|September|October|November|December)/.test(nd), 'AP11 沒填日期：天數照景點、不寫月份季節', nd.slice(0, 300));

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
