// 流璃 FlowGlass — 搜尋列 v2
// 多行自動長高、網址直連、AI 模式膠囊、@前綴切換引擎、自訂引擎、Lens / 語音快捷鈕。
import { t, getLang, UI_LOCALE } from './i18n.js';
import { S, LS, saveSettings, sanitizeHistory } from './state.js';
import { $, loadJSON, saveJSON, sanitizeUrl, toNavigableUrl, toast, uid } from './util.js';
import {
  ENGINE_ORDER, AI_ENGINE_ORDER, MAX_CUSTOM_ENGINES, getEngine, engineName, buildSearchUrl,
  findByKeyword, validTemplate, normKeyword, isBuiltinKeyword,
} from './engines.js';

const MAX_LINES = 5;
const MAX_SUGGEST = 8;
const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;
export const voiceSupported = !!SR;

let history = sanitizeHistory(loadJSON(LS.history, []));
let activeIdx = -1;
let scoped = null;        // 「@yt 」這類前綴臨時指定的引擎 id,只對這次搜尋有效
let scopedKw = '';
let aiMode = false;       // AI 模式膠囊(不持久化,每個新分頁從一般搜尋開始)
let recog = null;         // 進行中的語音辨識

const input = () => $('searchInput');
const eng = id => getEngine(id, S.widgets.search.custom);

/* ============================================================
   搜尋紀錄
   ============================================================ */
export const getHistory = () => history.slice();

export function reloadHistory() {
  history = sanitizeHistory(loadJSON(LS.history, []));
  if (!$('suggestList').classList.contains('hidden')) renderSuggests();
}

export function clearHistory() {
  history = [];
  saveJSON(LS.history, history);
  renderSuggests();
}

function addHistory(q) {
  if (!S.widgets.search.history) return;
  const s = q.trim().slice(0, 500);
  if (!s) return;
  history = [s, ...history.filter(x => x !== s)].slice(0, 60);
  saveJSON(LS.history, history);
}

function removeHistory(q) {
  history = history.filter(x => x !== q);
  saveJSON(LS.history, history);
}

/* ============================================================
   狀態顯示:引擎鈕、前綴標籤、AI 膠囊、清除鈕
   ============================================================ */
function effectiveEngineId(forceAi = false) {
  if (scoped) return scoped;
  if (aiMode || forceAi) return S.widgets.search.aiEngine;
  return S.widgets.search.engine;
}

function updateEngineBtn() {
  const e = eng(effectiveEngineId()) || eng('google');
  const btn = $('engineBtn');
  btn.textContent = e.badge;
  btn.title = engineName(e);
  btn.setAttribute('aria-label', engineName(e));
}

function updateAiUI() {
  const btn = $('aiBtn');
  btn.setAttribute('aria-pressed', String(aiMode));
  $('searchBox').classList.toggle('ai', aiMode);
  const el = input();
  el.placeholder = recog ? t('search.listening') : t(aiMode ? 'search.phAi' : 'search.ph');
}

function updateClearBtn() {
  $('searchClear').classList.toggle('hidden', !input().value && !scoped);
}

function setScope(id, kw = '') {
  scoped = id;
  scopedKw = id ? kw : '';
  if (id) aiMode = false;
  const chip = $('scopeChip');
  if (id) {
    chip.textContent = engineName(eng(id));
    chip.title = '@' + kw;
    chip.classList.remove('hidden');
  } else {
    chip.classList.add('hidden');
  }
  updateAiUI();
  updateEngineBtn();
  updateClearBtn();
}

function setAiMode(on) {
  aiMode = !!on;
  if (aiMode && scoped) setScope(null);
  updateAiUI();
  updateEngineBtn();
  renderSuggests();
}

/* ============================================================
   多行自動長高
   ============================================================ */
function autosize() {
  const el = input();
  const cs = getComputedStyle(el);
  const line = parseFloat(cs.lineHeight) || 24;
  const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const one = line + pad;
  const max = line * MAX_LINES + pad;
  // 先在無動畫狀態量出內容高度,再從舊高度過渡到新高度 → 平滑長高
  const prev = el.style.height || one + 'px';
  el.style.transition = 'none';
  el.style.height = 'auto';
  const target = Math.max(one, Math.min(el.scrollHeight, max));
  el.style.height = prev;
  void el.offsetHeight;
  el.style.transition = '';
  el.style.height = target + 'px';
  el.style.overflowY = el.scrollHeight > max + 1 ? 'auto' : 'hidden';
  $('searchBox').classList.toggle('multi', target > one + 2);
  for (const id of ['suggestList', 'engineMenu']) {
    if (!$(id).classList.contains('hidden')) placePopup($(id));
  }
}

