// 流璃 FlowGlass — 設定結構、驗證、遷移與儲存
// localStorage key 沿用 v1 的名稱(fg.settings.v1 等),舊資料直接讀得到;
// 結構差異靠 settings.schema 在記憶體中遷移,不會遺失任何既有設定。
import { LANGS } from './i18n.js';
import { deepMerge, isPlainObject, loadJSON, saveJSON, clampNum, isHex, sanitizeUrl, uid } from './util.js';
import { ENGINES, AI_ENGINE_ORDER, sanitizeEngines } from './engines.js';
import { PRESETS } from './presets.js';

export const LS = {
  settings: 'fg.settings.v1',
  dock: 'fg.dock.v1',
  notes: 'fg.notes.v1',
  history: 'fg.history.v1',
  ssIndex: 'fg.ssIndex',
  weatherCache: 'fg.weatherCache',
  pomo: 'fg.pomo.v2',
  pomoBeep: 'fg.pomoBeep',
  bootBg: 'fg.bootBg',
};

export const SCHEMA = 2;

export const WIDGET_IDS = ['w-greeting', 'w-clock', 'w-clock2', 'w-search', 'w-dock', 'w-notes', 'w-weather', 'w-pomo'];

export const DEFAULTS = {
  schema: SCHEMA,
  lang: null,
  glass: { blur: 18, opacity: 14, refract: 60, edge: true, parallax: true, entrance: true, engine: 'lens' },
  theme: { auto: true, accent: '#7ab8ff' },
  wallpaper: {
    kind: 'preset', presetId: 'aurora', customId: null, dim: 18,
    slideshow: { on: false, mode: 'newtab', minutes: 10 },
  },
  widgets: {
    // lunar: null = 還沒決定過,啟動時依介面語言決定(農曆字串只有中文,見 app.js main())
    clock:    { on: true, seconds: false, h24: true, lunar: null, size: 100, card: true, date: true,
                parts: { digital: true, minimal: false, flip: false, analog: false } },
    greeting: { on: true, name: '' },
    search:   { on: true, engine: 'google', history: true,
                aiBtn: true, aiEngine: 'googleai', lens: false, voice: false, custom: [] },
    dock:     { on: true },
    notes:    { on: false },
    pomo:     { on: false, work: 25, rest: 5 },
    // autoGeo:城市留空時自動定位;geoAt:上次定位時間,超過 TTL 會重新定位
    weather:  { on: false, place: '', lat: null, lon: null, autoGeo: true, geoAt: 0, unit: 'c' },
    clock2:   { on: false, size: 100, card: true },
  },
  layout: {},
};

const pick = (v, allowed, def) => (allowed.includes(v) ? v : def);
const bool = (v, def) => (typeof v === 'boolean' ? v : def);
const coord = (v, lim) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim ? Math.round(v * 100) / 100 : null);

