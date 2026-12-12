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

async function previewInvoke(cmd, args) {
  switch (cmd) {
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

// All bundled OFL fonts, from src/fonts/fonts.js: [{ family, greek }].
const FONTS = window.W4K_FONTS || [];
const hasFont = family => FONTS.some(f => f.family === family);
const DEFAULT_FONTS = {
  normal: 'Didact Gothic',
  funky: ['Caveat', 'Chewy', 'Bungee', 'Pacifico', 'Press Start 2P',
          'Bangers', 'Amatic SC', 'Oi', 'Mynerve', 'Luckiest Guy'],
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

function scriptOf(ch) {
  const cp = ch.codePointAt(0);
  if (cp <= 0x024f || (cp >= 0x1e00 && cp <= 0x1eff)) return 'latin';
  if ((cp >= 0x0370 && cp <= 0x03ff) || (cp >= 0x1f00 && cp <= 0x1fff)) return 'greek';
  return 'other';
}

/** The family name of a font that can draw `ch` (not the same as `last`),
 *  or undefined to use the normal font. Saved by name, so changing the
 *  font list never scrambles saved pages. */
function pickFont(ch, last) {
  const script = scriptOf(ch);
  const ok = FONTS
    .filter(f => settings.fonts.funky.includes(f.family))
    .filter(f => script === 'latin' || (script === 'greek' && f.greek))
    .map(f => f.family);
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

function typeChar(c) {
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

function applyNormalFont() {
  document.documentElement.style.setProperty(
    '--normal-font', `"${settings.fonts.normal}", "Segoe UI", "Noto Sans", sans-serif`);
}

function fontSummaryText() {
  const funky = FONTS.filter(f => settings.fonts.funky.includes(f.family));
  const greek = funky.filter(f => f.greek).length;
  return `Normal: ${settings.fonts.normal} · Funky: ${funky.length} fonts (${greek} with Greek)`;
}

function updateFontSummaries() {
  $('fonts-summary').textContent = fontSummaryText();
  $('font-panel-summary').textContent = fontSummaryText();
}

function renderFontGrid() {
  const grid = $('font-grid');
  const greekOnly = $('font-greek-only').checked;
  grid.innerHTML = '';
  for (const f of FONTS) {
    if (greekOnly && !f.greek) continue;
    const on = settings.fonts.funky.includes(f.family);
    const card = document.createElement('div');
    card.className = 'font-card' + (on ? ' on' : '') + (settings.fonts.normal === f.family ? ' normal' : '');

    const top = document.createElement('div');
    top.className = 'top';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = on;
    cb.tabIndex = -1;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = f.family;
    const tag = document.createElement('span');
    tag.className = 'tag' + (f.greek ? ' greek' : '');
    tag.textContent = f.greek ? 'Greek ✓' : 'Latin only';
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
    top.append(cb, name, tag, spacer, normalLabel);

    const s1 = document.createElement('div');
    s1.className = 's1';
    s1.textContent = 'Aa Bb Gg 123 ?!';
    const s2 = document.createElement('div');
    s2.className = 's2';
    const latin = document.createElement('span');
    latin.textContent = 'hello kids · ';
    const greekSample = document.createElement('span');
    greekSample.textContent = 'Γειά σου αβγδ';
    if (!f.greek) greekSample.className = 'fallback';
    s2.append(latin, greekSample);
    for (const el of [s1, s2]) el.style.fontFamily = `"${f.family}", var(--normal-font)`;

    card.append(top, s1, s2);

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
}

function fontsChanged() {
  updateFontSummaries();
  renderFontGrid();
  scheduleSave();
}

function openFontPanel() {
  fontPanelOpen = true;
  $('font-panel').hidden = false;
  renderFontGrid();
  updateFontSummaries();
}
function closeFontPanel() {
  fontPanelOpen = false;
  $('font-panel').hidden = true;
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
    const report = await invoke('lock_kid', { combo: settings.combo });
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
    if (e.key === 'Escape') closeFontPanel();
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
$('font-greek-only').addEventListener('change', renderFontGrid);
$('font-reset').addEventListener('click', () => {
  settings.fonts = structuredClone(DEFAULT_FONTS);
  applyNormalFont();
  fontsChanged();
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
  await loadState();
  platformNotes = (await invoke('platform_info').catch(() => null)) || { notes: [] };
  renderNotes(platformNotes.notes || [], platformNotes.session === 'wayland');
  document.documentElement.style.setProperty('--size', `${settings.size}px`);
  sizeInput.value = settings.size;
  $('combo-text').textContent = comboText(settings.combo);
  applyNormalFont();
  updateFontSummaries();
  renderModeToggles();
  renderModes();
  // Draw the page once the fonts are in, so letters don't jump.
  await document.fonts.ready.catch(() => {});
  renderAll();
  if (platformNotes.autolock) startKidMode(); // testing aid (W4K_AUTOLOCK)
})();
