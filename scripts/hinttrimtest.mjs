// 提示字精簡守門（2026-12-11 Yolin：「提示字太多了，精簡就好，只有自己人用」）。秒級、不開瀏覽器。
// 母體：docs/hints-1211/decided.tsv（三位評審多數決的結論）＋ override.tsv（主持者蓋過的）。
//   縮：新的字要在那支檔裡（先證明改上去了），舊的長句不准回來
//   刪：舊的句子不准回來
// 登記制：只驗 decided.tsv 裡結論是「縮／刪」的那幾條；結論是「留」的不管。
// 對照組：同一支比對函式餵一份合成的「舊句還在」與「新字不在」，必須各抓到一條。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'docs', 'hints-1211');
let pass = 0, fail = 0;
const yes = (c, m) => { if (c) { pass++; console.log('✓ ' + m); } else { fail++; console.log('✗ ' + m); } };

function load() {
  const rows = fs.readFileSync(path.join(DIR, 'decided.tsv'), 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => {
    const c = l.split('\t');
    return { file: c[0], old: c[1], result: c[3], neu: c[4] || '' };
  });
  const ovp = path.join(DIR, 'override.tsv');
  if (fs.existsSync(ovp)) {
    for (const l of fs.readFileSync(ovp, 'utf8').split(/\r?\n/)) {
      if (!l || l.startsWith('#')) continue;
      const [file, old, result, neu] = l.split('\t');
      const r = rows.find((x) => x.file === file && x.old === old);
      if (!r) throw new Error('override 對不到 decided.tsv：' + old);
      r.result = result; r.neu = neu || '';
    }
  }
  const out = rows.filter((r) => r.result === '縮' || r.result === '刪');
  // Yolin 本人點名刪的（yolin-del.tsv）：片段不准再出現，當成「刪」一起驗
  const yp = path.join(DIR, 'yolin-del.tsv');
  for (const l of fs.readFileSync(yp, 'utf8').split(/\r?\n/)) {
    if (!l || l.startsWith('#')) continue;
    const [file, frag] = l.split('\t');
    out.push({ file, old: frag, result: '刪', neu: '', yolin: true });
  }
  return out;
}

// 回傳違規清單：[{ kind: '舊句回來' | '新字不在', file, text }]
export function check(rows, read) {
  const bad = [];
  for (const r of rows) {
    const s = read(r.file);
    if (s == null) { bad.push({ kind: '檔不在', file: r.file, text: r.old }); continue; }
    if (r.result === '縮' && r.neu && !s.includes(r.neu)) bad.push({ kind: '新字不在', file: r.file, text: r.neu });
    // 新字本身含舊句的（理論上不會有）就不驗舊句，免得永遠紅
    if (!(r.neu && r.neu.includes(r.old)) && s.includes(r.old)) bad.push({ kind: '舊句回來', file: r.file, text: r.old });
  }
  return bad;
}

// ---- 對照組（合成）----
{
  const rows = [
    { file: 'a.js', old: '這是一段很長很長的舊說明', result: '縮', neu: '短說明' },
    { file: 'b.js', old: '應該刪掉的句子', result: '刪', neu: '' },
  ];
  const files = { 'a.js': "h('p', {}, '這是一段很長很長的舊說明')", 'b.js': "h('p', {}, '應該刪掉的句子')" };
  const bad = check(rows, (f) => files[f] ?? null);
  yes(bad.some((x) => x.kind === '舊句回來' && x.file === 'a.js') && bad.some((x) => x.kind === '新字不在' && x.file === 'a.js') && bad.some((x) => x.kind === '舊句回來' && x.file === 'b.js'),
    `對照組：合成的舊句還在、新字不在，三種都抓到（${bad.map((x) => x.kind + ' ' + x.file).join('、')}）`);
  const good = check(rows, (f) => ({ 'a.js': "h('p', {}, '短說明')", 'b.js': "h('p', {}, '')" })[f]);
  yes(good.length === 0, `對照組：改好的合成檔不誤報（${good.length} 條）`);
}

// ---- 真的 ----
const rows = load();
const cache = new Map();
const read = (f) => { if (!cache.has(f)) { try { cache.set(f, fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch { cache.set(f, null); } } return cache.get(f); };
const nShrink = rows.filter((r) => r.result === '縮').length, nDel = rows.length - nShrink;
const nY = rows.filter((r) => r.yolin).length;
yes(nY === 30, `母體：Yolin 2026-12-11 要刪的片段 ${nY} 條（10:01 他點名的四段說明 9 條＋10:30 設定頁 21 條〔要求是他的、句子是我挑的〕）`);
yes(rows.length >= 100 && nShrink > 0 && nDel > 0, `母體：decided.tsv 縮 ${nShrink} 條、刪 ${nDel} 條、牽涉 ${new Set(rows.map((r) => r.file)).size} 支檔（要有 100 條以上，否則母體讀壞了）`);
const bad = check(rows, read);
const by = (k) => bad.filter((x) => x.kind === k);
yes(by('檔不在').length === 0, `提示字精簡：牽涉的檔都在（缺：${by('檔不在').map((x) => x.file).join('、') || '無'}）`);
yes(by('新字不在').length === 0, `提示字精簡：縮過的新字都在畫面程式裡（${nShrink - by('新字不在').length}/${nShrink}）${by('新字不在').length ? '：' + by('新字不在').slice(0, 5).map((x) => x.file + '「' + x.text + '」').join('、') : ''}`);
yes(by('舊句回來').length === 0, `提示字精簡：刪掉或縮掉的長句沒有回來（查 ${rows.length} 條）${by('舊句回來').length ? '：' + by('舊句回來').slice(0, 5).map((x) => x.file + '「' + x.text.slice(0, 30) + '」').join('、') : ''}`);

console.log(`\n${pass} 項通過${fail ? `、${fail} 項失敗` : ''}`);
process.exit(fail ? 1 : 0);
