'use strict';

/* ================================================================
   words4kids — frontend
   Runs inside Tauri; also runs in a plain browser as a preview
   (nothing is locked there and the page is kept in localStorage).
   ================================================================ */

// ---------- Tauri bridge (with a browser-preview fallback) ----------
const TAURI = window.__TAURI__;
const previewBus = {};
const invoke = TAURI ? TAURI.core.invoke : previewInvoke;
const listen = TAURI
  ? TAURI.event.listen
  : async (name, fn) => { (previewBus[name] ||= []).push(fn); };

// Browser preview only: added fonts live in memory until the tab reloads.
const previewFonts = new Map();

async function previewInvoke(cmd, args, opts) {
  switch (cmd) {
    case 'user_fonts': return [...previewFonts.keys()].sort();
    case 'user_font_read': return previewFonts.get(args.name).slice().buffer;
    case 'user_font_add': {
      let name = decodeURIComponent(opts.headers['x-font-name']);
      for (let n = 2; previewFonts.has(name); n++) name = name.replace(/( \(\d+\))?(\.\w+)$/, ` (${n})$2`);
      previewFonts.set(name, new Uint8Array(args));
      return name;
    }
    case 'user_font_remove': previewFonts.delete(args.name); return;
    case 'system_fonts': {
      const list = [];
      for (const pkg of ['caveat', 'lobster', 'pacifico', 'comfortaa']) {
        const path = `/node_modules/@fontsource/${pkg}/files/${pkg}-latin-400-normal.woff`;
        const info = await window.W4K_parseFont(await (await fetch(path)).arrayBuffer());
        list.push({ path, family: info.family, ranges: info.ranges });
      }
      return list;
    }
    case 'system_font_read': return (await fetch(args.path)).arrayBuffer();
    case 'load_state': return localStorage.getItem('words4kids');
    case 'save_state': localStorage.setItem('words4kids', args.data); return;
    case 'platform_info':
      return { os: 'browser', session: 'other', notes: ['Browser preview: Kid Mode does not lock anything here.'] };
    case 'lock_kid':
      document.documentElement.requestFullscreen?.().catch(() => {});
      return { level: 'partial', notes: ['Browser preview: Kid Mode does not lock anything here.'] };
    case 'unlock_kid':
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      (previewBus['kid-unlocked'] || []).forEach(fn => fn({ payload: null }));
      return;
  }
}

// ---------- Constants ----------
const MAX_LETTERS = 20000;
const IDLE_LIMIT = 50;        // only the newest animated letters keep moving
const ENTER_SECONDS = 0.6;

// Bright colors that stay readable on the cream page.
const PALETTE = [
  '#e53935', '#d81b60', '#8e24aa', '#5e35b1', '#3949ab', '#1e88e5',
  '#00897b', '#2e7d32', '#ef6c00', '#f4511e', '#6d4c41', '#00838f',
];

// All bundled OFL fonts and the language groups, from src/fonts/fonts.js:
// FONTS = [{ family, langs: [lang id], ranges: [[from, to] code points] }].
// Fonts the parent adds join this list at startup (see loadUserFonts), with
// `user: true`, `file` (its name in the fonts folder) and `face` (FontFace).
const FONTS = window.W4K_FONTS || [];
const LANGS = window.W4K_LANGS || [];
const fontByName = new Map(FONTS.map(f => [f.family, f]));
const hasFont = family => fontByName.has(family);
const fontCovers = (f, cp) => f.ranges.some(([a, b]) => cp >= a && cp <= b);
/** Language groups whose sample letters all fall in `ranges`. */
const langsFor = ranges => LANGS
  .filter(l => [...l.sample].every(ch => fontCovers({ ranges }, ch.codePointAt(0))))
  .map(l => l.id);
// After the chosen font, letters it can't draw come from these.
const FALLBACK_FONTS = '"Noto Sans", "Noto Sans Georgian", "Noto Sans Armenian", ' +
  '"Noto Sans Ethiopic", "Segoe UI", sans-serif';
const DEFAULT_FONTS = {
  normal: 'Didact Gothic',
  funky: ['Caveat', 'Chewy', 'Bungee', 'Pacifico', 'Press Start 2P',
          'Bangers', 'Amatic SC', 'Oi', 'Mynerve', 'Luckiest Guy'],
  useThick: true,   // Funky may pick thick fonts
  useThin: true,    // … and thin ones
};

const MODES = ['normal', 'colorful', 'funky', 'animated'];
const MODE_NAMES = { normal: 'Normal', colorful: 'Colorful', funky: 'Funky', animated: 'Animated' };
const ENTRANCES = ['pop', 'bounce', 'spin', 'drop', 'jelly', 'swoop'];
const IDLES = ['wobble', 'float', 'pulse', 'swing'];

const DEFAULT_SETTINGS = {
  combo: { ctrl: true, shift: true, alt: true, code: 'F5' },
  size: 80,
  enabled: { normal: true, colorful: true, funky: true, animated: true },
  mode: 'normal',
  fonts: DEFAULT_FONTS,
  allowLayout: true,   // kid may switch keyboard language in Kid Mode
};

// ---------- State ----------
let settings = structuredClone(DEFAULT_SETTINGS);
let letters = [];       // { c, m, k?, f?, e?, i?, d? }
let els = [];           // DOM element for each letter
let idleQueue = [];     // animated elements still moving
let kid = false;
let recording = false;
let platformNotes = [];