function insertNewline() {
  const el = input();
  el.setRangeText('\n', el.selectionStart, el.selectionEnd, 'end');
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/* ============================================================
   前綴快切:「@yt 」「@ai 」…
   ============================================================ */
function detectPrefix() {
  const el = input();
  const m = /^@([\p{L}\p{N}_-]{1,12})\s([\s\S]*)$/u.exec(el.value);
  if (!m) return;
  const id = findByKeyword(m[1], S.widgets.search.custom);
  if (!id) return;
  el.value = m[2];
  el.setSelectionRange(el.value.length, el.value.length);
  setScope(id, normKeyword(m[1]));
}

/* ============================================================
   送出
   ============================================================ */
function go(url) {
  const safe = sanitizeUrl(url);
  if (safe) location.href = safe;
}

// Gemini 不接受網址帶入問題:先複製到剪貼簿再開啟,使用者直接貼上即可
async function copyThenGo(q, url) {
  try {
    await Promise.race([navigator.clipboard.writeText(q), new Promise(r => setTimeout(r, 400))]);
  } catch { /* 沒有剪貼簿權限就算了 */ }
  go(url);
}

function runSearch(text, { ai = false } = {}) {
  const q = String(text ?? '').trim();
  if (!q) return;
  const useAi = ai || aiMode;
  // 網址直連(有指定引擎或 AI 模式時一律當作提問)
  if (!scoped && !useAi) {
    const url = toNavigableUrl(q);
    if (url) { addHistory(q); go(url); return; }
  }
  const e = eng(scoped || (useAi ? S.widgets.search.aiEngine : S.widgets.search.engine)) || eng('google');
  addHistory(q);
  const url = buildSearchUrl(e, q) || buildSearchUrl(eng('google'), q);
  if (e.clip) copyThenGo(q, url);
  else go(url);
}

function pick(li, opts) {
  if (li.dataset.url) {
    addHistory(li.dataset.text || '');
    go(li.dataset.url);
  } else {
    runSearch(li.dataset.query, opts);
  }
}

function submit(opts = {}) {
  const ul = $('suggestList');
  const lis = ul.querySelectorAll('li');
  if (!ul.classList.contains('hidden') && activeIdx >= 0 && lis[activeIdx]) {
    pick(lis[activeIdx], opts);
    return;
  }
  runSearch(input().value, opts);
}

/* ============================================================
   建議清單
   ============================================================ */
// 彈出層高度不超出視窗;搜尋列被拖到畫面下方時改成往上展開
function placePopup(el) {
  const r = $('searchBox').getBoundingClientRect();
  const GAP = 10, MARGIN = 12;
  const below = innerHeight - r.bottom - GAP - MARGIN;
  const above = r.top - GAP - MARGIN;
  const up = below < 220 && above > below;
  el.classList.toggle('up', up);
  const cap = el.id === 'engineMenu' ? 420 : 320;
  el.style.maxHeight = Math.max(120, Math.min(cap, up ? above : below)) + 'px';
}

function hideSuggests() {
  $('suggestList').classList.add('hidden');
  activeIdx = -1;
  input().setAttribute('aria-expanded', 'false');
  input().removeAttribute('aria-activedescendant');
}

export function renderSuggests() {
  const ul = $('suggestList');
  const el = input();
  const raw = el.value.trim();
  const q = raw.toLowerCase();
  const items = [];

  const nav = !scoped && !aiMode ? toNavigableUrl(raw) : null;
  if (nav) items.push({ type: 'url', url: nav, text: raw });

  if (S.widgets.search.history && history.length) {
    let hs;
    if (!q) {
      hs = history.slice(0, MAX_SUGGEST);
    } else {
      const lower = history.map(h => h.toLowerCase());
      const starts = history.filter((h, i) => lower[i].startsWith(q) && lower[i] !== q);
      const incl = history.filter((h, i) => !lower[i].startsWith(q) && lower[i].includes(q));
      hs = [...starts, ...incl].slice(0, MAX_SUGGEST);
    }
    for (const h of hs) items.push({ type: 'hist', text: h });
  }

  ul.textContent = '';
  activeIdx = -1;
  el.removeAttribute('aria-activedescendant');
  if (items.length === 0 || document.activeElement !== el) { hideSuggests(); return; }

  items.forEach((it, i) => {
    const li = document.createElement('li');
    li.id = 'sg-' + i;
    li.setAttribute('role', 'option');
    const ico = document.createElement('span');
    ico.className = 'hist-ico';
    const txt = document.createElement('span');
    txt.className = 'sg-text';
    if (it.type === 'url') {
      li.className = 'sg-url';
      li.dataset.url = it.url;
      li.dataset.text = it.text;
      ico.textContent = '↗';
      txt.textContent = t('search.goto', { url: it.text });
      li.append(ico, txt);
    } else {
      li.dataset.query = it.text;
      ico.textContent = '↻';
      txt.textContent = it.text;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'sg-del';
      del.tabIndex = -1;
      del.textContent = '✕';
      del.title = t('search.removeHist');
      del.setAttribute('aria-label', t('search.removeHist'));
      // mousedown 就處理並阻止預設:搜尋框不會失焦、清單不會收起
      del.addEventListener('mousedown', e => {
        e.preventDefault();
        e.stopPropagation();
        removeHistory(it.text);
        renderSuggests();
      });
      li.append(ico, txt, del);
    }
    li.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      pick(li, { ai: e.shiftKey });
    });
    ul.appendChild(li);
  });
  placePopup(ul);
  ul.classList.remove('hidden');
  el.setAttribute('aria-expanded', 'true');
}

