// ============ 流璃 FlowGlass — 主程式 v2 ============
import { t, setLang, getLang, detectLang, applyI18n, shortLang, UI_LOCALE } from './i18n.js';
import {
  putWallpaper, getWallpaper, getWallpaperMeta, getAllWallpaperMeta, getAllWallpaperIds, deleteWallpaper,
} from './db.js';
import { lunarInfo } from './lunar.js';
import { PRESETS, getPreset } from './presets.js';
import { $, debounce, sleep, loadJSON, saveJSON, sanitizeUrl, hexToRgb, isHex, isPlainObject, uid, toast } from './util.js';
import {
  S, LS, WIDGET_IDS, normalizeSettings, replaceSettings, saveSettings, flushSettings, saveSettingsNow,
  cancelPendingSave, sanitizeDock, sanitizeIcon, sanitizeHistory,
} from './state.js';
import {
  initSearch, syncSearchUI, reloadHistory, getHistory, relocalizeSearch, closeEngineMenu,
} from './search.js';

/* ---------- 常數 ---------- */
// 上傳桌布上限:再大就會嚴重拖慢開新分頁,也吃爆硬碟
const MAX_UPLOAD = 200 * 1024 * 1024;
const VIDEO_TYPES = ['video/mp4', 'video/webm'];
const GEO_TTL = 6 * 3600 * 1000;     // 自動定位座標的有效期
const WX_TTL = 30 * 60 * 1000;       // 天氣快取
const THUMB_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;

// 站台清單:key = 需翻譯的服務名,title = 品牌名(各語言相同);wiki = 依語言換子網域
const SITES = {
  drive:     { key: 'site.drive',      url: 'https://drive.google.com' },
  maps:      { key: 'site.maps',       url: 'https://maps.google.com' },
  translate: { key: 'site.translate',  url: 'https://translate.google.com' },
  calendar:  { key: 'site.calendar',   url: 'https://calendar.google.com' },
  photos:    { key: 'site.photos',     url: 'https://photos.google.com' },
  docs:      { key: 'site.docs',       url: 'https://docs.google.com' },
  keep:      { title: 'Google Keep',   url: 'https://keep.google.com' },
  meet:      { title: 'Google Meet',   url: 'https://meet.google.com' },
  gmail:     { title: 'Gmail',         url: 'https://mail.google.com' },
  youtube:   { title: 'YouTube',       url: 'https://www.youtube.com' },
  github:    { title: 'GitHub',        url: 'https://github.com' },
  wikipedia: { key: 'site.wikipedia',  wiki: true },
};

const siteTitle = s => (s.key ? t(s.key) : s.title);
const siteUrl = s => (s.wiki ? `https://${shortLang()}.wikipedia.org` : s.url);

// 首次使用的預設 Dock(語言決定後才產生,所以寫成函式)
const defaultDock = () => ['youtube', 'github', 'gmail', 'wikipedia'].map((k, i) => ({
  id: 'd' + (i + 1),
  title: siteTitle(SITES[k]),
  url: siteUrl(SITES[k]),
}));

// 「新增捷徑」視窗裡的常用服務清單(點一下加入,自己選)
const PRESET_SITE_KEYS = [
  'drive', 'maps', 'translate', 'calendar', 'photos', 'docs',
  'keep', 'meet', 'gmail', 'youtube', 'github', 'wikipedia',
];

/* ---------- 狀態 ---------- */
let dock = [];
let library = [];              // 桌布 meta(含縮圖);打開設定面板時才載入
let libraryLoaded = false;
let wallpaperIds = null;       // 輪播用的 id 清單(不含縮圖)
let currentObjectUrl = null;
let currentMeta = null;        // 目前顯示中的自訂桌布 meta
let shownWallpaperKey = '';
let wpToken = 0;

const scheduleClamp = debounce(() => clampPlaced(), 120);

function initDockData() {
  const saved = loadJSON(LS.dock, null);
  if (!Array.isArray(saved)) {
    dock = defaultDock();
    saveJSON(LS.dock, dock);
    return;
  }
  dock = sanitizeDock(saved);
  // v1.1 曾自動補入 Google 服務,現改為自選制:把當時自動加的項目收回
  if (localStorage.getItem('fg.dockDefaultsV2')) {
    dock = dock.filter(x => !String(x.id).startsWith('v2d'));
    localStorage.removeItem('fg.dockDefaultsV2');
  }
  if (dock.length !== saved.length) saveJSON(LS.dock, dock);
}

const saveDock = () => saveJSON(LS.dock, dock);

/* ============================================================
   玻璃 / 主題
   ============================================================ */
function applyGlass() {
  const g = S.glass;
  const root = document.documentElement.style;
  const cls = document.body.classList;
  root.setProperty('--blur', g.blur + 'px');
  root.setProperty('--glass-a', (g.opacity / 100).toFixed(3));
  cls.toggle('edge', g.edge);
  cls.toggle('no-parallax', !g.parallax);
  cls.toggle('entrance', g.entrance);
  // 折射:0 = 關閉 SVG 鏈,退回純 CSS blur;engine 決定用液態透鏡或經典波紋
  cls.toggle('refract', g.refract > 0);
  cls.toggle('noise', g.engine === 'noise');
  const sd = String(Math.max(0.01, g.blur * 0.75));
  for (const id of ['fg-disp', 'fg-disp2']) $(id).setAttribute('scale', String(g.refract));
  for (const id of ['fg-blur', 'fg-blur2']) $(id).setAttribute('stdDeviation', sd);
  if (!g.parallax) {
    root.setProperty('--px', '0');
    root.setProperty('--py', '0');
  }
}

function applyAccent(hex) {
  if (!isHex(hex)) return;
  const [r, g, b] = hexToRgb(hex);
  const root = document.documentElement.style;
  root.setProperty('--accent', hex);
  root.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, .35)`);
}

function setTextTone(bright) {
  document.body.classList.toggle('dark-text', !!bright);
}

// 從畫面元素取主色與亮度
function sampleColor(el) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 48;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(el, 0, 0, 48, 48);
    const { data } = ctx.getImageData(0, 0, 48, 48);
    const buckets = new Array(24).fill(0);
    const bucketRGB = Array.from({ length: 24 }, () => [0, 0, 0, 0]);
    let luma = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      luma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = mx === 0 ? 0 : (mx - mn) / mx;
      if (sat < 0.18 || mx < 40 || mx > 245) continue;
      let h;
      const d = mx - mn;
      if (d === 0) h = 0;
      else if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h = Math.round(((h * 60) + 360) % 360);
      const bi = Math.floor(h / 15);
      const w = sat * sat;
      buckets[bi] += w;
      bucketRGB[bi][0] += r * w; bucketRGB[bi][1] += g * w;
      bucketRGB[bi][2] += b * w; bucketRGB[bi][3] += w;
    }
    luma /= data.length / 4;
    let best = -1, bi = 0;
    buckets.forEach((v, i) => { if (v > best) { best = v; bi = i; } });
    let accent = null;
    if (best > 0.5) {
      const [r, g, b, w] = bucketRGB[bi];
      // 拉高亮度做成柔和主題色
      const rr = Math.min(255, Math.round(r / w * 0.6 + 110));
      const gg = Math.min(255, Math.round(g / w * 0.6 + 110));
      const bb = Math.min(255, Math.round(b / w * 0.6 + 110));
      accent = '#' + [rr, gg, bb].map(x => x.toString(16).padStart(2, '0')).join('');
    }
    return { accent, bright: luma > 165 };
  } catch {
    return { accent: null, bright: false };
  }
}

function sampleDataUrl(src) {
  return new Promise(resolve => {
    const im = new Image();
    im.onload = () => resolve(sampleColor(im));
    im.onerror = () => resolve({ accent: null, bright: false });
    im.src = src;
  });
}

function autoColorFromCurrent() {
  const wp = S.wallpaper;
  if (wp.kind === 'preset') {
    const p = getPreset(wp.presetId);
    if (S.theme.auto) applyAccent(p.accent);
    setTextTone(p.bright);
    return;
  }
  const img = $('wp-img'), vid = $('wp-video');
  const el = !img.hidden ? img : (!vid.hidden ? vid : null);
  if (!el) return;
  const run = () => {
    const { accent, bright } = sampleColor(el);
    if (S.theme.auto && accent) applyAccent(accent);
    setTextTone(bright);
  };
  if (el === img) { if (img.complete) run(); else img.addEventListener('load', run, { once: true }); }
  else if (vid.readyState >= 2) run();
  else vid.addEventListener('loadeddata', run, { once: true });
}

function applyTheme() {
  if (!S.theme.auto) applyAccent(S.theme.accent);
  autoColorFromCurrent();
}

/* ============================================================
   桌布
   ============================================================ */
const wallpaperKey = () => (S.wallpaper.kind === 'preset' ? 'p:' + S.wallpaper.presetId : 'c:' + S.wallpaper.customId);

function stopVideo(vid) {
  vid.pause();
  vid.removeAttribute('src');
  vid.load();
}

async function showWallpaper(fade = false, force = false) {
  if (!force && wallpaperKey() === shownWallpaperKey) { applyTheme(); markSelectedThumbs(); return; }
  const token = ++wpToken;
  const layer = $('wp-layer');
  if (fade) {
    layer.classList.add('fading');
    await sleep(420);
    if (token !== wpToken) return;
  }
  await swapWallpaper(token);
  if (fade && token === wpToken) layer.classList.remove('fading');
}

async function swapWallpaper(token) {
  const wp = S.wallpaper;
  const img = $('wp-img'), vid = $('wp-video'), pre = $('wp-preset');
  const prevUrl = currentObjectUrl;

  if (wp.kind === 'custom') {
    let rec = null;
    try { rec = await getWallpaper(wp.customId); } catch { rec = null; }
    if (token !== wpToken) return;
    if (!rec || !rec.blob) {          // 桌布遺失 → 退回預設
      wp.kind = 'preset';
      wp.customId = null;
      saveSettings();
      return swapWallpaper(token);
    }
    const url = URL.createObjectURL(rec.blob);
    const { blob, ...meta } = rec;
    // 原圖解碼前先把縮圖墊在底下,不會閃黑
    if (meta.thumb && THUMB_RE.test(meta.thumb)) {
      pre.style.background = `url("${meta.thumb}") center / cover no-repeat #0c0e14`;
      pre.hidden = false;
    }
    if (String(meta.type).startsWith('video')) {
      img.hidden = true;
      img.removeAttribute('src');
      vid.src = url;
      vid.hidden = false;
      if (!document.hidden) vid.play().catch(() => {});
      else vid.pause();
    } else {
      stopVideo(vid);
      vid.hidden = true;
      img.src = url;
      try { await img.decode(); } catch { /* 解碼失敗仍顯示,交給瀏覽器 */ }
      if (token !== wpToken) { URL.revokeObjectURL(url); return; }
      img.hidden = false;
    }
    currentObjectUrl = url;
    currentMeta = meta;
  } else {
    stopVideo(vid);
    vid.hidden = true;
    img.hidden = true;
    img.removeAttribute('src');
    pre.style.background = getPreset(wp.presetId).css;
    pre.hidden = false;
    currentObjectUrl = null;
    currentMeta = null;
  }
  if (prevUrl && prevUrl !== currentObjectUrl) URL.revokeObjectURL(prevUrl);
  shownWallpaperKey = wallpaperKey();
  applyTheme();
  markSelectedThumbs();
  scheduleBootBg();
}

