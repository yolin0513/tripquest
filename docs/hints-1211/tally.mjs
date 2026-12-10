// 2026-12-11 提示字精簡：三位評審（votes/A.tsv、B.tsv、C.tsv）的多數決（不是測試、不在鏈上）。
//   node docs/hints-1211/tally.mjs            → 寫 docs/hints-1211/decided.tsv、印統計
// 規則：
//   · 同一個檔裡，三人寫的 old 互相包含（或相同）就算同一條。
//   · 沒寫到的那位評審算「留」（prompt.md：沒列出的一律當作留）。
//   · 2 票以上「刪」→ 刪；「刪＋縮」合計 2 票以上 → 縮（分歧採保守：刪與縮之間取縮）；其餘留。
//   · 縮的新字：投縮的人裡挑新字最長的那位（保守）；用那位的 old。
//   · 每條都要在原始碼裡找得到 old（剛好一處），找不到或不只一處的標「要人看」，不自動改。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIR = path.join(ROOT, 'docs', 'hints-1211');
const WHO = ['A', 'B', 'C'];
const votes = [];
for (const w of WHO) {
  const p = path.join(DIR, 'votes', w + '.tsv');
  if (!fs.existsSync(p)) { console.log(`✗ 缺 ${w}.tsv`); process.exit(1); }
  const lines = fs.readFileSync(p, 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
  const head = lines.shift().split('\t');
  const ix = (k) => head.indexOf(k);
  if (['file', 'old', 'verdict'].some((k) => ix(k) < 0)) { console.log(`✗ ${w}.tsv 表頭不對：${head.join(',')}`); process.exit(1); }
  let n = 0;
  for (const ln of lines) {
    const c = ln.split('\t');
    const v = { who: w, file: (c[ix('file')] || '').trim().replace(/\\/g, '/'), line: c[ix('line')], old: c[ix('old')] || '', verdict: (c[ix('verdict')] || '').trim(), neu: c[ix('new')] || '', why: c[ix('why')] || '' };
    if (!v.file || !v.old || !['刪', '縮', '留'].includes(v.verdict)) continue;
    votes.push(v); n++;
  }
  console.log(`${w}：讀到 ${n} 條（檔案 ${lines.length} 行）`);
}
// 分群
const clusters = [];
for (const v of votes) {
  const hit = clusters.find((c) => c.file === v.file && c.items.some((x) => x.old === v.old || x.old.includes(v.old) || v.old.includes(x.old)));
  if (hit) hit.items.push(v); else clusters.push({ file: v.file, items: [v] });
}
const src = new Map();
const read = (f) => { if (!src.has(f)) { try { src.set(f, fs.readFileSync(path.join(ROOT, f), 'utf8')); } catch { src.set(f, null); } } return src.get(f); };
const count = (s, sub) => { let n = 0, i = -1; while ((i = s.indexOf(sub, i + 1)) >= 0) n++; return n; };
const out = [];
const stat = { 刪: 0, 縮: 0, 留: 0, 要人看: 0 };
for (const c of clusters) {
  const per = Object.fromEntries(WHO.map((w) => [w, c.items.find((x) => x.who === w) || null]));
  const vs = WHO.map((w) => (per[w] ? per[w].verdict : '留'));
  const del = vs.filter((x) => x === '刪').length, sh = vs.filter((x) => x === '縮').length;
  let result = '留', pick = null;
  if (del >= 2) { result = '刪'; pick = c.items.filter((x) => x.verdict === '刪').sort((a, b) => a.old.length - b.old.length)[0]; }
  else if (del + sh >= 2) {
    result = '縮';
    const shs = c.items.filter((x) => x.verdict === '縮' && x.neu);
    pick = shs.sort((a, b) => b.neu.length - a.neu.length)[0] || null;
    if (!pick) result = '留';
  }
  let note = '';
  if (result !== '留') {
    const s = read(c.file);
    const n = s == null ? -1 : count(s, pick.old);
    if (n !== 1) { note = n < 0 ? '檔不在' : `old 在檔裡 ${n} 處`; }
  }
  const key = note ? '要人看' : result;
  stat[key]++;
  out.push([c.file, pick ? pick.old : c.items[0].old, vs.join(''), result, pick && result === '縮' ? pick.neu : '', note, c.items.map((x) => `${x.who}:${x.why}`).join('｜')]);
}
fs.writeFileSync(path.join(DIR, 'decided.tsv'), 'file\told\tvotesABC\tresult\tnew\tnote\twhy\n' + out.map((r) => r.map((x) => String(x).replace(/[\t\n]/g, ' ')).join('\t')).join('\n') + '\n');
console.log(`分群 ${clusters.length} 條：刪 ${stat.刪}、縮 ${stat.縮}、留 ${stat.留}、要人看 ${stat.要人看}（相加 ${stat.刪 + stat.縮 + stat.留 + stat.要人看}）`);