// ---------- DOM ----------
const $ = id => document.getElementById(id);
const page = $('page');
const caret = $('caret');
const pageWrap = $('page-wrap');

// ---------- Helpers ----------
const rand = n => Math.floor(Math.random() * n);
const pick = arr => arr[rand(arr.length)];

function pickOther(n, last) {
  if (n < 2) return 0;
  let i = rand(n);
  while (i === last) i = rand(n);
  return i;
}

/** Whether Funky may use this font, given the thick/thin tick boxes. */
function weightAllowed(family) {
  const w = FONT_WEIGHT.get(family);
  if (w === 'thick') return settings.fonts.useThick !== false;
  if (w === 'thin') return settings.fonts.useThin !== false;
  return true;
}

/** Picked fonts Funky can use for this character. */
function funkyPool(ch) {
  const cp = ch.codePointAt(0);
  return settings.fonts.funky
    .map(name => fontByName.get(name))
    .filter(f => f && weightAllowed(f.family) && fontCovers(f, cp))
    .map(f => f.family);
}

/** The family name of a font that can draw `ch` (not the same as `last`),
 *  or undefined to use the normal font. Saved by name, so changing the
 *  font list never scrambles saved pages. */
function pickFont(ch, last) {
  const ok = funkyPool(ch);
  if (!ok.length) return undefined;
  const others = ok.filter(f => f !== last);
  return pick(others.length ? others : ok);
}

// ---------- Letters ----------
function makeLetter(c) {
  const m = settings.mode;
  const L = { c, m };
  if (c === ' ' || c === '\n' || m === 'normal') return L;
  const prev = letters[letters.length - 1];
  L.k = pickOther(PALETTE.length, prev?.k);
  if (m === 'funky' || m === 'animated') L.f = pickFont(c, prev?.f);
  if (m === 'animated') {
    L.e = pick(ENTRANCES);
    L.i = pick(IDLES);
    L.d = +(1.6 + Math.random() * 1.6).toFixed(2);
  }
  return L;
}

function buildEl(L) {
  if (L.c === '\n') {
    const el = document.createElement('div');
    el.className = 'nl';
    return el;
  }
  const el = document.createElement('span');
  if (L.c === ' ') {
    el.className = 'sp';
    return el;
  }
  el.className = 'ch';
  el.textContent = L.c;
  if (L.k != null) el.style.color = PALETTE[L.k % PALETTE.length];
  // A font removed from the app falls back to the normal font.
  // Letters keep their font even if it is later unticked in the picker.
  if (typeof L.f === 'string' && hasFont(L.f)) {
    el.style.fontFamily = `"${L.f}", var(--normal-font)`;
  }
  return el;
}

function setAnimation(el, L, { entrance, idle }) {
  const parts = [];
  if (entrance) parts.push(`enter-${L.e} ${ENTER_SECONDS}s ease-out both`);
  if (idle) {
    const delay = entrance ? `${ENTER_SECONDS}s` : `-${(Math.random() * L.d).toFixed(2)}s`;
    parts.push(`idle-${L.i} ${L.d}s ease-in-out ${delay} infinite`);
  }
  el.style.animation = parts.length ? parts.join(', ') : 'none';
}

function trackIdle(el) {
  idleQueue.push(el);
  while (idleQueue.length > IDLE_LIMIT) {
    const old = idleQueue.shift();
    old.style.animation = 'none';
  }
}

/** Puts the caret right after the last letter (inside its word, so it
 *  follows a long word that wraps over several lines). */
function placeCaret() {
  const last = els[els.length - 1];
  const parent = last && last.parentNode.classList.contains('word') ? last.parentNode : page;
  parent.appendChild(caret);
}

function appendDom(L, fresh) {
  const el = buildEl(L);
  caret.remove();
  if (L.c === '\n' || L.c === ' ') {
    page.appendChild(el);
  } else {
    let word = page.lastElementChild;
    if (!word || !word.classList.contains('word')) {
      word = document.createElement('span');
      word.className = 'word';
      page.appendChild(word);
    }
    word.appendChild(el);
  }
  els.push(el);
  placeCaret();
  if (L.m === 'animated' && el.classList.contains('ch') && fresh) {
    setAnimation(el, L, { entrance: true, idle: true });
    trackIdle(el);
  }
  return el;
}

function renderAll() {
  page.replaceChildren(caret);
  els = [];
  idleQueue = [];
  letters.forEach(L => appendDom(L, false));
  // The newest animated letters come back to life (without the entrance).
  const animated = [];
  for (let i = letters.length - 1; i >= 0 && animated.length < IDLE_LIMIT; i--) {
    if (letters[i].m === 'animated' && els[i].classList.contains('ch')) animated.unshift(i);
  }
  for (const i of animated) {
    setAnimation(els[i], letters[i], { entrance: false, idle: true });
    idleQueue.push(els[i]);
  }
  scrollToCaret();
}

const MARK = /^\p{M}+$/u;

function typeChar(c) {
  // A combining mark (an accent typed after its letter) joins that letter,
  // so it is drawn on it and goes away with it on Backspace.
  const prev = letters[letters.length - 1];
  if (MARK.test(c) && prev && prev.c !== ' ' && prev.c !== '\n') {
    prev.c += c;
    els[els.length - 1].textContent = prev.c;
    scheduleSave();
    return;
  }
  if (letters.length >= MAX_LETTERS) return;
  const L = makeLetter(c);
  letters.push(L);
  appendDom(L, true);
  scrollToCaret();
  scheduleSave();
}

