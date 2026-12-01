// 流璃 FlowGlass — 搜尋引擎定義(內建 + 自訂)
// 純資料與小工具:state.js 用它驗證設定,search.js 用它組網址。
import { t, shortLang } from './i18n.js';
import { sanitizeUrl, isPlainObject, uid } from './util.js';

// url 內的 %s 會被換成編碼後的關鍵字;沒有 %s 的引擎(Gemini)送出時改為複製到剪貼簿
// kw:可在搜尋框輸入「@kw 空白」臨時切換到該引擎
export const ENGINES = {
  google:     { name: 'Google',     badge: 'G',  url: 'https://www.google.com/search?q=%s',              kw: ['g'] },
  bing:       { name: 'Bing',       badge: 'B',  url: 'https://www.bing.com/search?q=%s',                kw: ['b', 'bing'] },
  duckduckgo: { name: 'DuckDuckGo', badge: 'D',  url: 'https://duckduckgo.com/?q=%s',                    kw: ['d', 'ddg'] },
  yahoo:      { name: 'Yahoo',      badge: 'Y!', url: 'https://search.yahoo.com/search?p=%s',            kw: ['y', 'yahoo'] },
  youtube:    { name: 'YouTube',    badge: '▶',  url: 'https://www.youtube.com/results?search_query=%s', kw: ['yt'] },
  wikipedia:  { nameKey: 'site.wikipedia', badge: 'W', kw: ['w', 'wiki'],
                url: () => `https://${shortLang()}.wikipedia.org/w/index.php?search=%s` },
  googleai:   { nameKey: 'engine.googleai', badge: '✦', url: 'https://www.google.com/search?udm=50&q=%s', kw: ['ai'], ai: true },
  perplexity: { name: 'Perplexity', badge: 'P',  url: 'https://www.perplexity.ai/search?q=%s', kw: ['p', 'pplx'], ai: true },
  chatgpt:    { name: 'ChatGPT',    badge: 'C',  url: 'https://chatgpt.com/?q=%s',             kw: ['gpt', 'chatgpt'], ai: true },
  gemini:     { name: 'Gemini',     badge: '◆',  url: 'https://gemini.google.com/app',         kw: ['gem', 'gemini'], ai: true,
                clip: true, hintKey: 'engine.geminiHint' },
};

export const ENGINE_ORDER = ['google', 'bing', 'duckduckgo', 'yahoo', 'youtube', 'wikipedia'];
export const AI_ENGINE_ORDER = ['googleai', 'perplexity', 'chatgpt', 'gemini'];
export const MAX_CUSTOM_ENGINES = 20;

const BUILTIN_KW = new Set(Object.values(ENGINES).flatMap(e => e.kw));

export function normKeyword(v) {
  const s = String(v ?? '').trim().replace(/^@/, '').toLowerCase();
  return /^[\p{L}\p{N}_-]{1,12}$/u.test(s) ? s : '';
}

export const isBuiltinKeyword = kw => BUILTIN_KW.has(kw);

// 自訂引擎的網址範本:必須是 http(s) 且含 %s(只能在路徑或查詢字串,不能在網域)
export function validTemplate(raw) {
  const s = String(raw ?? '').trim();
  if (!s.includes('%s') || s.length > 1000) return null;
  const probe = sanitizeUrl(s.replaceAll('%s', 'FGQUERYTOKEN'));
  if (!probe || !probe.includes('FGQUERYTOKEN')) return null;
  return probe.replaceAll('FGQUERYTOKEN', '%s');
}

function firstGrapheme(s) {
  const str = String(s ?? '');
  if (typeof Intl.Segmenter === 'function') {
    for (const { segment } of new Intl.Segmenter().segment(str)) return segment;
    return '';
  }
  return [...str][0] || '';
}

// 匯入或從 localStorage 讀回的自訂引擎清單:逐筆驗證,不合格就丟掉
export function sanitizeEngines(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const ids = new Set();
  const kws = new Set(BUILTIN_KW);
  for (const x of list) {
    if (out.length >= MAX_CUSTOM_ENGINES) break;
    if (!isPlainObject(x)) continue;
    const name = String(x.name ?? '').trim().slice(0, 30);
    const url = validTemplate(x.url);
    if (!name || !url) continue;
    let kw = normKeyword(x.kw);
    if (kw && kws.has(kw)) kw = '';
    if (kw) kws.add(kw);
    let id = typeof x.id === 'string' && /^c[\w-]{1,24}$/.test(x.id) ? x.id : 'c' + uid();
    while (ids.has(id)) id = 'c' + uid();
    ids.add(id);
    out.push({ id, name, url, kw });
  }
  return out;
}

// 取得引擎物件(內建或自訂);自訂引擎的徽章取名稱第一個字
export function getEngine(id, custom = []) {
  if (Object.hasOwn(ENGINES, id)) return { id, ...ENGINES[id] };
  const c = custom.find(x => x.id === id);
  if (!c) return null;
  return { id: c.id, name: c.name, badge: firstGrapheme(c.name).toUpperCase() || '?', url: c.url, kw: c.kw ? [c.kw] : [], custom: true };
}

export const isAiEngine = id => Object.hasOwn(ENGINES, id) && !!ENGINES[id].ai;

export const engineName = e => (e ? (e.nameKey ? t(e.nameKey) : e.name) : '');

export function engineTemplate(e) {
  return typeof e.url === 'function' ? e.url() : e.url;
}

export function buildSearchUrl(e, q) {
  const tpl = engineTemplate(e);
  const url = tpl.includes('%s') ? tpl.replaceAll('%s', encodeURIComponent(q)) : tpl;
  return sanitizeUrl(url);
}

// 「@yt」→ 'youtube';找不到回傳 null
export function findByKeyword(kw, custom = []) {
  const k = normKeyword(kw);
  if (!k) return null;
  for (const [id, e] of Object.entries(ENGINES)) if (e.kw.includes(k)) return id;
  const c = custom.find(x => x.kw === k);
  return c ? c.id : null;
}