function applyDim() {
  document.documentElement.style.setProperty('--wp-dim', (S.wallpaper.dim / 100).toFixed(2));
}

/* ---- 冷啟動底圖快取(fg.bootBg) ----
   記下「下一次開新分頁會看到的桌布」的預設 CSS 或縮圖,boot.js 在首繪前同步套用。
   newtab 輪播模式下預測的是下一張,而不是現在這張。 */
let bootBgTimer = null;
function scheduleBootBg() {
  clearTimeout(bootBgTimer);
  bootBgTimer = setTimeout(() => { saveBootBg().catch(() => {}); }, 700);
}

async function saveBootBg() {
  let target = { kind: S.wallpaper.kind, id: S.wallpaper.kind === 'preset' ? S.wallpaper.presetId : S.wallpaper.customId };
  const ss = S.wallpaper.slideshow;
  if (ss.on && ss.mode === 'newtab') {
    const pool = await slideshowPool();
    if (pool.length >= 2) target = pool[nextSlideIndex(pool.length)];
  }
  let data = null;
  if (target.kind === 'preset') {
    const p = getPreset(target.id);
    data = { css: p.css.replace(/\s+/g, ' ').trim(), bright: p.bright, accent: p.accent };
  } else {
    const meta = currentMeta && currentMeta.id === target.id ? currentMeta : await getWallpaperMeta(target.id);
    if (meta && meta.thumb && THUMB_RE.test(meta.thumb)) {
      const { accent, bright } = await sampleDataUrl(meta.thumb);
      data = { thumb: meta.thumb, bright, accent };
    }
  }
  const json = JSON.stringify(data);
  try {
    if (localStorage.getItem(LS.bootBg) !== json) localStorage.setItem(LS.bootBg, json);
  } catch { /* 空間不足:下次開分頁頂多閃一下 */ }
}

/* ---- 上傳 ---- */
function drawThumb(src, w, h) {
  if (!w || !h) return null;
  const c = document.createElement('canvas');
  c.width = 280; c.height = 175;
  const s = Math.max(280 / w, 175 / h);
  const dw = w * s, dh = h * s;
  c.getContext('2d').drawImage(src, (280 - dw) / 2, (175 - dh) / 2, dw, dh);
  return c.toDataURL('image/jpeg', 0.72);
}

function makeImageThumb(blob) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => {
      let out = null;
      try { out = drawThumb(im, im.naturalWidth, im.naturalHeight); } catch { out = null; }
      URL.revokeObjectURL(url);
      resolve(out);
    };
    im.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    im.src = url;
  });
}

// 異常影片可能永遠不觸發 loadeddata/seeked:5 秒沒結果就放棄縮圖,上傳鈕不會卡在「處理中…」
function makeVideoThumb(blob) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(blob);
    const v = document.createElement('video');
    let settled = false;
    const finish = val => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), 5000);
    v.muted = true;
    v.preload = 'auto';
    v.playsInline = true;
    v.addEventListener('loadeddata', () => {
      const d = v.duration;
      v.currentTime = Number.isFinite(d) && d > 0 ? Math.min(0.5, d / 2) : 0;
    }, { once: true });
    v.addEventListener('seeked', () => {
      try { finish(drawThumb(v, v.videoWidth, v.videoHeight)); } catch { finish(null); }
    }, { once: true });
    v.addEventListener('error', () => finish(null), { once: true });
    v.src = url;
  });
}

function setUploadBusy(busy) {
  $('wpUploadLabel').textContent = busy ? t('wp.processing') : t('wp.upload');
  document.querySelector('.file-btn').classList.toggle('busy', busy);
}

const isWallpaperFile = f => !!f && (f.type.startsWith('image/') || VIDEO_TYPES.includes(f.type));

async function handleUpload(file) {
  if (!file) return;
  if (!isWallpaperFile(file)) { toast(t('wp.badType')); return; }
  if (file.size > MAX_UPLOAD) { toast(t('wp.tooBig')); return; }
  const isVideo = file.type.startsWith('video');
  setUploadBusy(true);
  try {
    const thumb = isVideo ? await makeVideoThumb(file) : await makeImageThumb(file);
    if (!isVideo && !thumb) throw new Error('image decode failed');
    const rec = {
      id: uid(),
      name: String(file.name || '').slice(0, 120),
      type: file.type,
      blob: file,
      thumb,
      added: Date.now(),
    };
    await putWallpaper(rec);
    wallpaperIds = null;
    S.wallpaper.kind = 'custom';
    S.wallpaper.customId = rec.id;
    saveSettings();
    await refreshLibrary();
    await showWallpaper(true);
    toast(t('wp.saved'));
  } catch {
    toast(t('wp.saveErr'));
  } finally {
    setUploadBusy(false);
  }
}

/* ---- 縮圖庫 ---- */
function renderPresets() {
  const grid = $('presetGrid');
  grid.textContent = '';
  for (const p of PRESETS) {
    const d = document.createElement('button');
    d.type = 'button';
    d.className = 'thumb';
    d.dataset.preset = p.id;
    d.style.background = p.css;
    d.title = t(p.nameKey);
    d.setAttribute('aria-label', t(p.nameKey));
    const nm = document.createElement('span');
    nm.className = 'th-name';
    nm.textContent = t(p.nameKey);
    d.appendChild(nm);
    d.addEventListener('click', () => {
      S.wallpaper.kind = 'preset';
      S.wallpaper.presetId = p.id;
      saveSettings();
      showWallpaper(true);
    });
    grid.appendChild(d);
  }
  markSelectedThumbs();
}

async function refreshLibrary() {
  try { library = await getAllWallpaperMeta(); } catch { library = []; }
  libraryLoaded = true;
  renderLibrary();
}

function ensureLibrary() {
  if (!libraryLoaded) refreshLibrary();
}

function renderLibrary() {
  const grid = $('libGrid');
  grid.textContent = '';
  for (const rec of library) {
    const d = document.createElement('div');
    d.className = 'thumb';
    d.dataset.custom = rec.id;
    d.title = rec.name;
    d.tabIndex = 0;
    d.setAttribute('role', 'button');
    d.setAttribute('aria-label', rec.name || 'wallpaper');
    if (rec.thumb && THUMB_RE.test(rec.thumb)) {
      const im = document.createElement('img');
      im.src = rec.thumb;
      im.alt = '';
      d.appendChild(im);
    }
    if (String(rec.type).startsWith('video')) {
      const v = document.createElement('span');
      v.className = 'th-vid'; v.textContent = '▶';
      d.appendChild(v);
    }
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'th-del'; del.textContent = '✕';
    del.title = t('set.delete');
    del.setAttribute('aria-label', t('set.delete'));
    del.addEventListener('click', async e => {
      e.stopPropagation();
      try { await deleteWallpaper(rec.id); } catch { /* 已不存在 */ }
      wallpaperIds = null;
      if (S.wallpaper.customId === rec.id) {
        S.wallpaper.kind = 'preset'; S.wallpaper.customId = null;
        saveSettings(); showWallpaper(true);
      }
      refreshLibrary();
    });
    d.appendChild(del);
    const choose = () => {
      S.wallpaper.kind = 'custom';
      S.wallpaper.customId = rec.id;
      saveSettings();
      showWallpaper(true);
    };
    d.addEventListener('click', choose);
    d.addEventListener('keydown', e => {
      if (e.target === d && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(); }
    });
    grid.appendChild(d);
  }
  markSelectedThumbs();
}