function backspace() {
  if (!letters.length) return;
  letters.pop();
  const el = els.pop();
  const parent = el.parentNode;
  caret.remove();
  el.remove();
  if (parent && parent.classList.contains('word') && !parent.firstChild) parent.remove();
  placeCaret();
  const qi = idleQueue.indexOf(el);
  if (qi >= 0) idleQueue.splice(qi, 1);
  scrollToCaret();
  scheduleSave();
}

function clearPage() {
  letters = [];
  renderAll();
  scheduleSave();
}

/** Keeps the caret in view with about one line of room below it. */
function scrollToCaret() {
  const c = caret.getBoundingClientRect();
  const w = pageWrap.getBoundingClientRect();
  const margin = settings.size * 0.6;
  if (c.bottom + margin > w.bottom) pageWrap.scrollTop += c.bottom + margin - w.bottom;
  else if (c.top - margin < w.top) pageWrap.scrollTop -= w.top - (c.top - margin);
}

// ---------- Saving ----------
let saveTimer = null;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 300);
}
function saveNow() {
  clearTimeout(saveTimer);
  const data = JSON.stringify({ v: 1, settings, letters });
  invoke('save_state', { data }).catch(err => console.error('save failed', err));
}

async function loadState() {
  try {
    const raw = await invoke('load_state');
    if (!raw) return;
    const s = JSON.parse(raw);
    if (s.settings) {
      settings = { ...structuredClone(DEFAULT_SETTINGS), ...s.settings };
      settings.enabled = { ...DEFAULT_SETTINGS.enabled, ...s.settings.enabled };
      settings.combo = { ...DEFAULT_SETTINGS.combo, ...s.settings.combo };
      const f = s.settings.fonts || {};
      settings.fonts = {
        normal: hasFont(f.normal) ? f.normal : DEFAULT_FONTS.normal,
        funky: Array.isArray(f.funky) ? f.funky.filter(hasFont) : [...DEFAULT_FONTS.funky],
        useThick: f.useThick !== false,
        useThin: f.useThin !== false,
      };
      if (!settings.fonts.funky.length) settings.fonts.funky = [...DEFAULT_FONTS.funky];
    }
    if (Array.isArray(s.letters)) letters = s.letters.filter(L => L && typeof L.c === 'string');
  } catch (err) {
    console.error('could not load saved page', err);
  }
}

// ---------- Mode buttons ----------
function modeButtonContent(mode) {
  const a = document.createElement('span');
  const b = document.createElement('span');
  a.textContent = 'A';
  b.textContent = 'a';
  if (mode !== 'normal') {
    a.style.color = PALETTE[0];
    b.style.color = PALETTE[5];
  }
  if (mode === 'funky' || mode === 'animated') {
    a.style.fontFamily = '"Bungee", var(--normal-font)';
    b.style.fontFamily = '"Pacifico", var(--normal-font)';
    b.style.color = PALETTE[7];
  }
  return [a, b];
}

function renderModes() {
  const nav = $('modes');
  nav.innerHTML = '';
  if (!settings.enabled[settings.mode]) settings.mode = MODES.find(m => settings.enabled[m]) || 'normal';
  for (const mode of MODES) {
    if (!settings.enabled[mode]) continue;
    const btn = document.createElement('button');
    btn.className = `mode-btn ${mode}` + (mode === settings.mode ? ' active' : '');
    btn.tabIndex = -1;
    btn.title = MODE_NAMES[mode];
    btn.append(...modeButtonContent(mode));
    btn.addEventListener('click', () => {
      settings.mode = mode;
      renderModes();
      scheduleSave();
    });
    nav.appendChild(btn);
  }
}

function renderModeToggles() {
  const box = $('mode-toggles');
  box.querySelectorAll('label').forEach(l => l.remove());
  for (const mode of MODES) {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!settings.enabled[mode];
    cb.addEventListener('change', () => {
      const count = MODES.filter(m => settings.enabled[m]).length;
      if (!cb.checked && count <= 1) { cb.checked = true; return; } // keep at least one
      settings.enabled[mode] = cb.checked;
      renderModes();
      scheduleSave();
    });
    label.append(cb, MODE_NAMES[mode]);
    box.appendChild(label);
  }
}

// ---------- Exit combination ----------
function codeLabel(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return code;
}
function comboText(c) {
  return [c.ctrl && 'Ctrl', c.shift && 'Shift', c.alt && 'Alt', c.code && codeLabel(c.code)]
    .filter(Boolean).join(' + ');
}
function matchesCombo(e) {
  const c = settings.combo;
  return e.code === c.code && e.ctrlKey === c.ctrl && e.shiftKey === c.shift && e.altKey === c.alt;
}
const RECORDABLE = /^(Key[A-Z]|Digit\d|F([1-9]|1\d|2[0-4])|Escape|Space|Enter|Backspace|Tab|Insert|Delete|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|Pause|ScrollLock)$/;
const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