function moveActive(delta) {
  const lis = $('suggestList').querySelectorAll('li');
  if (!lis.length) return;
  activeIdx = activeIdx < 0 && delta < 0 ? lis.length - 1 : (activeIdx + delta + lis.length) % lis.length;
  lis.forEach((li, i) => {
    li.classList.toggle('active', i === activeIdx);
    li.setAttribute('aria-selected', String(i === activeIdx));
  });
  const cur = lis[activeIdx];
  cur.scrollIntoView({ block: 'nearest' });
  input().setAttribute('aria-activedescendant', cur.id);
}

/* ============================================================
   引擎選單
   ============================================================ */
function menuOpen() { return !$('engineMenu').classList.contains('hidden'); }

export function closeEngineMenu(focusBtn = false) {
  if (!menuOpen()) return;
  $('engineMenu').classList.add('hidden');
  $('w-search').classList.remove('menu-open');
  $('engineBtn').setAttribute('aria-expanded', 'false');
  if (focusBtn) $('engineBtn').focus();
}

function openEngineMenu() {
  renderEngineMenu();
  hideSuggests();
  placePopup($('engineMenu'));
  $('engineMenu').classList.remove('hidden');
  $('w-search').classList.add('menu-open');
  $('engineBtn').setAttribute('aria-expanded', 'true');
  ($('engineMenu').querySelector('.menu-item.sel') || $('engineMenu').querySelector('.menu-item'))?.focus();
}

function renderEngineMenu() {
  const ul = $('engineMenu');
  ul.textContent = '';
  const cur = S.widgets.search.engine;
  const group = (titleKey, ids) => {
    if (!ids.length) return;
    const head = document.createElement('li');
    head.className = 'menu-head';
    head.setAttribute('role', 'presentation');
    head.textContent = t(titleKey);
    ul.appendChild(head);
    for (const id of ids) {
      const e = eng(id);
      if (!e) continue;
      const li = document.createElement('li');
      li.setAttribute('role', 'presentation');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'menu-item' + (id === cur ? ' sel' : '');
      b.setAttribute('role', 'menuitemradio');
      b.setAttribute('aria-checked', String(id === cur));
      if (e.hintKey) b.title = t(e.hintKey);
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = e.badge;
      const name = document.createElement('span');
      name.className = 'mi-name';
      name.textContent = engineName(e);
      b.append(badge, name);
      if (e.kw[0]) {
        const kw = document.createElement('span');
        kw.className = 'kw';
        kw.textContent = '@' + e.kw[0];
        b.appendChild(kw);
      }
      b.addEventListener('click', () => {
        S.widgets.search.engine = id;
        saveSettings();
        aiMode = false;
        setScope(null);
        closeEngineMenu();
        input().focus();
      });
      li.appendChild(b);
      ul.appendChild(li);
    }
  };
  group('search.engines', ENGINE_ORDER);
  group('search.aiEngines', AI_ENGINE_ORDER);
  group('search.customEngines', S.widgets.search.custom.map(c => c.id));
}

/* ============================================================
   語音搜尋(瀏覽器原生 SpeechRecognition;不支援就整顆隱藏)
   ============================================================ */
function setListening(on) {
  $('voiceBtn').classList.toggle('listening', on);
  $('voiceBtn').setAttribute('aria-pressed', String(on));
  updateAiUI();
}