function markSelectedThumbs() {
  const wp = S.wallpaper;
  document.querySelectorAll('.thumb').forEach(el => {
    const sel = wp.kind === 'preset'
      ? el.dataset.preset === wp.presetId
      : el.dataset.custom === wp.customId;
    el.classList.toggle('selected', sel);
  });
}

/* ---- 輪播 ---- */
let ssTimer = null;
let ssNextAt = 0;

async function slideshowPool() {
  if (!wallpaperIds) {
    try { wallpaperIds = await getAllWallpaperIds(); } catch { wallpaperIds = []; }
  }
  // 自己上傳的桌布優先;一張都沒上傳時就輪內建預設,免得開了輪播卻毫無反應
  return wallpaperIds.length > 0
    ? wallpaperIds.map(id => ({ kind: 'custom', id }))
    : PRESETS.map(p => ({ kind: 'preset', id: p.id }));
}

function nextSlideIndex(len) {
  const idx = parseInt(localStorage.getItem(LS.ssIndex) || '-1', 10);
  return ((Number.isFinite(idx) ? idx : -1) + 1) % len;
}

async function advanceSlideshow(fade) {
  const pool = await slideshowPool();
  if (pool.length < 2) return false;
  const idx = nextSlideIndex(pool.length);
  localStorage.setItem(LS.ssIndex, String(idx));
  const p = pool[idx];
  S.wallpaper.kind = p.kind;
  if (p.kind === 'custom') S.wallpaper.customId = p.id;
  else S.wallpaper.presetId = p.id;
  saveSettings();
  await showWallpaper(fade);
  return true;
}

// 定時輪播:分頁在背景時暫停,回到前景若已逾時就立刻換一張
function armSlideshow() {
  clearTimeout(ssTimer);
  ssTimer = null;
  const ss = S.wallpaper.slideshow;
  if (!ss.on || ss.mode !== 'interval' || document.hidden) return;
  ssTimer = setTimeout(async () => {
    await advanceSlideshow(true);
    ssNextAt = Date.now() + ss.minutes * 60000;
    armSlideshow();
  }, Math.max(0, ssNextAt - Date.now()));
}

// 回傳 true 表示已經自己換過桌布了,呼叫端不必再畫一次
async function setupSlideshow(initial = false) {
  clearTimeout(ssTimer);
  ssTimer = null;
  const ss = S.wallpaper.slideshow;
  if (!ss.on) return false;
  if (ss.mode === 'newtab') return initial ? advanceSlideshow(false) : false;
  ssNextAt = Date.now() + ss.minutes * 60000;
  armSlideshow();
  return false;
}

/* ============================================================
   視差
   ============================================================ */
function initParallax() {
  let raf = 0, lx = 0, ly = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  window.addEventListener('mousemove', e => {
    // 關閉視差時完全不寫 CSS 變數,零樣式重算
    if (!S.glass.parallax || reduce.matches) return;
    lx = e.clientX; ly = e.clientY;
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      const root = document.documentElement.style;
      root.setProperty('--px', ((lx / innerWidth - 0.5) * 2).toFixed(3));
      root.setProperty('--py', ((ly / innerHeight - 0.5) * 2).toFixed(3));
    });
  }, { passive: true });
}

/* ============================================================
   拖拉佈局
   ============================================================ */
function applyLayout() {
  for (const id of WIDGET_IDS) {
    const w = $(id);
    if (!w) continue;
    const pos = S.layout[id];
    if (pos) {
      w.classList.add('placed');
      w.style.transform = 'none';
      w.style.left = pos.x + '%';
      w.style.top = pos.y + '%';
      w.style.right = 'auto';
    } else if (w.classList.contains('placed')) {
      w.classList.remove('placed');
      w.style.left = w.style.top = w.style.right = w.style.transform = '';
    }
  }
  clampPlaced();
}

// 換螢幕解析度或縮小視窗時,把跑出畫面的元件拉回來(只修正畫面,不改存檔位置)
function clampPlaced() {
  const M = 4;
  for (const w of document.querySelectorAll('.widget.placed')) {
    if (w.classList.contains('dragging-w')) continue;
    const pos = S.layout[w.id];
    if (!pos) continue;
    w.style.left = pos.x + '%';
    w.style.top = pos.y + '%';
    const r = w.getBoundingClientRect();
    if (!r.width && !r.height) continue;          // 隱藏中
    const x = Math.min(Math.max(r.left, M), Math.max(M, innerWidth - r.width - M));
    const y = Math.min(Math.max(r.top, M), Math.max(M, innerHeight - r.height - M));
    if (Math.abs(x - r.left) > 0.5) w.style.left = x + 'px';
    if (Math.abs(y - r.top) > 0.5) w.style.top = y + 'px';
  }
}

function initDrag() {
  document.querySelectorAll('.drag-handle').forEach(handle => {
    handle.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return;
      e.preventDefault();
      const w = handle.closest('.widget');
      const rect = w.getBoundingClientRect();
      const pid = e.pointerId;
      try { handle.setPointerCapture(pid); } catch { /* 舊瀏覽器 */ }
      w.classList.add('placed', 'dragging-w');
      w.style.transform = 'none';
      w.style.right = 'auto';
      w.style.left = rect.left + 'px';
      w.style.top = rect.top + 'px';
      document.body.classList.add('dragging');
      const ox = e.clientX - rect.left, oy = e.clientY - rect.top;
      let ended = false;

      const move = ev => {
        if (ev.pointerId !== pid) return;
        const x = Math.min(Math.max(ev.clientX - ox, 4), Math.max(4, innerWidth - rect.width - 4));
        const y = Math.min(Math.max(ev.clientY - oy, 4), Math.max(4, innerHeight - rect.height - 4));
        w.style.left = x + 'px';
        w.style.top = y + 'px';
      };
      // pointerup / pointercancel / 失去 capture 都要收尾,body.dragging 才不會卡住
      const end = ev => {
        if (ended || (ev && ev.pointerId !== pid)) return;
        ended = true;
        handle.removeEventListener('pointermove', move);
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.removeEventListener(type, end);
        try { handle.releasePointerCapture(pid); } catch { /* 已釋放 */ }
        document.body.classList.remove('dragging');
        w.classList.remove('dragging-w');
        const r = w.getBoundingClientRect();
        S.layout[w.id] = {
          x: +(r.left / innerWidth * 100).toFixed(2),
          y: +(r.top / innerHeight * 100).toFixed(2),
        };
        w.style.left = S.layout[w.id].x + '%';
        w.style.top = S.layout[w.id].y + '%';
        saveSettings();
      };
      handle.addEventListener('pointermove', move);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, end);
    });
  });
}

function resetLayout() {
  S.layout = {};
  saveSettings();
  applyLayout();
}

/* ============================================================
   時鐘 / 問候
   ============================================================ */
let lastLunarKey = '';
let lastDateText = '';

// Intl.DateTimeFormat 建構成本不低,而 tickClock 每秒跑一次 → 快取起來,
// 語言或時鐘設定變動時再丟掉重建。
let fmtCache = { key: '', time: null, date: null };

function clockFormatters() {
  const c = S.widgets.clock;
  const locale = UI_LOCALE[getLang()] || 'en-US';
  const key = `${locale}|${c.h24}|${c.seconds}`;
  if (fmtCache.key !== key) {
    const opts = { hour: '2-digit', minute: '2-digit', hour12: !c.h24 };
    if (c.seconds) opts.second = '2-digit';
    fmtCache = {
      key,
      time: new Intl.DateTimeFormat(locale, opts),
      date: new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }),
    };
  }
  return fmtCache;
}

function invalidateFormatters() {
  fmtCache.key = '';
  lastDateText = '';
  lastLunarKey = '';
}

function applyClockStyle() {
  const c = S.widgets.clock;
  const p = c.parts;
  $('clockTime').hidden = !p.digital;
  $('clockMini').hidden = !p.minimal;
  $('clockFlip').hidden = !p.flip;
  // SVG 元素沒有 .hidden 屬性(設了只是 JS expando),必須直接切換 attribute
  $('clockAnalog').toggleAttribute('hidden', !p.analog);
  // 配件:大小 / 玻璃卡片 / 日期行
  const inner = document.querySelector('#w-clock .w-inner');
  inner.style.zoom = c.size / 100;
  inner.classList.toggle('glass', c.card);
  inner.classList.toggle('no-card', !c.card);
  $('clockDate').hidden = !c.date;
  // 獨立翻頁小時鐘
  const c2 = S.widgets.clock2;
  const inner2 = document.querySelector('#w-clock2 .w-inner');
  inner2.style.zoom = c2.size / 100;
  inner2.classList.toggle('glass', c2.card);
  inner2.classList.toggle('no-card', !c2.card);
  scheduleClamp();
}

function buildAnalogTicks() {
  const g = $('analogTicks');
  const NS = 'http://www.w3.org/2000/svg';
  for (let i = 0; i < 12; i++) {
    const line = document.createElementNS(NS, 'line');
    const major = i % 3 === 0;
    line.setAttribute('x1', '100'); line.setAttribute('y1', '12');
    line.setAttribute('x2', '100'); line.setAttribute('y2', major ? '22' : '18');
    line.setAttribute('class', 'tickmark');
    line.setAttribute('transform', `rotate(${i * 30} 100 100)`);
    g.appendChild(line);
  }
}

function setFlip(id, val) {
  const el = $(id);
  const span = el.firstElementChild;
  if (span.textContent !== val) {
    span.textContent = val;
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
  }
}