function startRecording() {
  recording = true;
  $('recorder-live').textContent = '';
  $('recorder').hidden = false;
}
function stopRecording() {
  recording = false;
  $('recorder').hidden = true;
}
function onRecordKey(e) {
  e.preventDefault();
  e.stopPropagation();
  if (e.type !== 'keydown') return;
  const mods = { ctrl: e.ctrlKey, shift: e.shiftKey, alt: e.altKey };
  const modCount = Object.values(mods).filter(Boolean).length;
  if (e.code === 'Escape' && modCount === 0) { stopRecording(); return; }
  if (MODIFIER_CODES.test(e.code)) {
    $('recorder-live').textContent = comboText({ ...mods, code: '' }) + ' + …';
    return;
  }
  if (modCount < 2 || !RECORDABLE.test(e.code)) {
    $('recorder-live').textContent = 'Hold two of Ctrl / Shift / Alt first';
    return;
  }
  settings.combo = { ...mods, code: e.code };
  $('combo-text').textContent = comboText(settings.combo);
  saveNow();
  stopRecording();
}

// ---------- Fonts (parent mode picker) ----------
let fontPanelOpen = false;
const langFilter = new Set();     // language ids ticked above the grid

// Thick or thin, measured from how much ink each font puts on the page
// (see classifyFonts). Fonts not measured yet count as regular.
const FONT_WEIGHT = new Map();    // family -> 'thick' | 'thin' | 'regular'
const FONT_INK = new Map();       // family -> stroke width (share of font size)
const THICK_STROKE = 0.135;
const THIN_STROKE = 0.066;

/** Draws a sample in each font and measures its typical stroke width: the
 *  median length of the ink runs along each pixel row. */
async function classifyFonts(list = FONTS) {
  const sample = 'HOxamnoegd';
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = 1700;
  canvas.height = 260;
  const { width: W, height: H } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (const f of list) {
    await document.fonts.load(`${size}px "${f.family}"`, sample).catch(() => {});
    ctx.clearRect(0, 0, W, H);
    ctx.font = `${size}px "${f.family}"`;
    ctx.fillStyle = '#000';
    ctx.fillText(sample, 20, 190);
    const data = ctx.getImageData(0, 0, W, H).data;
    const runs = [];
    for (let y = 0; y < H; y++) {
      let run = 0;
      for (let x = 0; x < W; x++) {
        if (data[(y * W + x) * 4 + 3] > 128) run++;
        else if (run) { runs.push(run); run = 0; }
      }
      if (run) runs.push(run);
    }
    runs.sort((a, b) => a - b);
    const stroke = (runs[runs.length >> 1] || 0) / size;
    FONT_INK.set(f.family, +stroke.toFixed(3));
    FONT_WEIGHT.set(f.family, stroke >= THICK_STROKE ? 'thick' : stroke <= THIN_STROKE ? 'thin' : 'regular');
  }
}

function applyNormalFont() {
  document.documentElement.style.setProperty(
    '--normal-font', `"${settings.fonts.normal}", ${FALLBACK_FONTS}`);
}

function fontSummaryText() {
  const picked = settings.fonts.funky.filter(hasFont);
  const used = picked.filter(weightAllowed).length;
  const left = used < picked.length ? ` (${used} in use)` : '';
  return `Normal: ${settings.fonts.normal} · Funky: ${picked.length} fonts${left}`;
}

function updateFontSummaries() {
  $('fonts-summary').textContent = fontSummaryText();
  $('font-panel-summary').textContent = fontSummaryText();
}

function renderLangFilters() {
  const box = $('lang-filters');
  box.innerHTML = '';
  for (const lang of LANGS) {
    const chip = document.createElement('span');
    chip.className = 'chip' + (langFilter.has(lang.id) ? ' on' : '');
    const count = document.createElement('span');
    count.className = 'count';
    const pool = browse.on ? browse.usable() : FONTS;
    count.textContent = pool.filter(f => f.langs.includes(lang.id)).length;
    chip.append(lang.name, count);
    chip.title = lang.sample;
    chip.addEventListener('click', () => {
      if (langFilter.has(lang.id)) langFilter.delete(lang.id);
      else langFilter.add(lang.id);
      renderLangFilters();
      renderFontGrid();
    });
    box.appendChild(chip);
  }
}

/** Second sample line: the ticked languages, else the font's own
 *  non-Latin alphabets, else accented Latin letters. */
function secondSample(f) {
  const short = id => [...LANGS.find(l => l.id === id).sample].slice(0, 8).join('');
  let ids = [...langFilter];
  if (!ids.length) {
    ids = f.langs.filter(id => ['greek', 'cyrillic', 'georgian', 'armenian', 'ethiopic', 'vietnamese'].includes(id)).slice(0, 2);
  }
  if (!ids.length) return 'Åø Ää Ąę Łł Şğ Ññ';
  return ids.map(short).join(' · ');
}

function renderFontGrid() {
  const grid = $('font-grid');
  const keepScroll = grid.scrollTop; // clicking a card shouldn't jump to the top
  if (browse.on) renderSystemGrid();
  else renderAppFontGrid();
  grid.scrollTop = keepScroll;
}

