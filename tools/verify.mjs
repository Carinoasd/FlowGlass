#!/usr/bin/env node
// 流璃 FlowGlass — 發佈前靜態檢查(純 Node,零依賴)
//   node tools/verify.mjs
// 檢查項目:
//   1. manifest.json 與所有 _locales/*/messages.json 是合法 JSON;商店文案長度限制
//   2. js/*.js 語法(module 以 ESM、boot.js 以 classic script 檢查)
//   3. js/i18n.js 11 種語言的 key 100% 一致
//   4. newtab.html 的 data-i18n* 與 js 的 t('…')/i18n key 字串全部有定義
//   5. 全專案不使用 innerHTML / outerHTML / insertAdjacentHTML / document.write
//   6. manifest 權限都有實際用途(沒有用不到的權限)
//   7. js 裡 $('id') 參照的元素都存在於 newtab.html
// 注意:tools/ 只供開發使用,打包上架時不需要放進 zip。
import { readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => readFileSync(join(ROOT, p), 'utf8');
let failed = 0;
const pass = msg => console.log('  ✓ ' + msg);
const fail = msg => { failed++; console.log('  ✗ ' + msg); };
const section = t => console.log('\n■ ' + t);

/* 1. JSON */
section('manifest / _locales JSON');
let manifest = null;
try { manifest = JSON.parse(rd('manifest.json')); pass('manifest.json 合法 (v' + manifest.version + ')'); }
catch (e) { fail('manifest.json: ' + e.message); }
const locales = readdirSync(join(ROOT, '_locales'));
for (const loc of locales) {
  const p = `_locales/${loc}/messages.json`;
  try {
    const j = JSON.parse(rd(p));
    const name = j.extName?.message ?? '', desc = j.extDesc?.message ?? '';
    if (!name || !desc) fail(`${p} 缺少 extName / extDesc`);
    else if (name.length > 75) fail(`${p} extName 超過 75 字 (${name.length})`);
    else if (desc.length > 132) fail(`${p} extDesc 超過 132 字 (${desc.length})`);
    else if (/fully offline|完全離線|完全离线|完全オフライン|완전 오프라인|полностью офлайн|hoàn toàn ngoại tuyến|komplett offline/i.test(desc)) fail(`${p} 仍宣稱「完全離線」`);
    else pass(`${p} (${desc.length}/132)`);
  } catch (e) { fail(`${p}: ${e.message}`); }
}

/* 2. 語法 */
section('JS 語法');
const jsFiles = readdirSync(join(ROOT, 'js')).filter(f => f.endsWith('.js'));
const tmp = mkdtempSync(join(tmpdir(), 'fg-verify-'));
for (const f of jsFiles) {
  let target = join(ROOT, 'js', f);
  if (f !== 'boot.js') {               // module 檔另存為 .mjs 以 ESM 解析
    target = join(tmp, f.replace(/\.js$/, '.mjs'));
    writeFileSync(target, rd('js/' + f));
  }
  const r = spawnSync(process.execPath, ['--check', target], { encoding: 'utf8' });
  if (r.status === 0) pass(`${f}${f === 'boot.js' ? ' (classic)' : ' (module)'}`);
  else fail(`${f}\n${r.stderr}`);
}
rmSync(tmp, { recursive: true, force: true });

/* 3. i18n key 一致 */
section('i18n 11 種語言 key 一致');
const i18nSrc = rd('js/i18n.js');
const dictSrc = /const DICT = (\{[\s\S]*?\n\});/.exec(i18nSrc)?.[1];
const DICT = dictSrc ? Function('"use strict"; return (' + dictSrc + ');')() : {};
const LANGS = Object.keys(DICT);
const EXPECT = ['zh_TW', 'en', 'zh_CN', 'ja', 'ko', 'es', 'fr', 'de', 'pt', 'ru', 'vi'];
if (EXPECT.every(l => LANGS.includes(l)) && LANGS.length === EXPECT.length) pass('語言:' + LANGS.join(', '));
else fail('語言清單不符:' + LANGS.join(', '));
const allKeys = new Set(LANGS.flatMap(l => Object.keys(DICT[l])));
let parity = true;
for (const l of LANGS) {
  const miss = [...allKeys].filter(k => !(k in DICT[l]));
  const empty = Object.entries(DICT[l]).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => k);
  if (miss.length) { parity = false; fail(`${l} 缺少 ${miss.length} 個 key:${miss.join(', ')}`); }
  if (empty.length) { parity = false; fail(`${l} 有空字串:${empty.join(', ')}`); }
  // {var} 佔位符必須和繁中一致
  for (const k of Object.keys(DICT[l])) {
    const ph = s => (String(s).match(/\{\w+\}/g) || []).sort().join();
    if (DICT.zh_TW[k] !== undefined && ph(DICT[l][k]) !== ph(DICT.zh_TW[k])) { parity = false; fail(`${l}.${k} 佔位符與 zh_TW 不同`); }
  }
}
if (parity) pass(`${allKeys.size} 個 key × ${LANGS.length} 種語言 100% 一致`);