function toggleVoice() {
  if (!SR) return;
  if (recog) { recog.stop(); return; }
  const r = new SR();
  recog = r;
  r.lang = UI_LOCALE[getLang()] || 'en-US';
  r.interimResults = true;
  r.continuous = false;
  r.maxAlternatives = 1;
  let finalText = '';
  r.onresult = ev => {
    let interim = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const res = ev.results[i];
      if (res.isFinal) finalText += res[0].transcript;
      else interim += res[0].transcript;
    }
    const el = input();
    el.value = (finalText + interim).trim();
    autosize();
    updateClearBtn();
  };
  r.onerror = ev => {
    if (ev.error !== 'aborted' && ev.error !== 'no-speech') toast(t('search.voiceErr'));
  };
  r.onend = () => {
    recog = null;
    setListening(false);
    if (finalText.trim()) runSearch(finalText);
  };
  try {
    r.start();
    setListening(true);
  } catch {
    recog = null;
    setListening(false);
    toast(t('search.voiceErr'));
  }
}

/* ============================================================
   設定面板裡的搜尋選項
   ============================================================ */
function renderAiEngineSelect() {
  const sel = $('aiEngineSelect');
  sel.textContent = '';
  for (const id of AI_ENGINE_ORDER) {
    const o = document.createElement('option');
    o.value = id;
    o.textContent = engineName(eng(id));
    sel.appendChild(o);
  }
  sel.value = S.widgets.search.aiEngine;
}

function renderCustomEngineList() {
  const ul = $('customEngineList');
  ul.textContent = '';
  for (const c of S.widgets.search.custom) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'ce-name';
    name.textContent = c.name + (c.kw ? '  @' + c.kw : '');
    name.title = c.url;
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'ce-del';
    del.textContent = '✕';
    del.title = t('set.delete');
    del.setAttribute('aria-label', t('set.delete') + ' ' + c.name);
    del.addEventListener('click', () => {
      const s = S.widgets.search;
      s.custom = s.custom.filter(x => x.id !== c.id);
      if (s.engine === c.id) s.engine = 'google';
      if (scoped === c.id) setScope(null);
      saveSettings();
      syncSearchUI();
    });
    li.append(name, del);
    ul.appendChild(li);
  }
  $('ceForm').classList.toggle('hidden', S.widgets.search.custom.length >= MAX_CUSTOM_ENGINES);
}

function showCeError(msg) {
  const el = $('ceErr');
  el.textContent = msg;
  el.classList.toggle('hidden', !msg);
}

export function reflectSearchSettings() {
  const s = S.widgets.search;
  $('tglHistory').checked = s.history;
  $('tglAiBtn').checked = s.aiBtn;
  $('tglLens').checked = s.lens;
  $('tglVoice').checked = s.voice && voiceSupported;
  $('tglVoice').disabled = !voiceSupported;
  $('voiceNA').classList.toggle('hidden', voiceSupported);
  $('aiEngineSelect').value = s.aiEngine;
}

// 把 S.widgets.search 套到畫面(初始化、設定變更、別的分頁同步)
export function syncSearchUI() {
  const s = S.widgets.search;
  $('aiBtn').classList.toggle('hidden', !s.aiBtn);
  if (!s.aiBtn && aiMode) aiMode = false;
  $('lensBtn').classList.toggle('hidden', !s.lens);
  $('voiceBtn').classList.toggle('hidden', !(s.voice && voiceSupported));
  if (scoped && !eng(scoped)) setScope(null);
  if (menuOpen()) renderEngineMenu();
  renderAiEngineSelect();
  renderCustomEngineList();
  reflectSearchSettings();
  updateEngineBtn();
  updateAiUI();
  if (!s.history && !$('suggestList').classList.contains('hidden')) renderSuggests();
}

// 切換語言後重畫所有含文字的部分
export function relocalizeSearch() {
  if (scoped) $('scopeChip').textContent = engineName(eng(scoped));
  syncSearchUI();
}