function renderAppFontGrid() {
  const grid = $('font-grid');
  grid.innerHTML = '';
  const ordered = [...FONTS.filter(f => f.user), ...FONTS.filter(f => !f.user)];
  for (const f of ordered) {
    if ([...langFilter].some(id => !f.langs.includes(id))) continue;
    const on = settings.fonts.funky.includes(f.family);
    const weight = FONT_WEIGHT.get(f.family) || 'regular';
    const unused = on && !weightAllowed(f.family);
    const card = document.createElement('div');
    card.className = 'font-card' + (on ? ' on' : '') + (unused ? ' unused' : '') +
      (settings.fonts.normal === f.family ? ' normal' : '');

    const top = document.createElement('div');
    top.className = 'top';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = on;
    cb.tabIndex = -1;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = f.family;
    top.append(cb, name);
    if (f.user) {
      const added = document.createElement('span');
      added.className = 'tag added';
      added.textContent = 'Added';
      added.title = f.file;
      top.append(added);
    }
    if (weight !== 'regular') {
      const tag = document.createElement('span');
      tag.className = `tag ${weight}`;
      tag.textContent = weight === 'thick' ? 'Thick' : 'Thin';
      tag.title = `stroke ${FONT_INK.get(f.family)}`;
      top.append(tag);
    }
    const spacer = document.createElement('span');
    spacer.className = 'spacer';
    const normalLabel = document.createElement('label');
    normalLabel.title = 'Use for Normal mode';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'normal-font';
    radio.tabIndex = -1;
    radio.checked = settings.fonts.normal === f.family;
    normalLabel.append(radio, ' Normal');
    top.append(spacer, normalLabel);
    if (f.user) {
      // Two clicks to remove, so a stray click can't do it.
      const del = document.createElement('button');
      del.className = 'small remove';
      del.tabIndex = -1;
      del.textContent = 'Remove';
      del.title = 'Remove this font from the app';
      let armed = null;
      del.addEventListener('click', e => {
        e.stopPropagation();
        if (!armed) {
          del.textContent = 'Sure?';
          del.classList.add('armed');
          armed = setTimeout(() => {
            armed = null;
            del.textContent = 'Remove';
            del.classList.remove('armed');
          }, 3000);
          return;
        }
        clearTimeout(armed);
        removeUserFont(f);
      });
      top.append(del);
    }

    const s1 = document.createElement('div');
    s1.className = 's1';
    s1.textContent = 'Aa Bb Gg 123 ?!';
    const s2 = document.createElement('div');
    s2.className = 's2';
    s2.textContent = secondSample(f);
    for (const el of [s1, s2]) el.style.fontFamily = `"${f.family}", var(--normal-font)`;

    const langs = document.createElement('div');
    langs.className = 'langs';
    for (const lang of LANGS) {
      const box = document.createElement('span');
      const yes = f.langs.includes(lang.id);
      box.className = 'lang' + (yes ? ' yes' : '');
      box.textContent = (yes ? '✓ ' : '') + lang.name;
      langs.appendChild(box);
    }

    card.append(top, s1, s2, langs);
    if (f.user && !f.langs.length) {
      const basic = document.createElement('div');
      basic.className = 'why basic';
      basic.textContent = 'Basic letters only: accented letters come from the normal font';
      card.appendChild(basic);
    }
    if (unused) {
      const why = document.createElement('div');
      why.className = 'why';
      why.textContent = `Not used now: ${weight} fonts are switched off`;
      card.appendChild(why);
    }

    normalLabel.addEventListener('click', e => {
      e.stopPropagation();
      settings.fonts.normal = f.family;
      applyNormalFont();
      fontsChanged();
    });
    card.addEventListener('click', () => {
      const list = settings.fonts.funky;
      const i = list.indexOf(f.family);
      if (i >= 0) {
        if (list.length === 1) return; // keep at least one funky font
        list.splice(i, 1);
      } else {
        list.push(f.family);
      }
      fontsChanged();
    });
    grid.appendChild(card);
  }
  if (!grid.children.length) {
    const p = document.createElement('p');
    p.textContent = 'No font supports all the ticked languages together.';
    grid.appendChild(p);
  }
}

function fontsChanged() {
  updateFontSummaries();
  renderFontGrid();
  scheduleSave();
}

function openFontPanel() {
  fontPanelOpen = true;
  $('font-panel').hidden = false;
  $('use-thick').checked = settings.fonts.useThick !== false;
  $('use-thin').checked = settings.fonts.useThin !== false;
  renderLangFilters();
  renderFontGrid();
  updateFontSummaries();
}
function closeFontPanel() {
  fontPanelOpen = false;
  setFontStatus([]);
  if (browse.on) leaveBrowse();
  $('font-panel').hidden = true;
}

// ---------- Fonts the parent adds ----------
// Saved as plain files in the app's data folder (%APPDATA%\words4kids\fonts
// or ~/.local/share/words4kids/fonts) and loaded at every start.
const MAX_FONT_BYTES = 40 * 1024 * 1024;

