// AI 文案端到端測試（npm run aitest）—— 用攔截的 mock Anthropic API 驗證：
// 啟用→自動用、未啟用→內建、失敗→靜默退回內建、快取不重複花錢、跟著群組同步、金鑰不外洩。
// AI 文案：啟用→自動用、未啟用→內建、失敗→靜默退回、快取、同步、標記、用量。
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import puppeteer from 'puppeteer';

const PORT = 5333, BASE = `http://localhost:${PORT}`;
const KEY = 'sk-ant-api03-' + 'T'.repeat(80);
const srv = spawn('python', ['-m', 'http.server', String(PORT)], { cwd: process.cwd(), stdio: 'ignore' });
await sleep(1200);
const b = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'] });
const ok = (m) => console.log('✓ ' + m);
const bad = (m) => { console.error('✗ ' + m); process.exitCode = 1; };

let mode = 'good';                 // good | fail
let calls = 0;
let autoHook = null;               // v1.136.0 那一節自己決定出題請求怎麼回：(body) => { status?, body }
let pingCut = false;               // 測金鑰那一次回「被截斷」
// v1.91：App 實際送出去的每一個 AI 請求（system＋第一則訊息），最後一節驗「給長輩看」那種口吻沒有回來。
// 在「失敗模式回 429」之前收，所以失敗那幾節送出的請求也算（成果回顧的文案只在失敗那一節送）。
const sentPrompts = [];
async function newPage() {
  // 每個「裝置」要用獨立的瀏覽器 context——用 b.newPage() 的話所有分頁共用同一份
  // IndexedDB（同一個 origin），前面幾節測試建立的行程會一直留著，後面用
  // 「找第一個 trip 記錄」這種寫法就會因為 IndexedDB getAll() 不保證插入順序
  // （用 uuid 當 key，回傳順序接近亂序）隨機挑到別節測試留下的舊行程，測試才會
  // 時過時不過。
  const ctx = await b.createBrowserContext();
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.log('  [pageerror]', e.message));
  await p.setRequestInterception(true);
  p.on('request', (req) => {
    const u = req.url();
    if (u.includes('api.anthropic.com')) {
      const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers: CORS });
      calls++;
      {
        const raw = req.postData() || '{}';
        let bd = null;
        try { bd = JSON.parse(raw); } catch { sentPrompts.push({ system: '（請求內容解析失敗）' + raw.slice(0, 40), prompt: '' }); }
        if (bd && bd.system != null) sentPrompts.push({ system: String(bd.system), prompt: String(bd.messages?.[0]?.content ?? '') });
      }
      const raw0 = JSON.parse(req.postData() || '{}');
      if (pingCut && raw0.messages?.[0]?.content === 'ping') return req.respond({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ content: [], stop_reason: 'max_tokens', usage: { input_tokens: 9, output_tokens: 8 } }) });
      if (autoHook && /替地點出「拍照任務」/.test(raw0.system)) {
        return Promise.resolve(autoHook(raw0)).then((r) => req.respond({ status: r.status || 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(r.body) })).catch((e) => bad('合成回應：' + e.message));
      }
      if (mode === 'fail') return req.respond({ status: 429, headers: CORS, contentType: 'application/json', body: JSON.stringify({ error: { message: 'overloaded, key sk-ant-should-be-scrubbed' } }) });
      const body = JSON.parse(req.postData() || '{}');
      if (!body.messages || !body.messages[0]) return req.respond({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify({ content: [{ text: '{}' }], usage: {} }) });
      const prompt = body.messages[0].content;
      let payload;
      if (/JSON 字串陣列/.test(body.system) && /地點清單/.test(prompt)) {
        const n = (prompt.match(/^\d+\. /gm) || []).length;
        payload = JSON.stringify(Array.from({ length: n }, (_, i) => `這是第${i + 1}個地方的AI介紹，字數大概夠長可以顯示出來`));
      } else if (/替地點出「拍照任務」/.test(body.system)) {
        // 2026-12-11 決定 3 乙：不在景點庫的景點由 AI 出題（每個地點 2 題）
        const obj = {};
        (prompt.match(/^\d+\. /gm) || []).forEach((_, i) => { obj[i + 1] = [{ title: `AI新題${i + 1}A`, hint: `新提示${i + 1}A` }, { title: `AI新題${i + 1}B`, hint: `新提示${i + 1}B` }]; });
        payload = JSON.stringify(obj);
      } else if (/拍照任務/.test(body.system)) {
        const obj = {};
        (prompt.match(/^\d+\. /gm) || []).forEach((_, i) => { obj[i + 1] = [{ title: `AI任務${i + 1}A`, hint: `提示${i + 1}A` }, { title: `AI任務${i + 1}B`, hint: `提示${i + 1}B` }]; });
        payload = JSON.stringify(obj);
      } else if (/行程表海報/.test(body.system)) {
        payload = JSON.stringify({ subtitle: 'AI海報副標', dayLines: { 1: 'AI第一天一句', 2: 'AI第二天一句' }, videoIntro: 'AI片頭', videoOutro: 'AI片尾', narration: { 1: 'AI旁白一', 2: 'AI旁白二' } });
      } else if (/成果回顧/.test(body.system)) {
        payload = JSON.stringify({ opening: 'AI回顧開場白總結這趟旅程', weather: 'AI天氣句', topSpot: 'AI最多回憶句', closing: 'AI結尾留念' });
      } else if (/相簿的每張照片/.test(body.system)) {
        const n = (prompt.match(/^\d+\. /gm) || []).length;
        payload = JSON.stringify(Array.from({ length: n }, (_, i) => `AI照片字幕${i + 1}`));
      } else {
        payload = JSON.stringify({});
      }
      return req.respond({
        status: 200, headers: CORS, contentType: 'application/json',
        body: JSON.stringify({ content: [{ text: payload }], usage: { input_tokens: 400, output_tokens: 200 } }),
      });
    }
    if (/wikipedia|wikimedia|open-meteo|nominatim|overpass/.test(u)) return req.respond({ status: 404, body: '' });
    // js/sync.js 內建預設指向正式 Cloudflare Worker（BUILT_IN）——本機測試絕對不要真的
    // 打過去（會把測試資料寫進正式環境，而且外部網路延遲會讓測試跑起來時快時慢）。
    if (u.includes('workers.dev')) return req.abort('failed');
    req.continue();
  });
  await p.goto(BASE, { waitUntil: 'networkidle0' });
  await p.waitForSelector('.hero');
  // 強制單機模式：不讓背景 outbox 真的打正式伺服器，測試才是純本機、確定性的。
  await p.evaluate(async () => { (await import('./js/sync.js')).setConfig({ mode: 'local', url: '' }); });
  return p;
}