function initSearchSettings() {
  $('tglHistory').addEventListener('change', e => {
    S.widgets.search.history = e.target.checked;
    saveSettings();
    syncSearchUI();
  });
  $('clearHistoryBtn').addEventListener('click', clearHistory);
  $('tglAiBtn').addEventListener('change', e => {
    S.widgets.search.aiBtn = e.target.checked;
    saveSettings();
    syncSearchUI();
  });
  $('aiEngineSelect').addEventListener('change', e => {
    S.widgets.search.aiEngine = AI_ENGINE_ORDER.includes(e.target.value) ? e.target.value : 'googleai';
    saveSettings();
    updateEngineBtn();
  });
  $('tglLens').addEventListener('change', e => {
    S.widgets.search.lens = e.target.checked;
    saveSettings();
    syncSearchUI();
  });
  $('tglVoice').addEventListener('change', e => {
    S.widgets.search.voice = e.target.checked && voiceSupported;
    saveSettings();
    syncSearchUI();
  });

  $('ceForm').addEventListener('submit', e => {
    e.preventDefault();
    const s = S.widgets.search;
    const name = $('ceName').value.trim().slice(0, 30);
    const url = validTemplate($('ceUrl').value);
    if (!name || !url) { showCeError(t('set.ceInvalid')); return; }
    const rawKw = $('ceKw').value.trim();
    const kw = normKeyword(rawKw);
    if (rawKw && !kw) { showCeError(t('set.ceInvalid')); return; }
    if (kw && (isBuiltinKeyword(kw) || s.custom.some(c => c.kw === kw))) { showCeError(t('set.ceKwTaken')); return; }
    if (s.custom.length >= MAX_CUSTOM_ENGINES) return;
    s.custom.push({ id: 'c' + uid(), name, url, kw });
    saveSettings();
    $('ceName').value = $('ceUrl').value = $('ceKw').value = '';
    showCeError('');
    syncSearchUI();
  });
  for (const id of ['ceName', 'ceUrl', 'ceKw']) $(id).addEventListener('input', () => showCeError(''));
}

/* ============================================================
   初始化
   ============================================================ */
export function focusSearch() {
  const el = input();
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
}

export function initSearch() {
  const el = input();
  const ul = $('suggestList');

  $('searchForm').addEventListener('submit', e => { e.preventDefault(); submit(); });

  $('engineBtn').addEventListener('click', e => {
    e.stopPropagation();
    if (menuOpen()) closeEngineMenu(); else openEngineMenu();
  });
  $('engineMenu').addEventListener('click', e => e.stopPropagation());
  $('engineMenu').addEventListener('keydown', e => {
    const items = [...$('engineMenu').querySelectorAll('.menu-item')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = items.length;
      items[(i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeEngineMenu(true);
    } else if (e.key === 'Tab') {
      closeEngineMenu();
    }
  });
  document.addEventListener('click', () => closeEngineMenu());

  $('aiBtn').addEventListener('click', () => { setAiMode(!aiMode); el.focus(); });
  $('voiceBtn').addEventListener('click', toggleVoice);
  $('searchClear').addEventListener('click', () => {
    el.value = '';
    setScope(null);
    autosize();
    updateClearBtn();
    el.focus();
    renderSuggests();
  });

  el.addEventListener('input', () => {
    detectPrefix();
    autosize();
    updateClearBtn();
    renderSuggests();
  });
  el.addEventListener('focus', renderSuggests);
  el.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement !== el) hideSuggests();
  }, 140));

  el.addEventListener('keydown', e => {
    // 中文/日文輸入法選字中:Enter 是確認候選字、Esc 是取消組字,不能當成搜尋指令
    if (e.isComposing || e.keyCode === 229) return;
    const open = !ul.classList.contains('hidden') && ul.children.length > 0;
    switch (e.key) {
      case 'Enter':
        if (e.altKey) { e.preventDefault(); insertNewline(); return; }
        e.preventDefault();
        submit({ ai: e.shiftKey });
        return;
      case 'ArrowDown':
      case 'ArrowUp':
        // 多行時上下鍵要拿來移動游標,不搶
        if (!open || el.value.includes('\n')) return;
        e.preventDefault();
        moveActive(e.key === 'ArrowDown' ? 1 : -1);
        return;
      case 'Escape':
        if (open) { e.preventDefault(); e.stopPropagation(); hideSuggests(); return; }
        if (scoped) { e.preventDefault(); e.stopPropagation(); setScope(null); return; }
        return;
      case 'Tab':
        // 有字時 Tab 切換 AI 模式;空白時保留原本的焦點移動,不困住鍵盤使用者
        if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
        if (!S.widgets.search.aiBtn || !el.value.trim()) return;
        e.preventDefault();
        setAiMode(!aiMode);
        return;
      case 'Backspace':
        if (scoped && el.selectionStart === 0 && el.selectionEnd === 0) {
          e.preventDefault();
          const kw = scopedKw;
          setScope(null);
          if (!el.value && kw) {
            el.value = '@' + kw;
            el.setSelectionRange(el.value.length, el.value.length);
            updateClearBtn();
          }
        }
        return;
      default:
    }
  });

  // 「/」聚焦搜尋框(正在輸入別的東西時不搶)
  document.addEventListener('keydown', e => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const a = document.activeElement;
    if (a && (a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
    if (!S.widgets.search.on || !$('modalBackdrop').classList.contains('hidden')) return;
    e.preventDefault();
    focusSearch();
  });

  initSearchSettings();
  syncSearchUI();
  autosize();
  updateClearBtn();
}