/** A family name for CSS that no other font in the list uses. */
function uniqueFamily(name) {
  const base = (name.replace(/["\\\u0000-\u001f]/g, '').trim() || 'Added font').slice(0, 60);
  if (!fontByName.has(base)) return base;
  for (let n = 1; ; n++) {
    const candidate = `${base} (added${n > 1 ? ' ' + n : ''})`;
    if (!fontByName.has(candidate)) return candidate;
  }
}

/** Checks a font file and loads it into the page (not yet in the list). */
async function makeUserFont(buf, fileName) {
  const info = await window.W4K_parseFont(buf);
  // It must draw letters, not only symbols.
  const wanted = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' + LANGS.map(l => l.sample).join('');
  const drawn = [...wanted].filter(ch => fontCovers(info, ch.codePointAt(0))).length;
  if (drawn < 20) throw new Error('This font has no letters for the alphabets the app supports.');
  const family = uniqueFamily(info.family || fileName.replace(/\.[^.]+$/, ''));
  const face = new FontFace(family, buf);
  try {
    await face.load();
  } catch {
    throw new Error('This font couldn\'t be loaded; the file may be damaged.');
  }
  return { family, langs: langsFor(info.ranges), ranges: info.ranges, user: true,
           file: fileName, face, source: info.family, glyphs: drawn };
}

function installUserFont(f) {
  document.fonts.add(f.face);
  FONTS.push(f);
  fontByName.set(f.family, f);
}

/** Loads the fonts the parent added earlier. Runs before the saved page,
 *  so letters typed in them keep their font. */
async function loadUserFonts() {
  const names = await invoke('user_fonts').catch(() => []);
  for (const name of names) {
    try {
      const buf = await invoke('user_font_read', { name });
      installUserFont(await makeUserFont(buf, name));
    } catch (err) {
      console.warn('added font skipped', name, err);
      note(`added font skipped: ${name}: ${err.message || err}`);
    }
  }
}

function setFontStatus(lines, bad) {
  const el = $('font-status');
  el.hidden = !lines.length;
  el.className = bad ? 'bad' : '';
  el.textContent = lines.join(' · ');
}

async function addFontFiles(files) {
  const done = [], failed = [];
  setFontStatus(['Adding…']);
  for (const file of files) {
    try {
      if (file.size > MAX_FONT_BYTES) throw new Error('This file is too big for a font.');
      const buf = await file.arrayBuffer();
      const f = await makeUserFont(buf, file.name);
      const twin = FONTS.find(o => o.user && o.source === f.source &&
        o.ranges.length === f.ranges.length && o.glyphs === f.glyphs);
      if (twin) throw new Error(`Already added as ${twin.family}.`);
      f.file = await invoke('user_font_add', new Uint8Array(buf),
        { headers: { 'x-font-name': encodeURIComponent(file.name) } });
      installUserFont(f);
      await classifyFonts([f]);
      settings.fonts.funky.push(f.family);
      done.push(`Added ${f.family}`);
    } catch (err) {
      failed.push(`${file.name}: ${err.message || err}`);
    }
  }
  setFontStatus([...done, ...failed], failed.length > 0);
  renderLangFilters();
  fontsChanged();
}

async function removeUserFont(f) {
  try {
    await invoke('user_font_remove', { name: f.file });
  } catch (err) {
    setFontStatus([`Couldn't remove ${f.family}: ${err.message || err}`], true);
    return;
  }
  document.fonts.delete(f.face);
  FONTS.splice(FONTS.indexOf(f), 1);
  fontByName.delete(f.family);
  settings.fonts.funky = settings.fonts.funky.filter(n => n !== f.family);
  if (!settings.fonts.funky.length) settings.fonts.funky = [...DEFAULT_FONTS.funky];
  if (settings.fonts.normal === f.family) settings.fonts.normal = DEFAULT_FONTS.normal;
  applyNormalFont();
  // Letters typed in it now use the normal font.
  renderAll();
  setFontStatus([`Removed ${f.family}`]);
  renderLangFilters();
  fontsChanged();
}

// ---------- "From this computer": the installed fonts ----------
// Rust lists them (src-tauri/src/sysfonts.rs: one regular face per family,
// with the letters each can draw). Cards load their font only when they
// scroll into view, and adding one goes through addFontFiles like a file.
const browse = {
  on: false,
  list: null,              // [{ path, family, ranges, langs, usable }] once loaded
  query: '',
  previews: new Map(),     // path -> FontFace loaded for a card's samples
  observer: null,
  usable() { return (this.list || []).filter(f => f.usable); },
};

/** Whether a font can draw enough letters to be worth listing. */
function drawsLetters(ranges) {
  const wanted = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' + LANGS.map(l => l.sample).join('');
  return [...wanted].filter(ch => fontCovers({ ranges }, ch.codePointAt(0))).length >= 20;
}

async function enterBrowse() {
  browse.on = true;
  browse.query = '';
  $('font-search').value = '';
  $('browse-bar').hidden = false;
  $('font-head-buttons').hidden = true;
  langFilter.clear();
  if (!browse.list) {
    $('browse-count').textContent = 'Looking for fonts on this computer…';
    $('font-grid').innerHTML = '';
    try {
      const list = await invoke('system_fonts');
      browse.list = list.map(f => ({ ...f, langs: langsFor(f.ranges), usable: drawsLetters(f.ranges) }));
    } catch (err) {
      browse.list = null;
      $('browse-count').textContent = `Couldn't list this computer's fonts: ${err.message || err}`;
      return;
    }
  }
  if (!browse.on) return; // left while loading
  renderLangFilters();
  renderFontGrid();
  setTimeout(() => $('font-search').focus(), 0);
}

function leaveBrowse() {
  browse.on = false;
  browse.observer?.disconnect();
  for (const face of browse.previews.values()) document.fonts.delete(face);
  browse.previews.clear();
  $('browse-bar').hidden = true;
  $('font-head-buttons').hidden = false;
  langFilter.clear();
  renderLangFilters();
  renderFontGrid();
}

/** What adding this installed font would give: 'added', 'bundled' or ''. */
function systemFontState(sf) {
  if (FONTS.some(f => f.user && f.source === sf.family)) return 'added';
  const same = fontByName.get(sf.family);
  if (same && !same.user) return 'bundled';
  return '';
}

async function loadPreview(sf, els) {
  let face = browse.previews.get(sf.path);
  if (!face) {
    const buf = await invoke('system_font_read', { path: sf.path });
    face = new FontFace(`w4k-preview-${browse.previews.size}`, buf);
    browse.previews.set(sf.path, face);
    await face.load();
    document.fonts.add(face);
  }
  for (const el of els) el.style.fontFamily = `"${face.family}", var(--normal-font)`;
}

function renderSystemGrid() {
  const grid = $('font-grid');
  grid.innerHTML = '';
  browse.observer?.disconnect();
  browse.observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      browse.observer.unobserve(e.target);
      const sf = e.target._font;
      loadPreview(sf, e.target.querySelectorAll('.s1, .s2')).catch(() => {
        e.target.querySelector('.s1').textContent = '(no preview)';
      });
    }
  }, { rootMargin: '200px' });

  const q = browse.query.trim().toLowerCase();
  const all = browse.usable();
  const shown = all.filter(sf =>
    (!q || sf.family.toLowerCase().includes(q)) &&
    [...langFilter].every(id => sf.langs.includes(id)));
  $('browse-count').textContent = `${shown.length} of ${all.length} fonts on this computer`;

  for (const sf of shown) {
    const state = systemFontState(sf);
    const card = document.createElement('div');
    card.className = 'font-card system' + (state ? ' on' : '');
    card._font = sf;

    const top = document.createElement('div');
    top.className = 'top';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = sf.family;
    name.title = sf.path;
    const spacer = document.createElement('span');
    spacer.className = 'spacer';
    const add = document.createElement('button');
    add.className = 'small add';
    add.tabIndex = -1;
    add.textContent = state === 'added' ? 'Added ✓' : state === 'bundled' ? 'Already in the app' : 'Add';
    add.disabled = !!state;
    add.addEventListener('click', async () => {
      add.disabled = true;
      add.textContent = 'Adding…';
      try {
        const buf = await invoke('system_font_read', { path: sf.path });
        const fileName = sf.path.split(/[\\/]/).pop();
        await addFontFiles([new File([buf], fileName)]);
      } catch (err) {
        setFontStatus([`${sf.family}: ${err.message || err}`], true);
      }
      renderFontGrid();
    });
    top.append(name, spacer, add);

    const s1 = document.createElement('div');
    s1.className = 's1';
    s1.textContent = 'Aa Bb Gg 123 ?!';
    const s2 = document.createElement('div');
    s2.className = 's2';
    s2.textContent = secondSample(sf);

    const langs = document.createElement('div');
    langs.className = 'langs';
    for (const lang of LANGS) {
      const box = document.createElement('span');
      const yes = sf.langs.includes(lang.id);
      box.className = 'lang' + (yes ? ' yes' : '');
      box.textContent = (yes ? '✓ ' : '') + lang.name;
      langs.appendChild(box);
    }
    card.append(top, s1, s2, langs);
    grid.appendChild(card);
    browse.observer.observe(card);
  }
  if (!shown.length) {
    const p = document.createElement('p');
    p.textContent = all.length ? 'No font matches.' : 'No fonts with letters were found on this computer.';
    grid.appendChild(p);
  }
}