function tickClock() {
  const now = new Date();
  const c = S.widgets.clock;
  const fmt = clockFormatters();
  const p = c.parts;

  if (c.on) {
    if (p.digital || p.minimal) {
      const txt = fmt.time.format(now);
      if (p.digital) $('clockTime').textContent = txt;
      if (p.minimal) $('clockMini').textContent = txt;
    }
    if (p.flip) {
      let h = now.getHours();
      if (!c.h24) h = h % 12 || 12;
      setFlip('fcH', String(h).padStart(2, '0'));
      setFlip('fcM', String(now.getMinutes()).padStart(2, '0'));
      $('fcS').hidden = $('fcSsep').hidden = !c.seconds;
      if (c.seconds) setFlip('fcS', String(now.getSeconds()).padStart(2, '0'));
    }
    if (p.analog) {
      const h = now.getHours() % 12, m = now.getMinutes(), s = now.getSeconds();
      $('handH').setAttribute('transform', `rotate(${(h + m / 60) * 30} 100 100)`);
      $('handM').setAttribute('transform', `rotate(${(m + s / 60) * 6} 100 100)`);
      $('handS').toggleAttribute('hidden', !c.seconds);
      if (c.seconds) $('handS').setAttribute('transform', `rotate(${s * 6} 100 100)`);
    }
    const dateText = fmt.date.format(now);
    if (dateText !== lastDateText) {
      lastDateText = dateText;
      $('clockDate').textContent = dateText;
    }
    const lunarEl = $('clockLunar');
    if (c.lunar) {
      const key = now.toDateString() + getLang();
      if (lastLunarKey !== key) {
        lastLunarKey = key;
        const { text, festival } = lunarInfo(now, getLang() === 'zh_CN');
        lunarEl.textContent = text;
        if (festival) {
          const f = document.createElement('span');
          f.className = 'festival'; f.textContent = festival;
          lunarEl.appendChild(f);
        }
      }
    } else if (lunarEl.textContent) {
      lunarEl.textContent = '';
      lastLunarKey = '';
    }
  }
  // 獨立翻頁小時鐘(沿用主時鐘的 24 小時制/秒數設定)
  if (S.widgets.clock2.on) {
    let h2 = now.getHours();
    if (!c.h24) h2 = h2 % 12 || 12;
    setFlip('fc2H', String(h2).padStart(2, '0'));
    setFlip('fc2M', String(now.getMinutes()).padStart(2, '0'));
    $('fc2S').hidden = $('fc2Ssep').hidden = !c.seconds;
    if (c.seconds) setFlip('fc2S', String(now.getSeconds()).padStart(2, '0'));
  }
}

function updateGreeting() {
  const h = new Date().getHours();
  const key = h >= 5 && h < 11 ? 'greet.morning'
            : h >= 11 && h < 18 ? 'greet.noon'
            : h >= 18 && h < 23 ? 'greet.evening'
            : 'greet.night';
  const name = (S.widgets.greeting.name || '').trim();
  $('greetingText').textContent = name ? t(key) + t('greet.sep') + name : t(key);
}

// 對齊整秒的 setTimeout 鏈:不累積誤差,背景分頁時整個停掉
let clockTimer = null;
let greetTimer = null;

function startClockTimers() {
  stopClockTimers();
  tickClock();
  updateGreeting();
  const loop = () => {
    tickClock();
    clockTimer = setTimeout(loop, 1000 - (Date.now() % 1000) + 5);
  };
  clockTimer = setTimeout(loop, 1000 - (Date.now() % 1000) + 5);
  greetTimer = setInterval(updateGreeting, 60000);
}

function stopClockTimers() {
  clearTimeout(clockTimer);
  clearInterval(greetTimer);
  clockTimer = greetTimer = null;
}

/* ============================================================
   Dock
   ============================================================ */
let modalEditId = null;
let modalIconData = null;      // 從檔案選的圖示(data URL)
let modalReturnFocus = null;

function faviconUrl(u) {
  return '/_favicon/?pageUrl=' + encodeURIComponent(u) + '&size=64';
}

function firstGrapheme(s) {
  const str = String(s ?? '');
  if (typeof Intl.Segmenter === 'function') {
    for (const { segment } of new Intl.Segmenter().segment(str)) return segment;
  }
  return [...str][0] || '?';
}

// Chrome 的 /_favicon/ 對沒造訪過的網站會回傳灰色地球、而且不觸發 onerror。
// 拿一個保證不存在的網址取得那張預設圖當指紋,比對後改用字母圖示。
let defaultFavSig = null;
function imgSig(im) {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 12;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(im, 0, 0, 12, 12);
    return Array.from(ctx.getImageData(0, 0, 12, 12).data, v => (v >> 4).toString(16)).join('');
  } catch {
    return null;
  }
}
function defaultFaviconSig() {
  defaultFavSig ??= new Promise(resolve => {
    const im = new Image();
    im.onload = () => resolve(imgSig(im));
    im.onerror = () => resolve(null);
    im.src = faviconUrl('https://flowglass-default-icon.invalid/');
  });
  return defaultFavSig;
}

function dockIcon(item) {
  const ico = document.createElement('div');
  ico.className = 'dock-ico';
  const mono = () => {
    ico.textContent = '';
    const m = document.createElement('div');
    m.className = 'mono';
    m.textContent = firstGrapheme(item.title || '?').toUpperCase();
    ico.appendChild(m);
  };
  if (item.icon && item.icon.startsWith('data:image/')) {
    const im = document.createElement('img');
    im.src = item.icon;
    im.alt = '';
    im.draggable = false;
    im.className = 'custom';
    im.addEventListener('error', mono, { once: true });
    ico.appendChild(im);
  } else if (item.icon) {
    const e = document.createElement('div');
    e.className = 'emoji';
    e.textContent = item.icon;
    ico.appendChild(e);
  } else {
    const im = document.createElement('img');
    im.src = faviconUrl(item.url);
    im.alt = '';
    im.draggable = false;
    im.decoding = 'async';
    im.addEventListener('error', mono, { once: true });
    im.addEventListener('load', async () => {
      const ref = await defaultFaviconSig();
      if (ref && imgSig(im) === ref) mono();
    }, { once: true });
    ico.appendChild(im);
  }
  return ico;
}

function commitDockOrder() {
  const ids = [...$('dockGrid').querySelectorAll('.dock-cell')].map(el => el.dataset.id);
  dock = ids.map(id => dock.find(x => x.id === id)).filter(Boolean);
  saveDock();
  renderDock();
}

function dockDragAfterEl(grid, x, y) {
  const els = [...grid.querySelectorAll('.dock-cell:not(.dragging-item)')];
  return els.find(el => {
    const r = el.getBoundingClientRect();
    return y < r.top - 4 || (y < r.bottom + 4 && x < r.left + r.width / 2);
  }) || null;
}

function renderDock() {
  const grid = $('dockGrid');
  grid.textContent = '';
  for (const item of dock) {
    // 原生 <a>:中鍵 / Ctrl+點擊開新分頁、右鍵選單、狀態列網址預覽、Tab 聚焦都免費
    const cell = document.createElement('div');
    cell.className = 'dock-cell';
    cell.dataset.id = item.id;
    cell.draggable = true;
    cell.addEventListener('dragstart', e => {
      cell.classList.add('dragging-item');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', item.id);
    });
    cell.addEventListener('dragend', () => {
      cell.classList.remove('dragging-item');
      commitDockOrder();
    });

    const a = document.createElement('a');
    a.className = 'dock-item';
    a.href = item.url;
    a.title = item.title + '\n' + item.url;
    a.draggable = false;
    const label = document.createElement('div');
    label.className = 'dock-label';
    label.textContent = item.title;
    a.append(dockIcon(item), label);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'it-btn it-del';
    del.textContent = '✕';
    del.title = t('set.delete');
    del.setAttribute('aria-label', t('set.delete') + ' ' + item.title);
    del.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      dock = dock.filter(x => x.id !== item.id);
      saveDock();
      renderDock();
    });

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'it-btn it-edit';
    edit.textContent = '✎';
    edit.title = t('dock.edit');
    edit.setAttribute('aria-label', t('dock.edit') + ' ' + item.title);
    edit.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      openModal(item);
    });

    cell.append(a, edit, del);
    grid.appendChild(cell);
  }
  // 新增鈕
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'dock-item dock-add';
  add.title = t('dock.add');
  const ico = document.createElement('div');
  ico.className = 'dock-ico'; ico.textContent = '+';
  const label = document.createElement('div');
  label.className = 'dock-label'; label.textContent = t('dock.add');
  add.append(ico, label);
  add.addEventListener('click', () => openModal(null));
  grid.appendChild(add);
}

function initDockReorder() {
  const grid = $('dockGrid');
  grid.addEventListener('dragover', e => {
    const dragging = grid.querySelector('.dragging-item');
    if (!dragging) return;
    e.preventDefault();
    const after = dockDragAfterEl(grid, e.clientX, e.clientY);
    grid.insertBefore(dragging, after ?? grid.querySelector('.dock-add'));
  });
  grid.addEventListener('drop', e => {
    if (grid.querySelector('.dragging-item')) e.preventDefault();
  });
}

const normUrl = u => u.replace(/\/+$/, '').toLowerCase();