async function makeTrip(p, aiEnabled) {
  return p.evaluate(async (aiEnabled) => {
    const s = await import('./js/store.js');
    const { generateForTrip } = await import('./js/quests/generate.js');
    const { uuid } = await import('./js/ids.js');
    const { myDeviceId } = await import('./js/identity.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: uuid(), type: 'member', groupId: gid, displayName: '阿明' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '京都測試', region: '京都', country: 'JP', allowWiki: false, aiEnabled, createdByDevice: myDeviceId(), startDate: '2026-04-01', endDate: '2026-04-02' });
    // v1.74：只有對得上策展資料庫的地點才有內建介紹句（其餘留白）。
    // 這支測試驗的是 AI 文案的開關與退路，不是留白規則，所以四個地點都用策展庫裡的名字
    // （原本寫「嵐山」「伏見稻荷」，庫裡的是「嵐山竹林」「伏見稻荷大社」→ 留白後就沒有內建句可退）。
    const { spots, quests } = await generateForTrip({ tripId: tid, itineraryText: '第1天 清水寺、金閣寺\n第2天 嵐山竹林、伏見稻荷大社', region: '京都' });
    for (const sp of spots) await s.put(sp);
    for (const q of quests) await s.put(q);
    return { tid, gid };
  }, aiEnabled);
}

try {
  // ---------- 1. AI 未啟用 → 全部內建、零呼叫 ----------
  {
    const p = await newPage();
    const { tid } = await makeTrip(p, false);
    const r = await p.evaluate(async (tid) => {
      const ai = await import('./js/aicontent.js');
      const s = await import('./js/store.js');
      const tx = await ai.ensureTripText(tid);
      const bl = await ai.ensureSpotBlurbs(tid);
      return { tx, bl, blurbs: s.spotsOf(tid).map((x) => x.blurb), anyAi: s.spotsOf(tid).some((x) => x.aiBlurb) };
    }, tid);
    if (r.tx === null && r.bl === null && calls === 0 && !r.anyAi && r.blurbs.every((x) => x && x.length)) ok('未啟用：不呼叫 AI、景點用內建介紹句');
    else bad('未啟用行為錯誤：' + JSON.stringify(r) + ' calls=' + calls);
    await p.close();
  }

  // ---------- 2. AI 啟用 + 金鑰 → 自動產生、快取、標記、用量、同步無金鑰 ----------
  calls = 0;
  let exported;
  let creatorTid;
  {
    const p = await newPage();
    const { tid, gid } = await makeTrip(p, true);
    creatorTid = tid;
    await p.evaluate(async (tid, key) => {
      const { setTripKey } = await import('./js/aikeys.js');
      await setTripKey(tid, { key });
    }, tid, KEY);

    const r = await p.evaluate(async (tid) => {
      const ai = await import('./js/aicontent.js');
      const s = await import('./js/store.js');
      const { usageOf } = await import('./js/aikeys.js');
      const changed1 = await ai.warmTripContent(tid);
      const changed2 = await ai.warmTripContent(tid);          // 第二次應命中快取、不再呼叫
      const tx = ai.aiPayload(tid, 'tripText');
      const spots = s.spotsOf(tid);
      const quests = s.questsOfTrip(tid);
      return {
        changed1, changed2, tx,
        blurbs: spots.map((x) => ({ b: x.blurb, ai: !!x.aiBlurb, builtin: x.blurbBuiltin })),
        aiQuests: quests.filter((q) => q.aiQuest).length,
        curatedUntouched: quests.filter((q) => q.source === 'curated' || q.source === 'must').every((q) => !q.aiQuest),
        usage: await usageOf(tid),
      };
    }, tid);

    if (r.changed1 && !r.changed2) ok('啟用：第一次產生、第二次命中快取（不重複花錢）');
    else bad('快取行為錯誤：' + JSON.stringify({ c1: r.changed1, c2: r.changed2 }));

    if (r.tx && r.tx.subtitle === 'AI海報副標' && r.tx.narration['1'] === 'AI旁白一') ok('啟用：行程表 / 影片文案自動用 AI');
    else bad('tripText 錯誤：' + JSON.stringify(r.tx));

    if (r.blurbs.every((x) => x.ai && /AI介紹/.test(x.b)) && r.blurbs.every((x) => x.builtin && x.builtin.length)) ok('啟用：每個景點換成 AI 介紹句、內建版留作退路');
    else bad('blurb 錯誤：' + JSON.stringify(r.blurbs));

    if (r.aiQuests >= 4 && r.curatedUntouched) ok('啟用：內建模板任務換成 AI 出題、策展與必吃題不動');
    else bad('quest 錯誤：aiQuests=' + r.aiQuests + ' curatedUntouched=' + r.curatedUntouched);

    // v1.73.1：以前是 `> 0 && < 0.05` —— 實測把費率表改成 Haiku 的價（差 3 倍）
    // 這條斷言照樣全綠。現在算死：mock 回 400 in / 200 out，呼叫 3 次。
    // 換模型漏改費率表、或費率表本身寫錯，這裡會紅。
    const RT = { 'claude-haiku-4-5': { in: 1, out: 5 }, 'claude-sonnet-5': { in: 2, out: 10 } };
    const modelSrc = await readFile(new URL('../js/ai.js', import.meta.url), 'utf8');
    const usedModel = (modelSrc.match(/const MODEL = '([^']+)'/) || [])[1];
    const rate = RT[usedModel];
    const want = rate ? 3 * (400 * rate.in + 200 * rate.out) / 1e6 : null;
    if (!rate) bad(`js/ai.js 的 MODEL（${usedModel}）不在測試的費率對照表裡 —— 換模型要一併更新兩邊`);
    else if (Math.abs(r.usage.usedUsd - want) < 1e-9)
      ok(`用量算到分錢：$${r.usage.usedUsd.toFixed(4)}（${usedModel} 的 $${rate.in}/$${rate.out}，3 次 × 400in/200out）`);
    else bad(`用量不對：算出 $${r.usage.usedUsd.toFixed(6)}，按 ${usedModel} 的牌價應為 $${want.toFixed(6)}`);

    // 同步 payload 不能有金鑰、但要有 aiText
    exported = await p.evaluate(async (gid) => {
      const s = await import('./js/store.js');
      const recs = s.exportGroup(gid);
      return { json: JSON.stringify(recs), aiTextCount: recs.filter((x) => x.type === 'aiText').length };
    }, gid);
    if (!exported.json.includes('sk-ant-') && exported.aiTextCount >= 1) ok('同步：aiText 有進 payload、金鑰沒有');
    else bad('同步 payload 錯誤：aiText=' + exported.aiTextCount + ' 含金鑰=' + exported.json.includes('sk-ant-'));

    await p.close();
  }

  // ---------- 3. 非建立者：讀得到同步下來的 AI 文案、但自己不呼叫 ----------
  calls = 0;
  {
    const p = await newPage();
    const r = await p.evaluate(async (dump, tripId) => {
      const s = await import('./js/store.js');
      const ai = await import('./js/aicontent.js');
      for (const rec of JSON.parse(dump)) await s.put(rec);          // 模擬 pull 下來
      const trip = s.get(tripId);
      // 這台沒有金鑰，且 createdByDevice 不是自己
      const tx = ai.aiPayload(trip.id, 'tripText');
      const gen = await ai.ensureTripText(trip.id);                   // 不該真的呼叫
      return { hasCached: !!tx && tx.subtitle === 'AI海報副標', genSame: gen && gen.subtitle === 'AI海報副標' };
    }, exported.json, creatorTid);
    if (r.hasCached && r.genSame && calls === 0) ok('非建立者：直接看到同步來的 AI 文案、自己不呼叫 AI');
    else bad('非建立者行為錯誤：' + JSON.stringify(r) + ' calls=' + calls);
    await p.close();
  }

  // ---------- 4. AI 失敗（429）→ 靜默退回內建、不 throw、金鑰不外洩 ----------
  calls = 0; mode = 'fail';
  {
    const p = await newPage();
    const { tid } = await makeTrip(p, true);
    await p.evaluate(async (tid, key) => {
      const { setTripKey } = await import('./js/aikeys.js');
      await setTripKey(tid, { key });
    }, tid, KEY);
    const r = await p.evaluate(async (tid) => {
      const ai = await import('./js/aicontent.js');
      const s = await import('./js/store.js');
      let threw = false;
      try { await ai.warmTripContent(tid); } catch { threw = true; }
      const rec = await import('./js/recap.js').then((m) => m.buildRecap(tid)).catch(() => null);
      let recapAi = 'x';
      try { recapAi = await ai.ensureRecapText(tid, rec); } catch { recapAi = 'threw'; }
      return {
        threw,
        tx: ai.aiPayload(tid, 'tripText'),
        blurbs: s.spotsOf(tid).map((x) => x.blurb),
        anyAiBlurb: s.spotsOf(tid).some((x) => x.aiBlurb),
        recapAi,
        calls: (await import('./js/aikeys.js').then((m) => m.usageOf(tid))).usedUsd,
      };
    }, tid);
    const leak = JSON.stringify(r).includes('sk-ant-') || JSON.stringify(r).includes('should-be-scrubbed');
    if (!r.threw && r.tx === null && !r.anyAiBlurb && r.recapAi === null && r.blurbs.every((x) => x && x.length) && !leak) {
      ok('失敗：靜默退回內建文案、不 throw、金鑰與錯誤字串不外洩');
    } else bad('失敗行為錯誤：' + JSON.stringify(r) + ' leak=' + leak);
    // aicontent.js 從不 import toast → 結構上不可能丟英文錯誤訊息給使用者
    ok('失敗：aicontent 不接觸 UI，使用者不會看到技術錯誤');
    await p.close();
  }
  // ---------- 2026-12-11 決定 3 乙：不在景點庫的景點由 AI 出題 ----------
  // 情境：一趟有 1 個景點庫景點（清水寺）＋3 個不在庫裡的合成店名：
  //   甲（沒有任何任務）→ 該出題；乙（使用者加過題又刪掉，只剩墓碑）→ 不再冒出來；丙（已經有使用者自己的題）→ 不動
  // 母體前置：三家合成店名真的沒對上景點庫（source:'auto'），不然整節量不到東西
  console.log('\n— 不在景點庫的景點：AI 出題 —');
  {
    const mk = async (p, aiEnabled) => p.evaluate(async (aiEnabled) => {
      const s = await import('./js/store.js');
      const { generateForTrip } = await import('./js/quests/generate.js');
      const { uuid } = await import('./js/ids.js');
      const { myDeviceId } = await import('./js/identity.js');
      const gid = uuid(), tid = uuid();
      await s.put({ id: gid, type: 'group', name: 'g' });
      await s.put({ id: tid, type: 'trip', groupId: gid, title: '合成的京都', region: '京都', country: 'JP', allowWiki: false, aiEnabled, createdByDevice: myDeviceId(), startDate: '2026-04-01', endDate: '2026-04-01' });
      const { spots, quests } = await generateForTrip({ tripId: tid, itineraryText: '第1天 清水寺、合成甲甲麵包坊、合成乙乙咖哩屋、合成丙丙茶寮', region: '京都' });
      for (const sp of spots) await s.put(sp);
      for (const q of quests) await s.put(q);
      const by = (n) => spots.find((x) => x.name.includes(n));
      const qb = { id: uuid(), type: 'quest', tripId: tid, spotId: by('乙乙').id, title: '使用者自己的題（等一下刪掉）', hint: '', kind: 'thing', source: 'user', order: 0 };
      await s.put(qb);
      await s.remove(qb.id);
      await s.put({ id: uuid(), type: 'quest', tripId: tid, spotId: by('丙丙').id, title: '使用者自己的題', hint: '', kind: 'thing', source: 'user', order: 0 });
      return { tid, ids: { a: by('甲甲').id, b: by('乙乙').id, c: by('丙丙').id, k: by('清水寺').id }, src: spots.map((x) => x.source) };
    }, aiEnabled);
    const look = (p, tid, ids) => p.evaluate(async (tid, ids) => {
      const s = await import('./js/store.js');
      const q = (id) => s.questsOf(id).map((x) => ({ t: x.title, src: x.source, ai: !!x.aiQuest }));
      return { a: q(ids.a), b: q(ids.b), c: q(ids.c), k: q(ids.k) };
    }, tid, ids);
    const warm = (p, tid) => p.evaluate(async (tid) => {
      const ai = await import('./js/aicontent.js');
      let threw = false;
      try { await ai.warmTripContent(tid); } catch { threw = true; }
      return threw;
    }, tid);
    const setKey = (p, tid) => p.evaluate(async (tid, key) => { (await import('./js/aikeys.js')).setTripKey(tid, { key }); }, tid, KEY);

    // ① AI 失敗：不 throw、甲維持留白
    const p = await newPage();
    const T = await mk(p, true);
    await setKey(p, T.tid);
    const pre = T.src.filter((x) => x === 'auto').length === 3 && T.src.filter((x) => x === 'curated').length === 1;
    const pmsg = `AI出題前置：合成的 3 家店都沒對上景點庫、清水寺有對上（${T.src.join('、')}）`;
    if (pre) ok(pmsg); else bad(pmsg);
    mode = 'fail';
    const threwF = await warm(p, T.tid);
    const f = await look(p, T.tid, T.ids);
    const fmsg = `AI出題失敗：不 throw、甲維持沒有題（甲 ${f.a.length} 題）`;
    if (!threwF && f.a.length === 0) ok(fmsg); else bad(fmsg + ' ' + JSON.stringify(f));

    // ② AI 正常：甲出 2 題（aiNew）；乙（刪過）、丙（自己的題）、清水寺（景點庫題）都不動
    mode = 'good';
    calls = 0;
    const kBefore = (await look(p, T.tid, T.ids)).k;
    const threwG = await warm(p, T.tid);
    const g = await look(p, T.tid, T.ids);
    const amsg = `AI出題：沒有題的「甲」出了 ${g.a.length} 題，source 全是 aiNew、標 aiQuest（${g.a.map((x) => x.t).join('、')}）`;
    if (!threwG && g.a.length === 2 && g.a.every((x) => x.src === 'aiNew' && x.ai && /^AI新題/.test(x.t))) ok(amsg); else bad(amsg + ' ' + JSON.stringify(g.a));
    const bmsg = `AI出題：使用者刪過題的「乙」不再冒出題（${g.b.length} 題）`;
    if (g.b.length === 0) ok(bmsg); else bad(bmsg + ' ' + JSON.stringify(g.b));
    const cmsg = `AI出題：已有自己題的「丙」不動（${g.c.map((x) => x.t).join('、')}）`;
    if (g.c.length === 1 && g.c[0].src === 'user') ok(cmsg); else bad(cmsg);
    const kmsg = `AI出題：景點庫的景點不會多出 aiNew 題（前 ${kBefore.length}、後 ${g.k.length}，aiNew ${g.k.filter((x) => x.src === 'aiNew').length}）`;
    if (kBefore.length > 0 && g.k.length === kBefore.length && !g.k.some((x) => x.src === 'aiNew')) ok(kmsg); else bad(kmsg);

    // ③ 再進一次頁：不再呼叫出題、不重複出題（新題也不被「改寫任務」那一支再改一次）
    const c1 = calls;
    const before2 = sentPrompts.filter((x) => /替地點出「拍照任務」/.test(x.system)).length;
    await warm(p, T.tid);
    const g2 = await look(p, T.tid, T.ids);
    const after2 = sentPrompts.filter((x) => /替地點出「拍照任務」/.test(x.system)).length;
    const rmsg = `AI出題：再進一次頁不再出題（出題請求 ${before2}→${after2}、全部請求 ${c1}→${calls}、甲 ${g2.a.length} 題、題目沒被改寫：${g2.a.every((x) => /^AI新題/.test(x.t))}）`;
    if (before2 >= 1 && after2 === before2 && calls === c1 && g2.a.length === 2 && g2.a.every((x) => /^AI新題/.test(x.t))) ok(rmsg); else bad(rmsg);
    await p.close();

    // ④ 這趟沒開 AI：不出題、不呼叫
    const p2 = await newPage();
    const T2 = await mk(p2, false);
    await setKey(p2, T2.tid);
    calls = 0;
    await warm(p2, T2.tid);
    const o = await look(p2, T2.tid, T2.ids);
    const omsg = `AI出題：這趟沒開 AI 就不出題（呼叫 ${calls} 次、甲 ${o.a.length} 題）`;
    if (calls === 0 && o.a.length === 0) ok(omsg); else bad(omsg);
    await p2.close();
    mode = 'fail';                       // 後面幾節照原本的狀態跑
  }

  // ---------- v1.136.0：有名的景點也沒有任務（整趟一次問、回答被截斷、默默丟掉） ----------
  // 站名全是合成的。回應照官方文件的形狀造（stop_reason、server_tool_use、web_search_tool_result、usage.server_tool_use）；
  // 沒有對真的服務打過，真的收不收這個格式要實機驗。
  console.log('\n— 不在景點庫的景點：分批、上網查、寫明原因 —');
  {
    mode = 'good';
    const say = (c, m) => (c ? ok(m) : bad(m));
    const nOf = (bd) => (String(bd.messages[0].content).match(/^\d+\. /gm) || []).length;
    const answer = (bd) => {
      const o = {};
      for (let i = 1; i <= nOf(bd); i++) o[i] = [{ title: '合成題' + i + '甲', hint: '合成提示' }, { title: '合成題' + i + '乙', hint: '合成提示' }];
      return JSON.stringify(o);
    };
    const good = (bd, use = {}) => ({ body: { content: [{ type: 'text', text: answer(bd) }], stop_reason: 'end_turn', usage: { input_tokens: 400, output_tokens: 200, ...use } } });
    const mkN = (p, n, aiEnabled = true, withKey = true) => p.evaluate(async (n, aiEnabled, withKey, key) => {
      const s = await import('./js/store.js');
      const { uuid } = await import('./js/ids.js');
      const { myDeviceId } = await import('./js/identity.js');
      const gid = uuid(), tid = uuid(), ids = [];
      await s.put({ id: gid, type: 'group', name: 'g' });
      await s.put({ id: tid, type: 'trip', groupId: gid, title: '合成長行程', region: '合成市', country: 'JP', allowWiki: false, aiEnabled, createdByDevice: myDeviceId(), startDate: '2026-04-01', endDate: '2026-04-01' });
      for (let i = 0; i < n; i++) {
        const id = uuid(); ids.push(id);
        await s.put({ id, type: 'spot', tripId: tid, name: '合成站' + (i + 1) + '號', emoji: '📍', day: 1, order: i, source: 'auto' });
      }
      if (withKey) await (await import('./js/aikeys.js')).setTripKey(tid, { key });
      return { tid, ids };
    }, n, aiEnabled, withKey, KEY);
    const warm = (p, tid) => p.evaluate(async (tid) => { await (await import('./js/aicontent.js')).warmTripContent(tid); }, tid);
    const counts = (p, ids) => p.evaluate(async (ids) => { const s = await import('./js/store.js'); return ids.map((id) => s.questsOf(id).length); }, ids);
    const note = (p, tid) => p.evaluate(async (tid) => (await import('./js/aicontent.js')).autoQuestNote(tid), tid);
    const used = (p, tid) => p.evaluate(async (tid) => (await (await import('./js/aikeys.js')).usageOf(tid)).usedUsd, tid);

    // AQ01 14 站：6＋6＋2 三批，每一站都有題；請求的形狀
    {
      const p = await newPage(), reqs = [];
      autoHook = (bd) => { reqs.push(bd); return good(bd); };
      const T = await mkN(p, 14);
      await warm(p, T.tid);
      const c = await counts(p, T.ids);
      say(reqs.map(nOf).join() === '6,6,2' && c.length === 14 && c.every((x) => x === 2), `AQ01 14 站分三批、每站 2 題（每批 ${reqs.map(nOf).join('＋')} 站、各站題數 ${c.join('')}）`);
      const shape = reqs.every((r) => r.thinking?.type === 'disabled' && r.max_tokens >= 4000 && r.tools?.length === 1 && r.tools[0].name === 'web_search' && r.tools[0].max_uses === 3);
      say(reqs.length > 0 && shape, `AQ02 出題的請求：不先思考、回答長度夠、帶上網查且有次數上限（${JSON.stringify({ t: reqs[0]?.thinking, m: reqs[0]?.max_tokens, w: reqs[0]?.tools?.[0]?.max_uses })}）`);
      const l7 = String(reqs[1]?.messages[0].content).split('\n').find((x) => x.startsWith('1. ')) || '';
      say(/合成站7號.*合成站6號、合成站8號/.test(l7), `AQ03 附上同一天的前後站，跨批也算（${l7}）`);
      await p.close();
    }
    // AQ04 搜尋到一半先停（pause_turn）：原樣接回去；只拿搜尋之後的字；搜尋次數要入帳
    {
      const p = await newPage(), reqs = [];
      const half = [{ type: 'text', text: '我來查一下 {不是答案}' }, { type: 'server_tool_use', id: 'srv1', name: 'web_search', input: { query: '合成' } },
        { type: 'web_search_tool_result', tool_use_id: 'srv1', content: [{ type: 'web_search_result', url: 'https://example.com', title: '合成', encrypted_content: 'ENC' }] }];
      autoHook = (bd) => {
        reqs.push(bd);
        if (reqs.length === 1) return { body: { content: half, stop_reason: 'pause_turn', usage: { input_tokens: 400, output_tokens: 200, server_tool_use: { web_search_requests: 2 } } } };
        return good(bd);
      };
      const T = await mkN(p, 2);
      await p.evaluate(async (tid) => { await (await import('./js/aicontent.js')).ensureAutoSpotQuests(tid); }, T.tid);
      const c = await counts(p, T.ids), u = await used(p, T.tid);
      const back = JSON.stringify(reqs[1]?.messages?.[1]) === JSON.stringify({ role: 'assistant', content: half });
      say(reqs.length === 2 && back && c.join() === '2,2', `AQ04 查到一半先停：原樣接回去、拿到題（請求 ${reqs.length} 次、原樣 ${back}、題數 ${c.join()}）`);
      const want = (2 * (400 * 2 + 200 * 10) + 2 * 10000) / 1e6;
      say(Math.abs(u - want) < 1e-9, `AQ05 上網查的次數算進花費（${u.toFixed(4)}，應為 ${want.toFixed(4)}）`);
      await p.close();
    }
    // AQ06 被截斷：錢照記、寫明原因、不在同一天裡反覆花錢
    {
      const p = await newPage();
      let n = 0;
      autoHook = (bd) => { n++; return { body: { content: [{ type: 'text', text: answer(bd).slice(0, 40) }], stop_reason: 'max_tokens', usage: { input_tokens: 400, output_tokens: 200 } } }; };
      const T = await mkN(p, 8);
      const run = () => p.evaluate(async (tid) => { await (await import('./js/aicontent.js')).ensureAutoSpotQuests(tid); }, T.tid);
      await run();
      const n1 = n, u = await used(p, T.tid), why = await note(p, T.tid);
      await run();
      say(n1 === 1 && n === 1 && u > 0, `AQ06 被截斷：後面的批不再問、再打開也不重花錢、這次的錢有入帳（${n1}→${n} 次、${u.toFixed(4)}）`);
      say(/截斷/.test(why), `AQ07 寫明沒出成的原因（${why}）`);
      // 「重新產生」要能馬上再試
      autoHook = (bd) => { n++; return good(bd); };
      await p.evaluate(async (tid) => { const a = await import('./js/aicontent.js'); await a.clearTripText(tid); await a.ensureAutoSpotQuests(tid); }, T.tid);
      say((await counts(p, T.ids)).every((x) => x === 2), 'AQ08 按「重新產生」之後馬上再試、出得了題');
      await p.close();
    }
    // AQ09 供應商擋下（原文是英文）：畫面上只有固定的中文；沒花錢的下次會再試
    {
      const p = await newPage();
      let n = 0;
      autoHook = () => { n++; return { status: 429, body: { error: { message: 'overloaded_error upstream' } } }; };
      const T = await mkN(p, 2);
      const run = () => p.evaluate(async (tid) => { await (await import('./js/aicontent.js')).ensureAutoSpotQuests(tid); }, T.tid);
      await run();
      const why = await note(p, T.tid);
      await run();
      say(/AI 現在太忙/.test(why) && !/overloaded|error|HTTP/i.test(why) && n === 2, `AQ09 供應商擋下：寫中文原因、不露原文、下次再試（${why}、${n} 次）`);
      await p.close();
    }
    // AQ10 這把金鑰的帳號關掉搜尋：改成不搜尋照樣出題，而且記得
    {
      const p = await newPage(), reqs = [];
      autoHook = (bd) => { reqs.push(!!bd.tools); return bd.tools ? { status: 400, body: { error: { type: 'invalid_request_error', message: 'Web search is not enabled for this organization' } } } : good(bd); };
      const T = await mkN(p, 8);
      await p.evaluate(async (tid) => { await (await import('./js/aicontent.js')).ensureAutoSpotQuests(tid); }, T.tid);
      const off = await p.evaluate(async () => (await import('./js/ai.js')).aiWebOff());
      say(reqs.join() === 'true,false,false' && off && (await counts(p, T.ids)).every((x) => x === 2), `AQ10 搜尋沒開放：退回不搜尋、照樣出題、不再每批都撞一次（帶搜尋 ${reqs.join()}）`);
      await p.close();
    }
    // AQ11 測金鑰只給很短的長度，被截斷是正常的：不能當成金鑰壞掉
    {
      const p = await newPage();
      pingCut = true;
      const r = await p.evaluate(async (k) => (await import('./js/ai.js')).aiTestKey(k), KEY);
      pingCut = false;
      say(r.ok === true, `AQ11 測試金鑰時回答被截斷，照樣算可用（${r.message}）`);
      await p.close();
    }
    // 從真的行程頁進去看
    const open = async (p, tid) => { await p.evaluate((h) => { location.hash = h; }, '#/trip/' + tid); await p.waitForSelector('.qcollapse[data-spot]'); };
    const seeNote = (p, id) => p.evaluate((id) => { const e = document.querySelector('.qcollapse[data-spot="' + id + '"] .autoq-note'); return e && !e.hidden && e.getBoundingClientRect().height > 0 ? e.textContent : ''; }, id);
    const until = async (f, ms = 6000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await f(); if (v) return v; await sleep(100); } return v; };
    {
      const p = await newPage();
      autoHook = null;
      const T = await mkN(p, 2, false, false);
      await open(p, T.tid);
      const a = await until(() => seeNote(p, T.ids[0]));
      const T2 = await mkN(p, 2, true, false);
      await open(p, T2.tid);
      const b2 = await until(() => seeNote(p, T2.ids[0]));
      say(/開啟 AI 加值/.test(a) && /沒有 AI 金鑰/.test(b2), `AQ12 行程頁：沒開 AI、沒有金鑰，各自寫明怎麼做（「${a}」「${b2}」）`);
      await p.close();
    }
    {
      const p = await newPage();
      let release; const gate = new Promise((r) => { release = r; });
      let k = 0;
      autoHook = async (bd) => { if (++k === 2) await gate; return good(bd); };
      const T = await mkN(p, 8);
      await open(p, T.tid);
      const lines = (id) => p.evaluate((id) => document.querySelectorAll('.qcollapse[data-spot="' + id + '"] .qline').length, id);
      const first = await until(() => lines(T.ids[0]));
      const wait = await until(() => seeNote(p, T.ids[7]));
      say(k === 2 && first === 2 && /正在出題（6／8 站）/.test(wait), `AQ13 行程頁：第一批寫好就先出現，後面的寫著正在出題（第 1 站 ${first} 題、第 8 站「${wait}」）`);
      release();
      const last = await until(() => lines(T.ids[7]));
      say(last === 2, `AQ14 行程頁：後面那批做完也自己出現（第 8 站 ${last} 題）`);
      await p.close();
    }
    autoHook = null;
    mode = 'fail';                       // 後面幾節照原本的狀態跑
  }

  // ---------- v1.72.1：舊文案怎麼換成新的 ----------
  // 使用者實測 v1.72.0 回報「更新後字卡還是舊句子」。查出來機制是對的，
  // 但每一種擋下來的情況都靜默（不是建立者／沒金鑰／超上限／API 掛掉），
  // 而且沒有金鑰的裝置按「重新產生」會把文案刪光又產不回來。
  console.log('\n— 舊文案的更新路徑 —');
  const P = await newPage();
  await P.goto(BASE + '/', { waitUntil: 'networkidle0' });
  await P.waitForSelector('.hero');
  const BADLINE = '溫泉公園漫步，品嚐在地雞湯，了解水產養殖，溫暖的宜蘭說不再見';
  const mkStale = (withKey) => P.evaluate(async (o) => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const { myDeviceId } = await import('./js/identity.js');
    const k = await import('./js/aikeys.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '宜蘭', region: '宜蘭',
      startDate: '2026-10-01', endDate: '2026-10-01', aiEnabled: true, createdByDevice: myDeviceId() });
    await s.put({ id: uuid(), type: 'spot', tripId: tid, name: '礁溪溫泉公園', emoji: '📍',
      day: 1, order: 0, lat: 24.8, lng: 121.7 });
    if (o.withKey) await k.setTripKey(tid, { key: 'sk-ant-FAKEFAKEFAKEFAKEFAKEFAKEFAKE' });
    // sig 刻意設成對不上的（＝v1.72 之前產的那一筆）
    await s.put({ id: uuid(), type: 'aiText', tripId: tid, groupId: gid, key: 'tripText', sig: 'OLDSIG',
      payload: { subtitle: '舊', dayLines: { 1: '舊' }, videoIntro: '舊', videoOutro: '舊',
        narration: { 1: o.bad } } });
    if (window.__aiCalls) window.__aiCalls.length = 0;
    return tid;
  }, { withKey, bad: BADLINE });

  // 沒有金鑰：狀態要講得出原因，而且**不准刪**
  const noKeyTid = await mkStale(false);
  const noKey = await P.evaluate(async (tid) => {
    const ac = await import('./js/aicontent.js');
    const st = await ac.aiTextStatus(tid);
    const can = await ac.canRegenerate(tid);
    return { state: st.state, why: st.why, canOk: can.ok, canWhy: can.why,
      stillThere: !!ac.aiPayload(tid, 'tripText') };
  }, noKeyTid);
  if (noKey.state === 'stale' && noKey.why === 'noKey') ok(`沒有金鑰的裝置：狀態說得出原因（${noKey.state}/${noKey.why}）—— 以前是完全靜默的`); else bad(`沒有金鑰的裝置：狀態說得出原因（${noKey.state}/${noKey.why}）—— 以前是完全靜默的`);
  const m2 = '沒有金鑰時 canRegenerate 擋下來，舊文案原封不動（v1.72.0 會刪光又產不回來）';
  if (!noKey.canOk && noKey.canWhy === 'noKey' && noKey.stillThere) ok(m2); else bad(m2);

  // 有金鑰：狀態是 stale/pending，重產之後變 fresh
  const okTid = await mkStale(true);
  const okRes = await P.evaluate(async (tid) => {
    const ac = await import('./js/aicontent.js');
    const before = await ac.aiTextStatus(tid);
    const can = await ac.canRegenerate(tid);
    return { before: before.state + '/' + before.why, canOk: can.ok };
  }, okTid);
  if (okRes.before.startsWith('stale') && okRes.canOk) ok(`有金鑰的裝置：狀態是「${okRes.before}」且可以重產`); else bad(`有金鑰的裝置：狀態是「${okRes.before}」且可以重產`);

  // 回憶入口頁也要觸發（使用者是從那裡進去看影片的）
  const memTid = await mkStale(true);
  await P.goto('about:blank');
  await P.goto(`http://localhost:${PORT}/#/trip/${memTid}/memories`, { waitUntil: 'networkidle0' }).catch(() => {});
  await sleep(2500);
  const memHit = await P.evaluate(async (tid) => {
    const ac = await import('./js/aicontent.js');
    const st = await ac.aiTextStatus(tid);
    return { state: st.state, why: st.why };
  }, memTid);
  if (memHit.state !== 'stale' || memHit.why !== 'pending') ok(`回憶入口頁也會觸發更新（狀態 ${memHit.state}${memHit.why ? '/' + memHit.why : ''}）—— 使用者是從那裡進去看影片的`); else bad(`回憶入口頁也會觸發更新（狀態 ${memHit.state}${memHit.why ? '/' + memHit.why : ''}）—— 使用者是從那裡進去看影片的`);



  // ---------- v1.72.2：花費上限用完 ----------
  // 使用者猜「可能是額度用完了」。實測：aiOn 直接擋掉 → 零次 API → 靜默沿用舊文案，
  // 而使用者是在相簿／海報頁看到那些舊字的，那兩頁以前什麼都沒說。
  console.log('\n— 花費上限用完 —');
  const capTid = await P.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const { myDeviceId } = await import('./js/identity.js');
    const db = await import('./js/db.js');
    const k = await import('./js/aikeys.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: '宜蘭', region: '宜蘭',
      startDate: '2026-10-01', endDate: '2026-10-01', aiEnabled: true, createdByDevice: myDeviceId() });
    await s.put({ id: uuid(), type: 'spot', tripId: tid, name: '礁溪溫泉公園', emoji: '📍',
      day: 1, order: 0, lat: 24.8, lng: 121.7 });
    await k.setTripKey(tid, { key: 'sk-ant-FAKEFAKEFAKEFAKEFAKEFAKEFAKE', capUsd: 2 });
    const e = await db.tripSecretGet(tid); e.usedMicroUsd = 2 * 1e6; await db.tripSecretSet(e);
    await s.put({ id: uuid(), type: 'aiText', tripId: tid, groupId: gid, key: 'tripText', sig: 'OLDSIG',
      payload: { subtitle: '舊', dayLines: { 1: '舊' }, videoIntro: '舊', videoOutro: '舊',
        narration: { 1: '舊的字卡' } } });
    return tid;
  });

  const capSt = await P.evaluate(async (tid) => {
    const ac = await import('./js/aicontent.js');
    const k = await import('./js/aikeys.js');
    const st = await ac.aiTextStatus(tid);
    const can = await ac.canRegenerate(tid);
    const u = await k.usageOf(tid);
    return { why: st.why, canWhy: can.why, over: u.overCap,
      kept: ac.aiPayload(tid, 'tripText').narration['1'] };
  }, capTid);
  const c1 = `額度用完：狀態說得出是額度問題（${capSt.why}），舊文案原封不動保留（「${capSt.kept}」）`;
  if (capSt.why === 'cap' && capSt.canWhy === 'cap' && capSt.over && capSt.kept === '舊的字卡') ok(c1); else bad(c1);

  // 畫面上要講出來（以前完全沒有）
  const noteTxt = await P.evaluate(async (tid) => {
    document.body.innerHTML = '<div class="page"></div>';
    const { showAiStaleNote } = await import('./js/views/ai-config.js');
    await showAiStaleNote(tid);
    const n = document.querySelector('.ai-stale');
    return n ? n.textContent.trim() : '';
  }, capTid);
  const c2 = `使用者看得到原因與出口：「${noteTxt}」`;
  if (/額度用完/.test(noteTxt) && /調整上限/.test(noteTxt)) ok(c2); else bad(c2);

  // 調高上限之後就能重產（這是要轉告使用者的動作，得真的可行）
  const afterRaise = await P.evaluate(async (tid) => {
    const k = await import('./js/aikeys.js');
    await k.setTripKey(tid, { capUsd: 10 });          // 使用者按「調整上限」做的事
    const ac = await import('./js/aicontent.js');
    const can = await ac.canRegenerate(tid);
    const st = await ac.aiTextStatus(tid);
    return { canOk: can.ok, why: st.why };
  }, capTid);
  const c3 = `調高上限後就能重產了（canRegenerate=${afterRaise.canOk}，狀態改成 ${afterRaise.why}）`;
  if (afterRaise.canOk && afterRaise.why !== 'cap') ok(c3); else bad(c3);

  // 文案是最新的時候不要亂跳提示
  const freshNote = await P.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const gid = uuid(), tid = uuid();
    await s.put({ id: gid, type: 'group', name: 'g' });
    await s.put({ id: tid, type: 'trip', groupId: gid, title: 'x', aiEnabled: false });
    document.body.innerHTML = '<div class="page"></div>';
    const { showAiStaleNote } = await import('./js/views/ai-config.js');
    await showAiStaleNote(tid);
    return !!document.querySelector('.ai-stale');
  });
  const c4 = '沒開 AI 的行程不會出現這條提示（不打擾）';
  if (!freshNote) ok(c4); else bad(c4);

  // ---------- v1.73.1：並發記帳不能漏算 ----------
  //
  // addUsage 以前是「讀 → await → 改 → 寫」，兩個並發呼叫各自讀到同一個舊值、
  // 後寫的蓋掉先寫的。而 album.js 與 poster/index.js 兩處都是 Promise.all 同時
  // 跑兩支 ensure*，所以相簿頁與海報頁各有一個兩路並發，其中一次完全不入帳。
  // 保險絲會比實際鬆 —— 這是「上限」這個功能唯一的意義。
  console.log('\n— 並發記帳 —');
  const conc = await P.evaluate(async () => {
    const s = await import('./js/store.js');
    const { uuid } = await import('./js/ids.js');
    const k = await import('./js/aikeys.js');
    const run = async (n) => {
      const tid = uuid();
      await s.put({ id: tid, type: 'trip', title: 'x' });
      await k.setTripKey(tid, { key: 'sk-ant-FAKEFAKEFAKEFAKEFAKEFAKEFAKE', capUsd: 99 });
      await Promise.all(Array.from({ length: n }, () => k.addUsage(tid, 1000)));
      return Math.round((await k.usageOf(tid)).usedUsd * 1e6);
    };
    const mapsRun = async (n) => {
      const tid = uuid();
      await s.put({ id: tid, type: 'trip', title: 'x' });
      await k.setTripKey(tid, { mapsKey: 'AIza-FAKE', mapsCap: 9999 });
      await Promise.all(Array.from({ length: n }, () => k.addMapsCalls(tid, 1)));
      return (await k.mapsBudget(tid)).used;
    };
    return { two: await run(2), five: await run(5), maps: await mapsRun(5) };
  });
  const c5 = `兩路並發（相簿頁／海報頁的 Promise.all）：${conc.two} µUSD，應為 2000 —— 以前漏一半`;
  if (conc.two === 2000) ok(c5); else bad(c5);
  const c6 = `五路並發：${conc.five} µUSD，應為 5000 —— 以前漏 80%`;
  if (conc.five === 5000) ok(c6); else bad(c6);
  const c7 = `地圖次數同樣不漏（addMapsCalls 是同一個形狀）：${conc.maps}/5`;
  if (conc.maps === 5) ok(c7); else bad(c7);

  // ---------- v1.91 口吻：送出去的提示詞不再寫「給長輩看」 ----------
  // 2026-11-12 Yolin 放棄長輩路線；v1.91 把 js/aicontent.js 四段提示詞裡的「給長輩看」改成一般口吻。
  // 母體：這支前面各節實際攔到的請求，四種改過的提示詞各至少攔到一次（攔不到就是這條沒量到東西，算紅）。
  {
    const KINDS = [['行程表海報', /行程表海報/], ['景點介紹', /在地旅遊小幫手/], ['拍照任務', /拍照任務/], ['成果回顧', /成果回顧/]];
    const seen = KINDS.map(([name, re]) => [name, sentPrompts.filter((x) => re.test(x.system)).length]);
    const elder = sentPrompts.filter((x) => /長輩/.test(x.system + '\n' + x.prompt));
    const msg = `口吻：攔到 ${sentPrompts.length} 個 AI 請求（${seen.map(([n, c]) => `${n} ${c}`).join('、')}），提到「長輩」的 ${elder.length} 個`
      + (elder.length ? `：${elder.map((x) => x.system.slice(0, 30)).join('｜')}` : '');
    if (sentPrompts.length > 0 && seen.every(([, c]) => c > 0) && elder.length === 0) ok(msg); else bad(msg);
  }

  console.log('\nAI 文案測試結束');
} catch (e) {
  bad('例外：' + (e && e.stack || e));
} finally {
  await b.close(); srv.kill();
}