// ---------- Kid Mode ----------
function renderNotes(notes, warn) {
  const ul = $('notes');
  ul.innerHTML = '';
  for (const n of notes) {
    const li = document.createElement('li');
    li.textContent = n;
    if (warn) li.className = 'warn';
    ul.appendChild(li);
  }
}

// The web engine can capture system keys (Win, Alt+Tab, Ctrl+Esc) for the
// page itself, but only while the page is in fullscreen through the
// Fullscreen API. That needs a click or key press, so it is redone on the
// next one if it was lost (a long press of Escape leaves it).
const note = msg => invoke('debug_note', { msg }).catch(() => {});
let keyLockOn = false;

async function engageKeyLock() {
  if (keyLockOn || platformNotes.keylock === false) return;
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    if (navigator.keyboard?.lock) {
      await navigator.keyboard.lock();
      keyLockOn = true;
      note('keyboard.lock on');
    } else {
      note('keyboard.lock not available');
    }
  } catch (err) {
    note(`keyboard.lock failed: ${err}`);
  }
}

function releaseKeyLock() {
  keyLockOn = false;
  navigator.keyboard?.unlock?.();
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement && kid) {
    keyLockOn = false;
    note('page left fullscreen; will relock on next key or click');
  }
});

async function startKidMode() {
  saveNow();
  document.activeElement?.blur();
  const keyLock = engageKeyLock();   // must start while the click still counts
  try {
    const report = await invoke('lock_kid', { combo: settings.combo, allowLayout: settings.allowLayout });
    setKid(true);
    renderNotes(report?.notes || [], report?.level !== 'full');
  } catch (err) {
    renderNotes([`Kid Mode could not start: ${err}`], true);
    await keyLock;
    releaseKeyLock();
  }
}