function renderSuggestChips() {
  const wrap = $('suggestGrid');
  wrap.textContent = '';
  const have = new Set(dock.map(x => normUrl(x.url)));
  for (const key of PRESET_SITE_KEYS) {
    const site = SITES[key];
    const title = siteTitle(site), url = siteUrl(site);
    if (have.has(normUrl(url))) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sug-chip';
    const im = document.createElement('img');
    im.src = faviconUrl(url);
    im.alt = '';
    im.addEventListener('error', () => im.remove());
    b.appendChild(im);
    b.appendChild(document.createTextNode(title));
    b.addEventListener('click', () => {
      dock.push({ id: uid(), title, url });
      saveDock();
      renderDock();
      renderSuggestChips();
    });
    wrap.appendChild(b);
  }
  // 編輯模式或全數已加入時隱藏
  $('suggestWrap').classList.toggle('hidden', modalEditId !== null || wrap.children.length === 0);
}

function updateIconPreview() {
  const box = $('modalIconPreview');
  box.textContent = '';
  const text = sanitizeIcon($('modalIcon').value);
  if (modalIconData) {
    const im = document.createElement('img');
    im.src = modalIconData;
    im.alt = '';
    box.appendChild(im);
  } else if (text) {
    box.textContent = text;
  } else {
    box.textContent = t('dock.iconAuto');
    box.classList.add('auto');
    return;
  }
  box.classList.remove('auto');
}

// 使用者選的圖片 → 64×64 PNG data URL(存在本機,不會連網抓圖示)
function fileToIcon(file) {
  return new Promise(resolve => {
    if (!file || !file.type.startsWith('image/') || file.size > 10 * 1024 * 1024) { resolve(null); return; }
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const s = Math.min(64 / im.naturalWidth, 64 / im.naturalHeight);
        const w = im.naturalWidth * s, h = im.naturalHeight * s;
        c.getContext('2d').drawImage(im, (64 - w) / 2, (64 - h) / 2, w, h);
        resolve(sanitizeIcon(c.toDataURL('image/png')));
      } catch { resolve(null); }
      URL.revokeObjectURL(url);
    };
    im.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    im.src = url;
  });
}

function modalOpen() { return !$('modalBackdrop').classList.contains('hidden'); }

function openModal(item) {
  modalEditId = item ? item.id : null;
  modalReturnFocus = document.activeElement;
  $('modalTitle').textContent = t(item ? 'dock.edit' : 'dock.add');
  $('modalName').value = item ? item.title : '';
  $('modalUrl').value = item ? item.url : '';
  const icon = item?.icon || '';
  modalIconData = icon.startsWith('data:') ? icon : null;
  $('modalIcon').value = icon.startsWith('data:') ? '' : icon;
  updateIconPreview();
  showModalError('');
  renderSuggestChips();
  $('modalBackdrop').classList.remove('hidden');
  $('modalName').focus();
}

function closeModal() {
  $('modalBackdrop').classList.add('hidden');
  showModalError('');
  if (modalReturnFocus && document.contains(modalReturnFocus)) modalReturnFocus.focus();
  modalReturnFocus = null;
}

function showModalError(msg) {
  const el = $('modalErr');
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
  $('modalUrl').classList.toggle('invalid', !!msg);
}

function initModal() {
  $('modalCancel').addEventListener('click', closeModal);
  $('modalBackdrop').addEventListener('click', e => {
    if (e.target === $('modalBackdrop')) closeModal();
  });
  // <form> 包住:任何欄位按 Enter 都直接送出
  $('modalForm').addEventListener('submit', e => {
    e.preventDefault();
    const url = sanitizeUrl($('modalUrl').value);
    if (!url) { showModalError(t('url.invalid')); $('modalUrl').focus(); return; }
    const title = ($('modalName').value.trim() || new URL(url).hostname).slice(0, 60);
    const icon = modalIconData || sanitizeIcon($('modalIcon').value);
    if (modalEditId) {
      const it = dock.find(x => x.id === modalEditId);
      if (it) {
        it.title = title;
        it.url = url;
        if (icon) it.icon = icon; else delete it.icon;
      }
    } else {
      dock.push({ id: uid(), title, url, ...(icon ? { icon } : {}) });
    }
    saveDock();
    renderDock();
    closeModal();
  });
  $('modalUrl').addEventListener('input', () => showModalError(''));
  $('modalIcon').addEventListener('input', () => { modalIconData = null; updateIconPreview(); });
  $('modalIconFile').addEventListener('change', async e => {
    const icon = await fileToIcon(e.target.files[0]);
    e.target.value = '';
    if (icon) { modalIconData = icon; $('modalIcon').value = ''; updateIconPreview(); }
    else toast(t('wp.badType'));
  });
  $('modalIconClear').addEventListener('click', () => {
    modalIconData = null;
    $('modalIcon').value = '';
    updateIconPreview();
  });
}

/* ============================================================
   筆記
   ============================================================ */
let notesTimer = null;

// 關分頁 / 切到背景時立刻寫入,不讓 400ms debounce 內的內容遺失
function flushNotes() {
  if (notesTimer === null) return;
  clearTimeout(notesTimer);
  notesTimer = null;
  try { localStorage.setItem(LS.notes, $('notesArea').value); } catch { /* 空間不足 */ }
}

function initNotes() {
  const area = $('notesArea');
  area.value = localStorage.getItem(LS.notes) || '';
  area.addEventListener('input', () => {
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => {
      notesTimer = null;
      try { localStorage.setItem(LS.notes, area.value); } catch { /* 空間不足 */ }
    }, 400);
  });
  area.addEventListener('blur', flushNotes);
}

// 別的分頁改了筆記:本分頁沒有未寫出的內容時才覆蓋,並盡量保住游標位置
function syncNotesFromStorage() {
  if (notesTimer !== null) return;
  const area = $('notesArea');
  const v = localStorage.getItem(LS.notes) || '';
  if (area.value === v) return;
  const focused = document.activeElement === area;
  const { selectionStart: s, selectionEnd: e } = area;
  area.value = v;
  if (focused) area.setSelectionRange(Math.min(s, v.length), Math.min(e, v.length));
}

/* ============================================================
   番茄鐘(狀態存在 localStorage,跨分頁同步、關掉再開也能接續)
   ============================================================ */
const RING_C = 2 * Math.PI * 52;
const pomo = { phase: 'work', running: false, endAt: 0, remaining: 0, total: 0 };
let pomoTimer = null;

function pomoDuration(phase) {
  const w = S.widgets.pomo;
  return (phase === 'work' ? w.work : w.rest) * 60;
}

function pomoSave() {
  saveJSON(LS.pomo, {
    phase: pomo.phase, running: pomo.running, endAt: pomo.endAt,
    remaining: pomo.remaining, total: pomo.total,
  });
}

function pomoLoad() {
  const s = loadJSON(LS.pomo, null);
  if (!isPlainObject(s) || (s.phase !== 'work' && s.phase !== 'rest')) return false;
  const total = Number(s.total);
  if (!Number.isFinite(total) || total <= 0 || total > 120 * 60) return false;
  pomo.phase = s.phase;
  pomo.total = total;
  pomo.running = s.running === true && Number.isFinite(s.endAt) && s.endAt > 0;
  pomo.endAt = pomo.running ? s.endAt : 0;
  pomo.remaining = Math.min(total, Math.max(0, Number(s.remaining) || 0));
  return true;
}

// 多個分頁同時開著時,階段結束只響一次
function pomoBeepOnce(id) {
  const k = String(id);
  try {
    if (localStorage.getItem(LS.pomoBeep) === k) return;
    localStorage.setItem(LS.pomoBeep, k);
  } catch { /* 照樣響 */ }
  pomoBeep();
}

function pomoBeep() {
  try {
    const ctx = new AudioContext();
    [880, 660].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.18);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.18 + 0.16);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.18);
    });
    setTimeout(() => ctx.close(), 800);
  } catch { /* 忽略 */ }
}

// 依時間推進階段(也處理「關掉分頁期間已經跑完」的情況)。
// 結果只取決於 endAt 與設定,多個分頁各自計算也會得到相同狀態。
function pomoAdvance(live) {
  if (!pomo.running) return;
  const now = Date.now();
  let flips = 0, lastEnd = 0;
  while (pomo.endAt <= now && flips < 10000) {
    lastEnd = pomo.endAt;
    pomo.phase = pomo.phase === 'work' ? 'rest' : 'work';
    pomo.total = pomoDuration(pomo.phase);
    pomo.endAt = lastEnd + pomo.total * 1000;
    flips++;
  }
  pomo.remaining = Math.max(0, (pomo.endAt - now) / 1000);
  if (flips) {
    if (live && now - lastEnd < 5000) pomoBeepOnce(lastEnd);
    pomoSave();
  }
}

function pomoRender() {
  const m = Math.floor(pomo.remaining / 60);
  const s = Math.floor(pomo.remaining % 60);
  $('pomoTime').textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  $('pomoPhase').textContent = t(pomo.phase === 'work' ? 'pomo.work' : 'pomo.rest');
  const ratio = pomo.total > 0 ? pomo.remaining / pomo.total : 1;
  $('pomoRing').style.strokeDashoffset = String(RING_C * (1 - ratio));
  $('pomoStart').textContent = t(pomo.running ? 'pomo.pause' : 'pomo.start');
}

function pomoTick() {
  pomoAdvance(true);
  pomoRender();
}

function pomoSyncTimer() {
  if (pomo.running && !pomoTimer) pomoTimer = setInterval(pomoTick, 250);
  else if (!pomo.running && pomoTimer) { clearInterval(pomoTimer); pomoTimer = null; }
}

function pomoReset(save = true) {
  pomo.running = false;
  pomo.phase = 'work';
  pomo.endAt = 0;
  pomo.total = pomo.remaining = pomoDuration('work');
  pomoSyncTimer();
  if (save) pomoSave();
  pomoRender();
}