// 把任意來源(localStorage、別的分頁、匯入檔)的設定整理成合法結構
export function normalizeSettings(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const s = deepMerge(DEFAULTS, src);
  const oldSchema = typeof src.schema === 'number' ? src.schema : 1;

  /* ---- 遷移 ---- */
  // v1.5 之前:時鐘單選 style → 可堆疊 parts
  const c = s.widgets.clock;
  if ('style' in c) {
    const p = { digital: false, minimal: false, flip: false, analog: false };
    if (c.style in p) p[c.style] = true; else p.digital = true;
    if (!isPlainObject(src.widgets?.clock?.parts)) c.parts = p;
    delete c.style;
  }
  // v1.x:自動定位的座標被永久寫死。改成 autoGeo + 過期時間,首次啟動就重新定位
  const w = s.widgets.weather;
  if (oldSchema < 2) {
    const rawW = isPlainObject(src.widgets?.weather) ? src.widgets.weather : {};
    if (!Object.hasOwn(rawW, 'autoGeo')) w.autoGeo = !String(w.place ?? '').trim();
    if (!Object.hasOwn(rawW, 'geoAt')) w.geoAt = 0;
  }
  s.schema = SCHEMA;

  /* ---- 驗證 ---- */
  s.lang = LANGS.includes(s.lang) ? s.lang : null;

  const g = s.glass;
  g.blur = clampNum(g.blur, 0, 40, 18);
  g.opacity = clampNum(g.opacity, 2, 45, 14);
  g.refract = clampNum(g.refract, 0, 140, 60);
  g.edge = bool(g.edge, true);
  g.parallax = bool(g.parallax, true);
  g.entrance = bool(g.entrance, true);
  g.engine = pick(g.engine, ['lens', 'noise'], 'lens');

  s.theme.auto = bool(s.theme.auto, true);
  if (!isHex(s.theme.accent)) s.theme.accent = DEFAULTS.theme.accent;   // 擋 CSS 注入

  const wp = s.wallpaper;
  wp.kind = pick(wp.kind, ['preset', 'custom'], 'preset');
  if (!PRESETS.some(p => p.id === wp.presetId)) wp.presetId = 'aurora';
  wp.customId = typeof wp.customId === 'string' && /^[\w-]{1,40}$/.test(wp.customId) ? wp.customId : null;
  if (wp.kind === 'custom' && !wp.customId) wp.kind = 'preset';
  wp.dim = clampNum(wp.dim, 0, 70, 18);
  wp.slideshow.on = bool(wp.slideshow.on, false);
  wp.slideshow.mode = pick(wp.slideshow.mode, ['newtab', 'interval'], 'newtab');
  wp.slideshow.minutes = Math.round(clampNum(wp.slideshow.minutes, 1, 720, 10));

  const W = s.widgets;
  for (const k of Object.keys(DEFAULTS.widgets)) W[k].on = bool(W[k].on, DEFAULTS.widgets[k].on);
  for (const k of ['seconds', 'h24', 'card', 'date']) c[k] = bool(c[k], DEFAULTS.widgets.clock[k]);
  c.lunar = typeof c.lunar === 'boolean' ? c.lunar : null;
  c.size = clampNum(c.size, 50, 130, 100);
  for (const k of Object.keys(DEFAULTS.widgets.clock.parts)) c.parts[k] = bool(c.parts[k], k === 'digital');
  W.clock2.size = clampNum(W.clock2.size, 50, 140, 100);
  W.clock2.card = bool(W.clock2.card, true);
  W.greeting.name = String(W.greeting.name ?? '').slice(0, 20);

  const sr = W.search;
  sr.custom = sanitizeEngines(sr.custom);
  const validEngine = id => Object.hasOwn(ENGINES, id) || sr.custom.some(x => x.id === id);
  if (!validEngine(sr.engine)) sr.engine = 'google';
  sr.aiEngine = pick(sr.aiEngine, AI_ENGINE_ORDER, 'googleai');
  for (const k of ['history', 'aiBtn', 'lens', 'voice']) sr[k] = bool(sr[k], DEFAULTS.widgets.search[k]);

  W.pomo.work = Math.round(clampNum(W.pomo.work, 1, 120, 25));
  W.pomo.rest = Math.round(clampNum(W.pomo.rest, 1, 60, 5));

  w.place = String(w.place ?? '').slice(0, 80);
  w.lat = coord(w.lat, 90);
  w.lon = coord(w.lon, 180);
  if (w.lat === null || w.lon === null) w.lat = w.lon = null;
  w.autoGeo = bool(w.autoGeo, true);
  w.geoAt = clampNum(w.geoAt, 0, Number.MAX_SAFE_INTEGER, 0);
  w.unit = pick(w.unit, ['c', 'f'], 'c');

  const layout = {};
  if (isPlainObject(s.layout)) {
    for (const id of WIDGET_IDS) {
      const p = s.layout[id];
      if (isPlainObject(p) && Number.isFinite(p.x) && Number.isFinite(p.y)) {
        layout[id] = { x: clampNum(p.x, 0, 100, 0), y: clampNum(p.y, 0, 100, 0) };
      }
    }
  }
  s.layout = layout;
  return s;
}

/* ---------- 全域設定物件(原地修改,所有模組共用同一份) ---------- */
export const S = normalizeSettings(loadJSON(LS.settings, {}));

// 用別處來的設定整個替換 S 的內容(多分頁同步)
export function replaceSettings(raw) {
  const n = normalizeSettings(raw);
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, n);
}

let saveTimer = null;
export function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; saveJSON(LS.settings, S); }, 250);
}

// 立刻寫入,不等 debounce。新分頁的壽命可能只有幾十毫秒
// (Ctrl+T 之後馬上輸入網址就離開),等 250ms 會直接掉設定。
export function flushSettings() {
  if (saveTimer === null) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  saveJSON(LS.settings, S);
}

export function saveSettingsNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  saveJSON(LS.settings, S);
}

// 別的分頁剛寫入新設定時,丟掉本分頁還沒寫出去的舊版本,避免互相覆寫
export function cancelPendingSave() {
  clearTimeout(saveTimer);
  saveTimer = null;
}

/* ---------- Dock 資料 ---------- */
// 自訂圖示:Emoji / 短文字(最多 2 個字素),或本機選的點陣圖 data URL(不接受 SVG)
export function sanitizeIcon(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  if (s.startsWith('data:')) {
    return s.length <= 120000 && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(s) ? s : null;
  }
  let out = '';
  if (typeof Intl.Segmenter === 'function') {
    let n = 0;
    for (const { segment } of new Intl.Segmenter().segment(s)) { if (n++ >= 2) break; out += segment; }
  } else {
    out = [...s].slice(0, 2).join('');
  }
  return out.slice(0, 16) || null;
}

export function sanitizeDock(list) {
  if (!Array.isArray(list)) return [];
  const ids = new Set();
  return list.reduce((out, x) => {
    if (!isPlainObject(x) || out.length >= 200) return out;
    const url = sanitizeUrl(x.url);
    if (!url) return out;
    let id = typeof x.id === 'string' || typeof x.id === 'number' ? String(x.id).slice(0, 40) : '';
    if (!id || ids.has(id)) id = uid();
    ids.add(id);
    const item = { id, title: String(x.title ?? '').slice(0, 60) || new URL(url).hostname, url };
    const icon = sanitizeIcon(x.icon);
    if (icon) item.icon = icon;
    out.push(item);
    return out;
  }, []);
}

export function sanitizeHistory(list) {
  if (!Array.isArray(list)) return [];
  return list.filter(x => typeof x === 'string' && x.trim()).map(x => x.slice(0, 500)).slice(0, 60);
}