function setKid(on) {
  kid = on;
  document.body.classList.toggle('kid', on);
  document.body.classList.toggle('parent', !on);
  if (!on) {
    releaseKeyLock();
    saveNow();
  }
}

// ---------- Input ----------
function isTypable(e) {
  if ([...e.key].length !== 1) return false;
  if (e.getModifierState && e.getModifierState('AltGraph')) return true;
  return !e.ctrlKey && !e.metaKey;
}

// If the page lost its key lock (see engageKeyLock), any key or click in
// Kid Mode turns it back on.
const relockIfNeeded = () => { if (kid && !keyLockOn) engageKeyLock(); };
window.addEventListener('pointerdown', relockIfNeeded, true);

window.addEventListener('keydown', e => {
  relockIfNeeded();
  if (recording) { onRecordKey(e); return; }
  if (fontPanelOpen) {
    if (e.key === 'Escape') {
      if (browse.on) leaveBrowse();
      else closeFontPanel();
    }
    return;
  }

  if (matchesCombo(e)) {
    e.preventDefault();
    if (kid) invoke('unlock_kid');
    return;
  }

  // In parent mode, let the size slider and checkboxes use their keys.
  if (!kid && e.target instanceof HTMLInputElement) return;

  let handled = true;
  if (e.key === 'Enter') typeChar('\n');
  else if (e.key === 'Backspace') backspace();
  else if (isTypable(e)) typeChar(e.key);
  else handled = false;

  // Kid Mode swallows everything; parent mode only what it uses plus
  // browser shortcuts like reload, print and find.
  const browserKey = e.key === 'F5' || e.key === 'F3' || e.key === 'F7' ||
    (e.ctrlKey && /^[rpfgujs+=\-0]$/i.test(e.key));
  if (kid || handled || browserKey) e.preventDefault();
}, true);

window.addEventListener('keyup', e => { if (kid || recording) e.preventDefault(); }, true);

// Mouse: no context menu, no back/forward buttons, no zoom, no dragging.
window.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('auxclick', e => e.preventDefault());
window.addEventListener('mouseup', e => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
window.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
window.addEventListener('dragstart', e => e.preventDefault());
// Buttons never take focus, so Space/Enter always type.
document.addEventListener('mousedown', e => {
  if (e.target.closest('button')) e.preventDefault();
});

// ---------- Parent controls ----------
$('start-kid').addEventListener('click', startKidMode);
$('combo-change').addEventListener('click', startRecording);
$('recorder-cancel').addEventListener('click', stopRecording);
$('fonts-open').addEventListener('click', openFontPanel);
$('font-done').addEventListener('click', closeFontPanel);
for (const [id, key] of [['use-thick', 'useThick'], ['use-thin', 'useThin']]) {
  $(id).addEventListener('change', e => {
    settings.fonts[key] = e.target.checked;
    fontsChanged();
  });
}
$('font-add').addEventListener('click', () => $('font-file').click());
$('font-browse').addEventListener('click', enterBrowse);
$('browse-back').addEventListener('click', leaveBrowse);
$('font-search').addEventListener('input', e => {
  browse.query = e.target.value;
  renderFontGrid();
  $('font-grid').scrollTop = 0;
});
$('font-file').addEventListener('change', e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (files.length) addFontFiles(files);
});
$('font-reset').addEventListener('click', () => {
  settings.fonts = structuredClone(DEFAULT_FONTS);
  $('use-thick').checked = $('use-thin').checked = true;
  applyNormalFont();
  fontsChanged();
});

$('allow-layout').addEventListener('change', e => {
  settings.allowLayout = e.target.checked;
  scheduleSave();
});

const sizeInput = $('size');
sizeInput.addEventListener('input', () => {
  settings.size = +sizeInput.value;
  document.documentElement.style.setProperty('--size', `${settings.size}px`);
  scrollToCaret();
  scheduleSave();
});

$('new-page').addEventListener('click', () => {
  $('new-page').hidden = true;
  $('new-page-confirm').hidden = false;
});
function closeConfirm() {
  $('new-page').hidden = false;
  $('new-page-confirm').hidden = true;
}
$('new-page-yes').addEventListener('click', () => { clearPage(); closeConfirm(); });
$('new-page-no').addEventListener('click', closeConfirm);

listen('kid-unlocked', () => {
  setKid(false);
  renderNotes(platformNotes.notes || [], platformNotes.session === 'wayland');
});
listen('lock-note', ev => {
  const li = document.createElement('li');
  li.className = 'warn';
  li.textContent = ev.payload;
  $('notes').appendChild(li);
});

// ---------- Start ----------
(async function init() {
  await loadUserFonts();
  await loadState();
  platformNotes = (await invoke('platform_info').catch(() => null)) || { notes: [] };
  renderNotes(platformNotes.notes || [], platformNotes.session === 'wayland');
  document.documentElement.style.setProperty('--size', `${settings.size}px`);
  sizeInput.value = settings.size;
  $('allow-layout').checked = settings.allowLayout !== false;
  $('combo-text').textContent = comboText(settings.combo);
  applyNormalFont();
  updateFontSummaries();
  renderModeToggles();
  renderModes();
  // Draw the page once the fonts are in, so letters don't jump.
  await document.fonts.ready.catch(() => {});
  renderAll();
  await classifyFonts();
  updateFontSummaries();
  if (platformNotes.autolock) startKidMode(); // testing aid (W4K_AUTOLOCK)
})();