function syncPomoFromStorage() {
  if (!pomoLoad()) { pomoReset(false); return; }
  pomoAdvance(false);
  pomoSyncTimer();
  pomoRender();
}

function initPomo() {
  $('pomoWork').value = S.widgets.pomo.work;
  $('pomoRest').value = S.widgets.pomo.rest;
  if (pomoLoad()) {
    pomoAdvance(true);
    pomoSyncTimer();
    pomoRender();
  } else {
    pomoReset(false);
  }

  $('pomoStart').addEventListener('click', () => {
    if (pomo.running) {
      pomoAdvance(true);
      pomo.remaining = Math.max(0, (pomo.endAt - Date.now()) / 1000);
      pomo.running = false;
      pomo.endAt = 0;
    } else {
      if (pomo.remaining <= 0) pomo.remaining = pomo.total;
      pomo.running = true;
      pomo.endAt = Date.now() + pomo.remaining * 1000;
    }
    pomoSave();
    pomoSyncTimer();
    pomoRender();
  });

  $('pomoReset').addEventListener('click', () => pomoReset(true));

  const onConf = () => {
    S.widgets.pomo.work = Math.min(120, Math.max(1, parseInt($('pomoWork').value, 10) || 25));
    S.widgets.pomo.rest = Math.min(60, Math.max(1, parseInt($('pomoRest').value, 10) || 5));
    $('pomoWork').value = S.widgets.pomo.work;
    $('pomoRest').value = S.widgets.pomo.rest;
    saveSettings();
    if (!pomo.running) pomoReset(true);
  };
  $('pomoWork').addEventListener('change', onConf);
  $('pomoRest').addEventListener('change', onConf);
}

/* ============================================================
   天氣(Open-Meteo,免金鑰;僅在開啟時連線)
   ============================================================ */
let lastWx = null;
let wxLoading = null;

function wmoInfo(code) {
  if (code === 0) return ['☀️', 'wx.clear'];
  if (code <= 2) return ['🌤️', 'wx.pcloud'];
  if (code === 3) return ['☁️', 'wx.overcast'];
  if (code === 45 || code === 48) return ['🌫️', 'wx.fog'];
  if (code >= 51 && code <= 57) return ['🌦️', 'wx.drizzle'];
  if (code >= 61 && code <= 67) return ['🌧️', 'wx.rain'];
  if (code >= 71 && code <= 77) return ['🌨️', 'wx.snow'];
  if (code >= 80 && code <= 82) return ['🌦️', 'wx.shower'];
  if (code >= 85 && code <= 86) return ['🌨️', 'wx.snow'];
  if (code >= 95) return ['⛈️', 'wx.thunder'];
  return ['🌡️', 'wx.pcloud'];
}

function geolocate() {
  return new Promise((res, rej) => {
    if (!navigator.geolocation) { rej(new Error('no geolocation')); return; }
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lon: p.coords.longitude }),
      rej, { timeout: 8000, maximumAge: 600000 });
  });
}

// 座標只留兩位小數(約 1 公里):天氣夠準,又不會把精確位置送出去或寫進備份
const round2 = v => Math.round(v * 100) / 100;

const fmtTemp = c => (S.widgets.weather.unit === 'f' ? Math.round(c * 9 / 5 + 32) : Math.round(c)) + '°';

function renderWeather(d) {
  $('weatherBody').classList.remove('hidden');
  $('weatherErr').classList.add('hidden');
  const [ico, key] = wmoInfo(d.code);
  $('weatherIcon').textContent = ico;
  $('weatherTemp').textContent = fmtTemp(d.temp);
  $('weatherDesc').textContent = t(key) + (d.place ? ' · ' + d.place : '');
  $('weatherMeta').textContent = `↑${fmtTemp(d.hi)}  ↓${fmtTemp(d.lo)}  ·  ${t('wx.humid')} ${d.hum}%`;
}

function showWeatherError(key) {
  $('weatherBody').classList.add('hidden');
  const er = $('weatherErr');
  er.classList.remove('hidden');
  er.textContent = t(key);
  er.dataset.key = key;
}

function setCityHint(key) {
  const el = $('weatherCityErr');
  el.textContent = key ? t(key) : '';
  el.dataset.key = key || '';
  el.classList.toggle('hidden', !key);
}

// mode: false = 有快取就用;true = 強制重抓天氣;'relocate' = 連座標也重新定位
function loadWeather(mode = false) {
  if (!S.widgets.weather.on) return Promise.resolve();
  if (wxLoading && !mode) return wxLoading;
  wxLoading = doLoadWeather(mode).finally(() => { wxLoading = null; });
  return wxLoading;
}

