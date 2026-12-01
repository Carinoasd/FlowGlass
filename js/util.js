// 流璃 FlowGlass — 共用工具
// 這裡只放純函式與極少量的 DOM 小工具,不持有任何應用程式狀態。

export const $ = id => document.getElementById(id);

export function debounce(fn, ms) {
  let tm;
  return (...a) => { clearTimeout(tm); tm = setTimeout(() => fn(...a), ms); };
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

// localStorage 滿了會丟例外;設定寫不進去不該讓整個頁面掛掉
export function saveJSON(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; }
  catch { return false; }
}

// 時間前綴 + 亂數:同一毫秒內連續新增也不會撞 id,且字典序 ≈ 建立順序
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const isPlainObject = v => {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

export const clampNum = (v, min, max, def) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);

export const isHex = v => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v);

export function hexToRgb(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [122, 184, 255];
}

/* ---------- 防 prototype pollution 的合併 ---------- */
// 匯入的備份檔、別的分頁寫進 localStorage 的內容都不可信:
// 一律略過 __proto__ / constructor / prototype,且型別不符就沿用預設值。
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// 深拷貝 JSON 型資料,沿路丟掉危險 key 與非 JSON 值
export function safeClone(v) {
  if (Array.isArray(v)) return v.map(safeClone);
  if (isPlainObject(v)) {
    const out = {};
    for (const k of Object.keys(v)) if (!UNSAFE_KEYS.has(k)) out[k] = safeClone(v[k]);
    return out;
  }
  if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint') return undefined;
  return v;
}

export function deepMerge(base, over) {
  if (over === undefined || over === null) return safeClone(base);
  if (isPlainObject(base)) {
    if (!isPlainObject(over)) return safeClone(base);      // 型別不符:保留預設
    const out = {};
    for (const k of Object.keys(base)) {
      if (UNSAFE_KEYS.has(k)) continue;
      out[k] = Object.hasOwn(over, k) ? deepMerge(base[k], over[k]) : safeClone(base[k]);
    }
    for (const k of Object.keys(over)) {
      if (UNSAFE_KEYS.has(k) || Object.hasOwn(out, k)) continue;
      out[k] = safeClone(over[k]);
    }
    return out;
  }
  if (Array.isArray(base)) return Array.isArray(over) ? safeClone(over) : safeClone(base);
  // 預設值是 null(例如座標、農曆尚未決定):接受任何值,交給 normalize 驗證
  if (base === null) return safeClone(over);
  return typeof over === typeof base ? over : base;
}

/* ---------- 網址 ---------- */
// 只放行 http/https。缺協定時補 https://。
// 擋掉 javascript: / data: 之類——新分頁是擴充功能的特權頁面,
// 而且 dock / 自訂引擎可以從匯入的備份檔整包灌進來,不能信任內容。
export function sanitizeUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const withProto = /^[a-z][a-z\d+.-]*:/i.test(s) ? s : 'https://' + s;
  let u;
  try { u = new URL(withProto); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.hostname) return null;
  return u.href;
}

// 判斷搜尋框裡的文字是不是「網址」,是的話回傳可直接前往的網址,否則 null。
// 規則刻意保守:有空白一律當搜尋;沒寫協定時頂級網域必須在清單內(或有 port),
// 避免把「node.js」「readme.txt」這種字誤判成網站。
const CCTLD = new Set(('ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bw by bz ' +
  'ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr ' +
  'ga gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp ' +
  'ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt ' +
  'mu mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru ' +
  'rw sa sb sc sd se sg sh si sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz ' +
  'ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw').split(' '));
const GTLD = new Set(('com net org edu gov mil int info biz name pro mobi asia tel travel jobs museum aero coop cat ' +
  'app dev page new blog cloud online site tech store shop xyz top club live news link design art wiki one icu fun ' +
  'space website lol moe ninja zone world today email digital media network studio games game social chat video ' +
  'music photo pics tools codes software systems agency academy global group team center life love work works ' +
  'rocks guru plus cafe fyi wtf tube google youtube gle goo foo ing meme run io ai').split(' '));

export function toNavigableUrl(input) {
  const s = String(input ?? '').trim();
  if (!s || s.length > 2048 || /\s/.test(s)) return null;
  if (/^https?:\/\//i.test(s)) return sanitizeUrl(s);
  // 其他協定(chrome:// file:// 等)擴充頁面無法直接導過去,當成搜尋
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(s)) return null;

  const local = /^(localhost|(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})|\[[\da-f:.]+\])(:\d{1,5})?([/?#].*)?$/i.exec(s);
  if (local) {
    if (local[2] !== undefined && [local[2], local[3], local[4], local[5]].some(n => +n > 255)) return null;
    return sanitizeUrl('http://' + s);
  }

  const m = /^((?:[\p{L}\p{N}](?:[\p{L}\p{N}-]{0,61}[\p{L}\p{N}])?\.)+)(\p{L}{2,63}|xn--[a-z\d-]{2,59})\.?(:\d{1,5})?([/?#].*)?$/iu.exec(s);
  if (!m) return null;
  const tld = m[2].toLowerCase();
  const known = GTLD.has(tld) || CCTLD.has(tld) || tld.startsWith('xn--') || /[^\x00-\x7f]/.test(tld);
  if (!known && !m[3]) return null;
  return sanitizeUrl('https://' + s);
}

/* ---------- 小提示(toast) ---------- */
let toastTimer = null;
export function toast(msg, ms = 2600) {
  const el = document.getElementById('toast');
  if (!el || !msg) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
