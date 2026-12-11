// 「複製行程圖提示詞」的內容（npm run artprompttest；js/artprompt.js；ART_行程海報生圖流程 第 1.0 節）
// 純函式、秒級、不開瀏覽器。從畫面按下去的那一條在 gmaptest 的 GM17。
// 輸出：每項一行，行首 ✓／✗，訊息開頭是固定編號（AP01…）給突變的 expect 當錨點；最後一行「N 項通過…」。
import { buildArtPrompt, seasonOf } from '../js/artprompt.js';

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
yes(p2.includes('標題：合成夏日小旅行') && p2.includes('目的地：合成道') && p1.includes('map of (合成道)'), 'AP09 標題；目的地用呼叫端給的名字（行程沒存 region）', p1.slice(0, 120));
yes(p2.includes('住宿（不在行程日期內）：合成機場旅館（2031-08-01～2031-08-02）'), 'AP12 ② 日期不在行程裡的住宿照實列出、不默默丟掉');
// 人名不放：buildArtPrompt 根本不收旅伴資料（參數只有行程、景點、住宿、時間），結構上帶不進去——不為它寫斷言（會恆真）
// 沒日期的行程：照景點的天數、寫明沒填
const nd = buildArtPrompt({ trip: { title: '合成', region: '' }, spots, stays: [] });
yes(nd.includes('沒有填日期（2 天）') && !/ in (January|February|March|April|May|June|July|August|September|October|November|December)/.test(nd), 'AP11 沒填日期：天數照景點、不寫月份季節', nd.slice(0, 300));

console.log(`\n${pass} 項通過，${fail} 項失敗`);
process.exit(fail ? 1 : 0);