async function doLoadWeather(mode) {
  const w = S.widgets.weather;
  const now = Date.now();
  if (w.autoGeo) {
    const stale = w.lat == null || w.lon == null || now - w.geoAt > GEO_TTL;
    if (stale || mode === 'relocate') {
      try {
        const g = await geolocate();
        w.lat = round2(g.lat); w.lon = round2(g.lon); w.geoAt = Date.now(); w.place = '';
        saveSettings();
      } catch {
        // 定位失敗但有舊座標:先用舊的,下次再試
        if (w.lat == null || w.lon == null) { showWeatherError('wx.locErr'); return; }
      }
    }
  } else if (w.lat == null || w.lon == null) {
    showWeatherError('wx.notFound');
    return;
  }

  const cache = loadJSON(LS.weatherCache, null);
  const sameSpot = isPlainObject(cache) && cache.lat === w.lat && cache.lon === w.lon && isPlainObject(cache.data);
  if (!mode && sameSpot && now - cache.t < WX_TTL) {
    lastWx = { ...cache.data, place: w.place };
    renderWeather(lastWx);
    return;
  }
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${w.lat}&longitude=${w.lon}` +
      '&current=temperature_2m,relative_humidity_2m,weather_code' +
      '&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1';
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const data = {
      temp: Number(d.current.temperature_2m),
      hum: Math.round(Number(d.current.relative_humidity_2m)),
      code: Number(d.current.weather_code),
      hi: Number(d.daily.temperature_2m_max[0]),
      lo: Number(d.daily.temperature_2m_min[0]),
    };
    if (![data.temp, data.hum, data.code, data.hi, data.lo].every(Number.isFinite)) throw new Error('bad data');
    saveJSON(LS.weatherCache, { t: Date.now(), lat: w.lat, lon: w.lon, data });
    lastWx = { ...data, place: w.place };
    renderWeather(lastWx);
  } catch {
    // 離線:有同地點的舊資料就先顯示舊的,否則明確告知
    if (sameSpot) { lastWx = { ...cache.data, place: w.place }; renderWeather(lastWx); }
    else showWeatherError('wx.offline');
  }
}

async function setCity(name) {
  const w = S.widgets.weather;
  if (!name) {
    w.autoGeo = true; w.place = ''; w.geoAt = 0;
    saveSettings();
    setCityHint('');
    if (w.on) loadWeather('relocate');
    return;
  }
  try {
    const r = await fetch('https://geocoding-api.open-meteo.com/v1/search?name=' +
      encodeURIComponent(name) + '&count=1&language=' + shortLang());
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const d = await r.json();
    const g = Array.isArray(d.results) ? d.results[0] : null;
    if (!g || !Number.isFinite(g.latitude) || !Number.isFinite(g.longitude)) {
      setCityHint('wx.notFound');
      showWeatherError('wx.notFound');
      return;
    }
    w.autoGeo = false;
    w.lat = round2(g.latitude); w.lon = round2(g.longitude);
    w.place = String(g.name || name).slice(0, 80);
    saveSettings();
    setCityHint('');
    $('weatherCity').value = w.place;
    if (w.on) loadWeather(true);
  } catch {
    setCityHint('wx.offline');
    showWeatherError('wx.offline');
  }
}

/* ============================================================
   設定匯出 / 匯入
   ============================================================ */
function download(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// scope 'theme':只有外觀與版面,拿掉 GPS 座標、城市、名字、筆記與搜尋紀錄,可放心分享
// scope 'full' :完整備份(含筆記與搜尋紀錄),自己換電腦用
function exportSettings(scope) {
  flushSettings();
  flushNotes();
  const settings = structuredClone(S);
  const data = { app: 'flowglass', v: 2, scope, settings, dock: structuredClone(dock) };
  if (scope === 'theme') {
    Object.assign(settings.widgets.weather, { lat: null, lon: null, place: '', geoAt: 0, autoGeo: true });
    settings.widgets.greeting.name = '';
  } else {
    data.history = getHistory();
    data.notes = localStorage.getItem(LS.notes) || '';
  }
  download(scope === 'theme' ? 'flowglass-theme.json' : 'flowglass-backup.json', data);
}

async function importSettings(file) {
  if (!file) return;
  try {
    if (file.size > 20 * 1024 * 1024) throw new Error('too large');
    const d = JSON.parse(await file.text());
    if (!isPlainObject(d) || d.app !== 'flowglass') throw new Error('not a flowglass backup');
    const theme = d.scope === 'theme';
    if (isPlainObject(d.settings)) {
      const incoming = normalizeSettings(d.settings);
      if (theme) {
        // 主題檔不該蓋掉自己的位置與名字
        const mine = S.widgets.weather;
        Object.assign(incoming.widgets.weather, {
          lat: mine.lat, lon: mine.lon, place: mine.place, geoAt: mine.geoAt, autoGeo: mine.autoGeo,
        });
        incoming.widgets.greeting.name = S.widgets.greeting.name;
      }
      cancelPendingSave();
      saveJSON(LS.settings, incoming);
    }
    // 備份檔可能來自別人,dock 網址一律重新驗證過才寫回
    if (Array.isArray(d.dock)) saveJSON(LS.dock, sanitizeDock(d.dock));
    if (!theme) {
      if (Array.isArray(d.history)) saveJSON(LS.history, sanitizeHistory(d.history));
      if (typeof d.notes === 'string') localStorage.setItem(LS.notes, d.notes.slice(0, 100000));
    }
    location.reload();
  } catch {
    toast(t('backup.importErr'));
  }
}

/* ============================================================
   元件顯示開關
   ============================================================ */
const WIDGET_EL = {
  clock: 'w-clock', greeting: 'w-greeting', search: 'w-search',
  dock: 'w-dock', notes: 'w-notes', pomo: 'w-pomo', weather: 'w-weather',
  clock2: 'w-clock2',
};

function applyWidgetVisibility() {
  for (const [key, id] of Object.entries(WIDGET_EL)) {
    $(id).classList.toggle('hidden-w', !S.widgets[key].on);
  }
  scheduleClamp();
}

/* ============================================================
   設定面板
   ============================================================ */
const RANGE_FMT = {
  blurSlider: v => v + 'px',
  opacitySlider: v => v + '%',
  refractSlider: v => String(v),
  dimSlider: v => v + '%',
  clockSizeSlider: v => v + '%',
  clock2Size: v => v + '%',
};

function updateRangeLabel(id) {
  const out = document.querySelector(`.rv[data-for="${id}"]`);
  if (out && RANGE_FMT[id]) out.textContent = RANGE_FMT[id]($(id).value);
}

// 主開關關掉時,把底下的子設定收合起來(data-dep 可列多個 id,任一開啟就展開)
function updateSubGroups() {
  document.querySelectorAll('.sp-sub[data-dep]').forEach(g => {
    const want = g.dataset.depVal;
    const on = g.dataset.dep.split(/\s+/).some(id => {
      const el = $(id);
      if (!el) return false;
      return want ? el.value === want : el.checked;
    });
    g.classList.toggle('collapsed', !on);
    g.inert = !on;
  });
}

function reflectSettings() {
  $('blurSlider').value = S.glass.blur;
  $('opacitySlider').value = S.glass.opacity;
  $('refractSlider').value = S.glass.refract;
  $('refractEngine').value = S.glass.engine;
  $('edgeToggle').checked = S.glass.edge;
  $('parallaxToggle').checked = S.glass.parallax;
  $('entranceToggle').checked = S.glass.entrance;
  $('autoColorToggle').checked = S.theme.auto;
  $('accentPicker').value = S.theme.accent;
  $('dimSlider').value = S.wallpaper.dim;
  $('ssOn').checked = S.wallpaper.slideshow.on;
  $('ssMode').value = S.wallpaper.slideshow.mode;
  $('ssMinutes').value = S.wallpaper.slideshow.minutes;
  const W = S.widgets;
  $('tglClock').checked = W.clock.on;
  $('tglSeconds').checked = W.clock.seconds;
  $('tglH24').checked = W.clock.h24;
  $('tglLunar').checked = !!W.clock.lunar;
  $('tglGreeting').checked = W.greeting.on;
  $('nameInput').value = W.greeting.name;
  $('tglSearch').checked = W.search.on;
  $('tglDock').checked = W.dock.on;
  $('tglNotes').checked = W.notes.on;
  $('tglPomo').checked = W.pomo.on;
  $('tglWeather').checked = W.weather.on;
  if (document.activeElement !== $('weatherCity')) $('weatherCity').value = W.weather.autoGeo ? '' : W.weather.place;
  $('wxUnit').value = W.weather.unit;
  const p = W.clock.parts;
  $('tglCkDigital').checked = p.digital;
  $('tglCkMini').checked = p.minimal;
  $('tglCkFlip').checked = p.flip;
  $('tglCkAnalog').checked = p.analog;
  $('tglClock2').checked = W.clock2.on;
  $('clock2Size').value = W.clock2.size;
  $('tglClock2Card').checked = W.clock2.card;
  $('clockSizeSlider').value = W.clock.size;
  $('tglClockCard').checked = W.clock.card;
  $('tglDate').checked = W.clock.date;
  $('pomoWork').value = W.pomo.work;
  $('pomoRest').value = W.pomo.rest;
  $('langSelect').value = getLang();
  for (const id of Object.keys(RANGE_FMT)) updateRangeLabel(id);
  updateSubGroups();
}

function bind(id, event, fn) { $(id).addEventListener(event, fn); }

function panelOpen() { return !$('settingsPanel').classList.contains('hidden'); }

function openPanel() {
  $('settingsPanel').classList.remove('hidden');
  $('settingsBtn').setAttribute('aria-expanded', 'true');
  ensureLibrary();
}

function closePanel(focusBtn = false) {
  if (!panelOpen()) return;
  $('settingsPanel').classList.add('hidden');
  $('settingsBtn').setAttribute('aria-expanded', 'false');
  if (focusBtn) $('settingsBtn').focus();
}

// 換語言後重畫所有由程式產生的文字
function relocalize() {
  applyI18n();
  invalidateFormatters();
  tickClock();
  updateGreeting();
  renderDock();
  pomoRender();
  renderPresets();
  if (libraryLoaded) renderLibrary();
  relocalizeSearch();
  setUploadBusy(document.querySelector('.file-btn').classList.contains('busy'));
  if (lastWx) renderWeather(lastWx);
  const er = $('weatherErr');
  if (er.dataset.key) er.textContent = t(er.dataset.key);
  setCityHint($('weatherCityErr').dataset.key || '');
  if (modalOpen()) {
    $('modalTitle').textContent = t(modalEditId ? 'dock.edit' : 'dock.add');
    renderSuggestChips();
    updateIconPreview();
  }
  $('dropMaskText').textContent = t('drop.hint');
}

function initSettingsPanel() {
  bind('settingsBtn', 'click', e => {
    e.stopPropagation();
    if (panelOpen()) closePanel(); else openPanel();
  });
  bind('settingsClose', 'click', () => closePanel(true));

  // Esc 關閉;點面板外的舞台空白處關閉(點元件本身不關,方便邊調邊看)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.isComposing) return;
    if (modalOpen()) { closeModal(); return; }
    if (!$('engineMenu').classList.contains('hidden')) { closeEngineMenu(true); return; }
    if (panelOpen()) closePanel(true);
  });
  document.addEventListener('pointerdown', e => {
    if (!panelOpen() || modalOpen()) return;
    if (e.target === $('stage') || $('wallpaper').contains(e.target)) closePanel();
  });

  const panel = $('settingsPanel');
  panel.addEventListener('change', updateSubGroups);
  panel.addEventListener('input', e => {
    if (e.target.type === 'range') updateRangeLabel(e.target.id);
  });

  // 玻璃
  bind('blurSlider', 'input', e => { S.glass.blur = +e.target.value; applyGlass(); saveSettings(); });
  bind('opacitySlider', 'input', e => { S.glass.opacity = +e.target.value; applyGlass(); saveSettings(); });
  bind('refractSlider', 'input', e => { S.glass.refract = +e.target.value; applyGlass(); saveSettings(); });
  bind('refractEngine', 'change', e => {
    S.glass.engine = e.target.value === 'noise' ? 'noise' : 'lens';
    applyGlass(); saveSettings();
  });
  bind('edgeToggle', 'change', e => { S.glass.edge = e.target.checked; applyGlass(); saveSettings(); });
  bind('parallaxToggle', 'change', e => { S.glass.parallax = e.target.checked; applyGlass(); saveSettings(); });
  bind('entranceToggle', 'change', e => { S.glass.entrance = e.target.checked; applyGlass(); saveSettings(); });

  // 主題
  bind('autoColorToggle', 'change', e => {
    S.theme.auto = e.target.checked;
    if (!S.theme.auto) applyAccent(S.theme.accent);
    else autoColorFromCurrent();
    saveSettings();
    scheduleBootBg();
  });
  bind('accentPicker', 'input', e => {
    if (!isHex(e.target.value)) return;
    S.theme.accent = e.target.value;
    if (!S.theme.auto) applyAccent(S.theme.accent);
    saveSettings();
  });

  // 桌布
  bind('wpUpload', 'change', e => {
    handleUpload(e.target.files[0]);
    e.target.value = '';
  });
  bind('dimSlider', 'input', e => { S.wallpaper.dim = +e.target.value; applyDim(); saveSettings(); });
  bind('ssOn', 'change', e => {
    S.wallpaper.slideshow.on = e.target.checked;
    saveSettings(); setupSlideshow(false); scheduleBootBg();
  });
  bind('ssMode', 'change', e => {
    S.wallpaper.slideshow.mode = e.target.value === 'interval' ? 'interval' : 'newtab';
    saveSettings(); setupSlideshow(false); scheduleBootBg();
  });
  bind('ssMinutes', 'change', e => {
    S.wallpaper.slideshow.minutes = Math.min(720, Math.max(1, parseInt(e.target.value, 10) || 10));
    e.target.value = S.wallpaper.slideshow.minutes;
    saveSettings(); setupSlideshow(false);
  });

  // 元件開關
  const wtoggle = (id, key, sub) => bind(id, 'change', e => {
    if (sub) S.widgets[key][sub] = e.target.checked;
    else S.widgets[key].on = e.target.checked;
    invalidateFormatters();      // 秒數/24 小時制會換掉時間格式
    applyWidgetVisibility(); tickClock(); saveSettings();
  });
  wtoggle('tglClock', 'clock');
  wtoggle('tglSeconds', 'clock', 'seconds');
  wtoggle('tglH24', 'clock', 'h24');
  wtoggle('tglLunar', 'clock', 'lunar');
  wtoggle('tglGreeting', 'greeting');
  wtoggle('tglSearch', 'search');
  wtoggle('tglDock', 'dock');
  wtoggle('tglNotes', 'notes');
  wtoggle('tglPomo', 'pomo');
  wtoggle('tglWeather', 'weather');
  wtoggle('tglClock2', 'clock2');
  bind('tglWeather', 'change', e => { if (e.target.checked) loadWeather(); });

  bind('weatherCity', 'change', e => setCity(e.target.value.trim()));
  bind('relocateBtn', 'click', () => {
    $('weatherCity').value = '';
    setCity('');
  });
  bind('wxUnit', 'change', e => {
    S.widgets.weather.unit = e.target.value === 'f' ? 'f' : 'c';
    saveSettings();
    if (lastWx) renderWeather(lastWx);
  });

  const ckPart = (id, key) => bind(id, 'change', e => {
    S.widgets.clock.parts[key] = e.target.checked;
    applyClockStyle(); tickClock(); saveSettings();
  });
  ckPart('tglCkDigital', 'digital');
  ckPart('tglCkMini', 'minimal');
  ckPart('tglCkFlip', 'flip');
  ckPart('tglCkAnalog', 'analog');
  bind('clock2Size', 'input', e => {
    S.widgets.clock2.size = +e.target.value;
    applyClockStyle(); saveSettings();
  });
  bind('tglClock2Card', 'change', e => {
    S.widgets.clock2.card = e.target.checked;
    applyClockStyle(); saveSettings();
  });
  bind('clockSizeSlider', 'input', e => {
    S.widgets.clock.size = +e.target.value;
    applyClockStyle(); saveSettings();
  });
  bind('tglClockCard', 'change', e => {
    S.widgets.clock.card = e.target.checked;
    applyClockStyle(); saveSettings();
  });
  bind('tglDate', 'change', e => {
    S.widgets.clock.date = e.target.checked;
    applyClockStyle(); saveSettings();
  });

  bind('exportThemeBtn', 'click', () => exportSettings('theme'));
  bind('exportFullBtn', 'click', () => exportSettings('full'));
  bind('importFile', 'change', e => {
    importSettings(e.target.files[0]);
    e.target.value = '';
  });

  bind('nameInput', 'input', e => {
    S.widgets.greeting.name = e.target.value.slice(0, 20);
    updateGreeting(); saveSettings();
  });

  // 版面 / 語言
  bind('resetLayoutBtn', 'click', resetLayout);
  bind('langSelect', 'change', e => {
    S.lang = e.target.value;
    setLang(S.lang);
    relocalize();
    saveSettings();
  });
}

/* ============================================================
   拖放圖片/影片到頁面任意位置 → 設為桌布
   ============================================================ */
function initDropUpload() {
  let depth = 0;
  const hasFiles = e => Array.from(e.dataTransfer?.types || []).includes('Files');
  const mask = $('dropMask');
  const show = on => mask.classList.toggle('show', on);
  window.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (++depth === 1) show(true);
  });
  window.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return;
    if (--depth <= 0) { depth = 0; show(false); }
  });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();               // 不讓瀏覽器把分頁導到 file://
    depth = 0;
    show(false);
    const files = Array.from(e.dataTransfer.files || []);
    const f = files.find(isWallpaperFile);
    if (f) handleUpload(f);
    else if (files.length) toast(t('wp.badType'));
  });
}

/* ============================================================
   多分頁同步:別的分頁改了設定 / Dock / 筆記 / 搜尋紀錄 / 番茄鐘,本分頁立刻跟上
   (storage 事件只會在「其他」分頁觸發,不會自己觸發自己)
   ============================================================ */
function onSettingsSynced(raw) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return; }
  cancelPendingSave();
  const prev = structuredClone(S);
  replaceSettings(parsed);
  if (!S.lang) S.lang = prev.lang;
  if (S.lang !== prev.lang) { setLang(S.lang); relocalize(); }

  applyGlass();
  applyDim();
  if (!S.theme.auto) applyAccent(S.theme.accent);
  if (wallpaperKey() !== shownWallpaperKey) {
    libraryLoaded = false;          // 可能是別的分頁剛上傳的新桌布
    wallpaperIds = null;
    if (panelOpen()) ensureLibrary();
    showWallpaper(true);
  } else if (JSON.stringify(prev.theme) !== JSON.stringify(S.theme)) {
    applyTheme();
  }
  if (JSON.stringify(prev.wallpaper.slideshow) !== JSON.stringify(S.wallpaper.slideshow)) setupSlideshow(false);

  applyWidgetVisibility();
  invalidateFormatters();
  applyClockStyle();
  tickClock();
  updateGreeting();
  syncSearchUI();
  applyLayout();

  const pw = prev.widgets.weather, nw = S.widgets.weather;
  if (nw.on && (!pw.on || pw.lat !== nw.lat || pw.lon !== nw.lon || pw.autoGeo !== nw.autoGeo)) loadWeather();
  else if (pw.unit !== nw.unit && lastWx) renderWeather(lastWx);
  if (lastWx) lastWx.place = nw.place;

  reflectSettings();
}

function initSync() {
  window.addEventListener('storage', e => {
    if (e.storageArea !== localStorage) return;
    switch (e.key) {
      case LS.settings:
        if (e.newValue) onSettingsSynced(e.newValue);
        break;
      case LS.dock:
        dock = sanitizeDock(loadJSON(LS.dock, []));
        renderDock();
        if (modalOpen()) renderSuggestChips();
        break;
      case LS.notes:
        syncNotesFromStorage();
        break;
      case LS.history:
        reloadHistory();
        break;
      case LS.pomo:
        syncPomoFromStorage();
        break;
      default:
    }
  });
}

/* ============================================================
   生命週期:背景分頁自動節能、離開前補寫
   ============================================================ */
function initLifecycle() {
  const flushAll = () => { flushSettings(); flushNotes(); };
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', () => {
    const vid = $('wp-video');
    if (document.hidden) {
      flushAll();
      stopClockTimers();
      clearTimeout(ssTimer);
      ssTimer = null;
      if (!vid.hidden) vid.pause();
    } else {
      startClockTimers();             // 立刻補刷時間與問候
      armSlideshow();
      if (!vid.hidden) vid.play().catch(() => {});
      if (pomo.running) pomoTick();
    }
  });
  window.addEventListener('resize', scheduleClamp);
  window.addEventListener('online', () => {
    if (S.widgets.weather.on && !$('weatherErr').classList.contains('hidden')) loadWeather(true);
  });
}

/* ============================================================
   啟動
   ============================================================ */
async function main() {
  // 語言(要先定,dock 預設值與桌布名稱都靠它)
  setLang(S.lang || detectLang());
  S.lang = getLang();
  applyI18n();
  initDockData();

  // 農曆輸出永遠是中文(「農曆七月初四」),對其他語言的使用者只是看不懂的字。
  // 所以只在中文介面預設開啟;想要的人仍可自己在設定面板打開。
  // v1.9.0 以前不分語言一律預設開啟,因此非中文介面做一次性關閉。
  // 注意:設定必須跟旗標一起同步寫入。用 debounce 的 saveSettings() 的話,
  // 分頁在 250ms 內被關掉會變成「旗標已寫、設定沒寫」,遷移就永遠不會再跑。
  const zhUI = getLang().startsWith('zh');
  if (S.widgets.clock.lunar === null) {
    S.widgets.clock.lunar = zhUI;
    saveSettingsNow();
  } else if (!zhUI && !localStorage.getItem('fg.lunarDefaultV3')) {
    S.widgets.clock.lunar = false;
    saveSettingsNow();
  }
  if (!localStorage.getItem('fg.lunarDefaultV3')) {
    localStorage.setItem('fg.lunarDefaultV3', '1');
  }

  // 版本號直接讀 manifest,不用手動同步
  const ver = globalThis.chrome?.runtime?.getManifest?.().version;
  if (ver) $('aboutLine').textContent = `流璃 FlowGlass v${ver} · Liquid Glass New Tab`;

  // 玻璃 / 主題
  applyGlass();
  if (!S.theme.auto) applyAccent(S.theme.accent);
  applyDim();

  // 元件先畫出來,不等 IndexedDB(這段期間 boot.js 已墊好上次的桌布底圖)
  applyWidgetVisibility();
  buildAnalogTicks();
  applyClockStyle();
  tickClock();
  updateGreeting();
  if (!document.hidden) startClockTimers();
  initSearch();
  renderDock();
  initDockReorder();
  initModal();
  initNotes();
  initPomo();

  // 佈局 / 視差 / 面板
  applyLayout();
  initDrag();
  initParallax();
  renderPresets();
  reflectSettings();
  initSettingsPanel();
  initDropUpload();
  initSync();
  initLifecycle();
  $('dropMaskText').textContent = t('drop.hint');

  // 桌布:只讀目前這一張的 blob;newtab 模式的輪播會自己換一張並繪製
  const advanced = await setupSlideshow(true);
  if (!advanced) await showWallpaper(false, true);
  loadWeather();
}

main();