/* 4. 使用到的 key 都有定義 */
section('使用到的 i18n key 皆有定義');
const html = rd('newtab.html');
const used = new Map();
const note = (k, where) => { if (!used.has(k)) used.set(k, where); };
for (const m of html.matchAll(/data-i18n(?:-ph|-title)?="([^"]+)"/g)) note(m[1], 'newtab.html');
const namespaces = new Set([...allKeys].map(k => k.split('.')[0]));
const jsSrc = Object.fromEntries(jsFiles.map(f => [f, rd('js/' + f)]));
for (const [f, src] of Object.entries(jsSrc)) {
  if (f === 'i18n.js') continue;
  for (const m of src.matchAll(/\bt\(\s*'([^']+)'/g)) note(m[1], f);
  // 間接使用的 key(nameKey: 'p.aurora'、wmoInfo 回傳 'wx.clear'…):任何像 key 的字串常值
  for (const m of src.matchAll(/'([a-z]+(?:\.[A-Za-z0-9]+)+)'/g)) {
    if (namespaces.has(m[1].split('.')[0]) && !/^(fg|js|css)\./.test(m[1])) note(m[1], f);
  }
}
const undef = [...used].filter(([k]) => !(k in DICT.zh_TW));
if (undef.length) for (const [k, w] of undef) fail(`未定義的 key「${k}」(${w})`);
else pass(`${used.size} 個被使用的 key 全部有定義`);
const unused = [...allKeys].filter(k => !used.has(k));
if (unused.length) console.log(`  · 未使用(僅提示):${unused.join(', ')}`);

/* 5. 禁用 innerHTML 類 API */
section('不使用 innerHTML 類 API');
const BANNED = /\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment)\b/;
let clean = true;
for (const [f, src] of [...Object.entries(jsSrc).map(([f, s]) => ['js/' + f, s]), ['newtab.html', html]]) {
  src.split('\n').forEach((line, i) => { if (BANNED.test(line)) { clean = false; fail(`${f}:${i + 1}  ${line.trim()}`); } });
}
if (clean) pass('js/*.js 與 newtab.html 皆無 innerHTML / outerHTML / insertAdjacentHTML / document.write');
if (/<script(?![^>]*\bsrc=)[^>]*>/i.test(html)) fail('newtab.html 有 inline <script>(MV3 CSP 不允許)');
else pass('沒有 inline <script>');
if (/\son[a-z]+\s*=\s*["']/i.test(html)) fail('newtab.html 有 inline 事件屬性(onclick= 等)');
else pass('沒有 inline 事件屬性');

/* 6. 權限 */
section('manifest 權限都有用到');
const allJs = Object.values(jsSrc).join('\n');
const USAGE = {
  storage: /\bchrome\.storage\b/,
  unlimitedStorage: /\bindexedDB\b/,
  favicon: /\/_favicon\//,
  geolocation: /navigator\.geolocation/,
};
for (const p of manifest?.permissions ?? []) {
  if (!USAGE[p]) fail(`未知權限「${p}」,請在 verify.mjs 補上用途檢查`);
  else if (USAGE[p].test(allJs)) pass(`${p}`);
  else fail(`權限「${p}」沒有被使用`);
}
if ((manifest?.permissions ?? []).includes('storage')) fail('仍宣告 storage 權限(本專案只用 localStorage / IndexedDB)');
if (manifest?.host_permissions?.length) fail('不應有 host_permissions:' + manifest.host_permissions.join(', '));

/* 7. $('id') 參照 */
section("js 中 $('id') 參照的元素都存在");
const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
const missing = [];
for (const [f, src] of Object.entries(jsSrc)) {
  for (const m of src.matchAll(/\$\('([\w-]+)'\)/g)) if (!ids.has(m[1])) missing.push(`${m[1]} (${f})`);
}
if (missing.length) fail('找不到元素:' + [...new Set(missing)].join(', '));
else pass('全部存在');

console.log(failed ? `\n✗ ${failed} 項失敗` : '\n✓ 全部通過');
process.exit(failed ? 1 : 0);
