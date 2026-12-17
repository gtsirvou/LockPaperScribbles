'use strict';

/* ================================================================
   LockPaperScribbles — frontend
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
// The same page runs as the online demo (GitHub Pages) and as the local dev
// preview (scripts/preview-server.mjs on localhost).
const WEB_DEMO = !TAURI && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname);
const APP_URL = 'https://gtsirvou.github.io/LockPaperScribbles/#download';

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
    case 'export_png': {
      // Browser: hand the picture to the browser as a download.
      const name = `LockPaperScribbles ${opts.headers['x-stamp']}.png`;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([args], { type: 'image/png' }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      return name;
    }
    case 'system_fonts': {
      if (WEB_DEMO) throw new Error("the web demo can't see them. The downloaded app can.");
      const list = [];
      for (const pkg of ['caveat', 'lobster', 'pacifico', 'comfortaa']) {
        const path = `/node_modules/@fontsource/${pkg}/files/${pkg}-latin-400-normal.woff`;
        const info = await window.LPS_parseFont(await (await fetch(path)).arrayBuffer());
        list.push({ path, family: info.family, ranges: info.ranges });
      }
      return list;
    }
    case 'system_font_read': return (await fetch(args.path)).arrayBuffer();
    case 'load_state': return localStorage.getItem('lockpaperscribbles');
    case 'save_state': localStorage.setItem('lockpaperscribbles', args.data); return;
    case 'platform_info':
      return { os: 'browser', session: 'other', notes: WEB_DEMO
        ? ['Web demo: try the writing styles here. Kid Mode locks nothing in a browser; leave it with the exit keys.',
           { text: 'Get the app for the real Kid Mode (Windows and Linux, free)', href: APP_URL }]
        : ['Browser preview: Kid Mode does not lock anything here.'] };
    case 'lock_kid':
      document.documentElement.requestFullscreen?.().catch(() => {});
      return { level: 'partial', notes: [WEB_DEMO ? 'Web demo: Kid Mode locks nothing in a browser.' : 'Browser preview: Kid Mode does not lock anything here.'] };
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
// Letter colors. Each letter keeps a number (L.k), not a shade, and is
// painted with var(--c<k>), so switching the theme recolors every letter.
// The shades live in style.css; the light ones are repeated here because
// saved pictures are always drawn in the light theme.
const LIGHT_PALETTE = [
  '#e53935', '#d81b60', '#8e24aa', '#5e35b1', '#4a5cc4', '#1e88e5',
  '#00897b', '#2e7d32', '#ef6c00', '#f4511e', '#9c5b3a', '#00838f',
];
const LIGHT_PAPER = '#faf4ed';
const LIGHT_INK = '#575279';
const PALETTE = LIGHT_PALETTE.map((_, i) => `var(--c${i})`);

// All bundled OFL fonts and the language groups, from src/fonts/fonts.js:
// FONTS = [{ family, langs: [lang id], ranges: [[from, to] code points] }].
// Fonts the parent adds join this list at startup (see loadUserFonts), with
// `user: true`, `file` (its name in the fonts folder) and `face` (FontFace).
const FONTS = window.LPS_FONTS || [];
const LANGS = window.LPS_LANGS || [];
const fontByName = new Map(FONTS.map(f => [f.family, f]));
const hasFont = family => fontByName.has(family);
const fontCovers = (f, cp) => f.ranges.some(([a, b]) => cp >= a && cp <= b);
/** Language groups whose sample letters all fall in `ranges`. */
const langsFor = ranges => LANGS
  .filter(l => [...l.sample].every(ch => fontCovers({ ranges }, ch.codePointAt(0))))
  .map(l => l.id);
// After the chosen font, letters it can't draw come from these.
// Google Sans covers every language group in the picker.
const FALLBACK_FONTS = '"Google Sans", "Noto Sans Georgian", "Agbalumo", "Segoe UI", sans-serif';
const DEFAULT_FONTS = {
  normal: 'Google Sans',
  funky: ['Pacifico', 'Press Start 2P', 'Chewy', 'Bubblegum Sans', 'Gochi Hand',
          'Comic Relief', 'Playpen Sans', 'Mansalva', 'Bagel Fat One', 'Cherry Bomb One',
          'Knewave', 'Fontdiner Swanky', 'Chelsea Market', 'Annie Use Your Telescope',
          'Atma', 'Barriecito', 'Hachi Maru Pop', 'Hi Melody', 'Love Ya Like A Sister',
          'Mountains of Christmas', 'Righteous', 'Underdog', 'Handjet', 'Oi'],
  useThick: true,   // Funky may pick thick fonts
  useThin: true,    // … and thin ones
};

const MODES = ['normal', 'colorful', 'funky', 'animated'];
const MODE_NAMES = { normal: 'Normal', colorful: 'Colorful', funky: 'Funky', animated: 'Animated' };
// Animated mode. Keyframes are in style.css (enter-*, idle-*).
const ENTRANCES = ['pop', 'bounce', 'spin', 'drop', 'jelly', 'swoop', 'flip', 'stamp', 'rise', 'zoom', 'rubber'];
const IDLES = ['wobble', 'float', 'pulse', 'swing', 'hop', 'shimmer', 'twinkle'];
const ANIM_NAMES = {
  pop: 'Pop', bounce: 'Bounce', spin: 'Spin', drop: 'Drop', jelly: 'Jelly', swoop: 'Swoop',
  flip: 'Flip', stamp: 'Stamp', rise: 'Rise', zoom: 'Zoom', rubber: 'Rubber band',
  wobble: 'Wobble', float: 'Float', pulse: 'Pulse', swing: 'Swing', hop: 'Hop',
  shimmer: 'Shimmer', twinkle: 'Twinkle',
};
// Seconds for one round of each idle motion (randomly within the range).
const IDLE_SECONDS = { hop: [2.6, 4.2], shimmer: [2.4, 3.6], twinkle: [1.8, 3] };
const FX_NAMES = {
  exit: 'Letters fly away on Backspace',
  hop: 'A finished word hops (Space)',
  wave: 'The line waves (Enter)',
  sparkles: 'Sparkles when a letter lands',
};
const LEVELS = {
  calm: ['Calm', 'Letters only move as they appear.'],
  gentle: ['Gentle', 'Letters keep moving for a few seconds, then rest.'],
  lively: ['Lively', 'The newest letters keep moving.'],
};
const DEFAULT_ANIM = {
  level: 'lively',
  entrances: [...ENTRANCES],
  idles: [...IDLES],
  fx: { exit: true, hop: true, wave: true, sparkles: true },
  followOS: true,      // the computer's "reduce motion" setting wins
};
const WAVE_STEP = 0.12;      // seconds between neighbouring letters' motion
const GENTLE_SECONDS = 5;    // how long letters keep moving in Gentle

const DEFAULT_SETTINGS = {
  // Not an F-key: Ctrl+Alt+F1…F12 switches text consoles on Linux, and
  // laptops need Fn for F-keys.
  combo: { ctrl: true, shift: true, alt: true, code: 'KeyK' },
  // Saves a picture of the page, in Kid Mode too.
  saveCombo: { ctrl: true, shift: true, alt: true, code: 'KeyP' },
  size: 80,
  enabled: { normal: true, colorful: true, funky: true, animated: true },
  mode: 'normal',
  fonts: DEFAULT_FONTS,
  allowLayout: true,   // kid may switch keyboard language in Kid Mode
  theme: 'light',      // 'light' or 'dark'
  anim: DEFAULT_ANIM,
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

const mod = (a, n) => ((a % n) + n) % n;

// The computer's "reduce motion" setting (Windows: Settings → Accessibility →
// Visual effects → Animation effects; GNOME: Accessibility → Reduce Animation).
const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

/** 'reduced', 'calm', 'gentle' or 'lively'. */
function motion() {
  if (settings.anim.followOS && reduceQuery.matches) return 'reduced';
  return settings.anim.level;
}
const fxOn = name => motion() !== 'reduced' && !!settings.anim.fx[name];
/** `name` if it's still ticked, else a ticked one (for letters saved earlier). */
const allowed = (list, name) => (list.includes(name) ? name : list[0]);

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
    L.e = pick(settings.anim.entrances);
    // Letters of one word share their idle motion, so the word moves as a wave.
    if (prev && prev.m === 'animated' && prev.c !== ' ' && prev.c !== '\n' &&
        settings.anim.idles.includes(prev.i)) {
      L.i = prev.i;
      L.d = prev.d;
    } else {
      L.i = pick(settings.anim.idles);
      const [lo, hi] = IDLE_SECONDS[L.i] || [1.6, 3.2];
      L.d = +(lo + Math.random() * (hi - lo)).toFixed(2);
    }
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
  if (L.k != null) {
    el.dataset.k = L.k % PALETTE.length;
    el.style.color = PALETTE[el.dataset.k];
  }
  // A font removed from the app falls back to the normal font.
  // Letters keep their font even if it is later unticked in the picker.
  if (typeof L.f === 'string' && hasFont(L.f)) {
    el.style.fontFamily = `"${L.f}", var(--normal-font)`;
  }
  return el;
}

/** Starts a letter's entrance and/or idle motion. Returns whether it keeps
 *  moving. `idx` is its place on the page: the idle motion is timed from it,
 *  so neighbouring letters move one after the other, like a wave. */
function setAnimation(el, L, idx, { entrance, idle }) {
  const m = motion();
  const parts = [];
  if (entrance) {
    const e = m === 'reduced' ? 'fade' : allowed(settings.anim.entrances, L.e);
    parts.push(`enter-${e} ${ENTER_SECONDS}s ease-out both`);
  }
  el.classList.remove('twinkle');
  const moving = idle && (m === 'lively' || (m === 'gentle' && entrance));
  if (moving) {
    const i = allowed(settings.anim.idles, L.i);
    const d = L.d || 2.4;
    // Phase = (time - idx * WAVE_STEP) for every letter, whenever it started.
    const now = document.timeline.currentTime / 1000;
    const delay = entrance
      ? ENTER_SECONDS + mod(idx * WAVE_STEP - now - ENTER_SECONDS, d)
      : mod(idx * WAVE_STEP - now, d) - d;
    const count = m === 'gentle' ? Math.max(1, Math.round(GENTLE_SECONDS / d)) : 'infinite';
    const timing = `${d}s ease-in-out ${delay.toFixed(3)}s ${count}`;
    parts.push(`idle-${i} ${timing}`);
    if (i === 'twinkle') {
      el.classList.add('twinkle');
      el.style.setProperty('--tw', timing);
    }
  }
  el.style.animation = parts.length ? parts.join(', ') : 'none';
  return moving;
}

function stopIdle(el) {
  el.style.animation = 'none';
  el.classList.remove('twinkle');
}

function trackIdle(el) {
  idleQueue.push(el);
  while (idleQueue.length > IDLE_LIMIT) stopIdle(idleQueue.shift());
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
    if (setAnimation(el, L, els.length - 1, { entrance: true, idle: true })) trackIdle(el);
    if (fxOn('sparkles')) setTimeout(() => sparkle(el), ENTER_SECONDS * 550);
  }
  return el;
}

function renderAll() {
  page.replaceChildren(caret);
  els = [];
  idleQueue = [];
  letters.forEach(L => appendDom(L, false));
  // In Lively, the newest animated letters come back to life (no entrance).
  const animated = [];
  for (let i = letters.length - 1; motion() === 'lively' && i >= 0 && animated.length < IDLE_LIMIT; i--) {
    if (letters[i].m === 'animated' && els[i].classList.contains('ch')) animated.unshift(i);
  }
  for (const i of animated) {
    setAnimation(els[i], letters[i], i, { entrance: false, idle: true });
    idleQueue.push(els[i]);
  }
  setSelected(false);
  updateClearButton();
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
  if (c === ' ' && fxOn('hop')) celebrateWord();
  if (c === '\n' && fxOn('wave')) waveLine();
  if (letters.length === 1) updateClearButton();
  scrollToCaret();
  scheduleSave();
}

function backspace() {
  if (!letters.length) return;
  const L = letters.pop();
  const el = els.pop();
  if (L.m === 'animated' && fxOn('exit') && el.classList.contains('ch')) flyAway(el);
  const parent = el.parentNode;
  caret.remove();
  el.remove();
  if (parent && parent.classList.contains('word') && !parent.firstChild) parent.remove();
  placeCaret();
  const qi = idleQueue.indexOf(el);
  if (qi >= 0) idleQueue.splice(qi, 1);
  if (!letters.length) updateClearButton();
  scrollToCaret();
  scheduleSave();
}

function clearPage() {
  letters = [];
  renderAll();
  scheduleSave();
}

// ---------- Effects: flying letters, sparkles, hops and waves ----------
// Flying letters and sparkles are copies in the #fx layer, so the page
// itself changes at once and the caret never waits for an animation.
const fxLayer = $('fx');
const FX_MAX = 500;   // most effect pieces on screen at once

/** A copy of a letter, placed exactly over it in the effects layer. */
function fxCopy(el) {
  if (fxLayer.childElementCount >= FX_MAX) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || r.bottom < 0 || r.top > innerHeight) return null;
  const c = el.cloneNode(true);
  c.classList.remove('twinkle');
  c.style.animation = 'none';
  c.style.left = `${r.left}px`;
  c.style.top = `${r.top}px`;
  fxLayer.appendChild(c);
  return c;
}

function fxAnimate(node, frames, options) {
  const a = node.animate(frames, { fill: 'forwards', ...options });
  a.onfinish = a.oncancel = () => node.remove();
}

const EXITS = [
  // shrink and spin away
  [{ transform: 'none', opacity: 1 }, { transform: 'scale(0) rotate(-300deg)', opacity: 0 }],
  // pop like a bubble
  [{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(1.5)', opacity: .8, offset: .6 },
   { transform: 'scale(1.9)', opacity: 0 }],
  // fall off the page
  [{ transform: 'none', opacity: 1 }, { transform: 'translateY(2.5em) rotate(50deg)', opacity: 0 }],
  // float up
  [{ transform: 'none', opacity: 1 }, { transform: 'translateY(-1.4em) scale(.6)', opacity: 0 }],
];

/** Backspace: the letter's copy flies away. */
function flyAway(el) {
  const c = fxCopy(el);
  if (!c) return;
  const i = rand(EXITS.length);
  fxAnimate(c, EXITS[i], { duration: i === 1 ? 380 : 560, easing: i === 2 ? 'cubic-bezier(.5,0,1,1)' : 'ease-in' });
  if (i === 1 && fxOn('sparkles')) sparkle(el, 4);
}

/** A little burst of stars around a letter. */
function sparkle(el, count = 6) {
  if (!el.isConnected && !fxLayer.contains(el)) return;
  const r = el.getBoundingClientRect();
  if (!r.width || r.bottom < 0 || r.top > innerHeight) return;
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const size = settings.size;
  for (let k = 0; k < count && fxLayer.childElementCount < FX_MAX; k++) {
    const s = document.createElement('span');
    s.className = 'spark';
    s.style.background = PALETTE[rand(PALETTE.length)];
    s.style.left = `${cx}px`;
    s.style.top = `${cy}px`;
    fxLayer.appendChild(s);
    const angle = (k / count) * Math.PI * 2 + Math.random() * .8;
    const dist = size * (.45 + Math.random() * .4);
    const dx = Math.cos(angle) * dist, dy = Math.sin(angle) * dist;
    fxAnimate(s, [
      { transform: 'translate(-50%, -50%) scale(.4) rotate(0)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1) rotate(90deg)`, opacity: 1, offset: .6 },
      { transform: `translate(calc(-50% + ${dx * 1.2}px), calc(-50% + ${dy * 1.2}px)) scale(0) rotate(180deg)`, opacity: 0 },
    ], { duration: 650 + rand(200), easing: 'ease-out' });
  }
}

/** Space: the animated letters of the word just finished hop, one by one.
 *  Uses `translate`, which adds to the letters' own (transform) motion. */
function celebrateWord() {
  const word = [];
  for (let i = letters.length - 2; i >= 0 && letters[i].c !== ' ' && letters[i].c !== '\n'; i--) {
    if (letters[i].m === 'animated') word.unshift(els[i]);
  }
  word.forEach((el, j) => el.animate([
    { translate: '0 0' }, { translate: '0 -.35em', offset: .4 },
    { translate: '0 .04em', offset: .75 }, { translate: '0 0' },
  ], { duration: 460, delay: j * 60, easing: 'ease-out' }));
}

/** Enter: the animated letters of the line just finished do a wave. */
function waveLine() {
  const line = [];
  for (let i = letters.length - 2; i >= 0 && letters[i].c !== '\n' && line.length < 120; i--) {
    if (letters[i].m === 'animated' && els[i].classList.contains('ch')) line.unshift(els[i]);
  }
  line.forEach((el, j) => el.animate([
    { translate: '0 0', scale: '1' }, { translate: '0 -.3em', scale: '1.15', offset: .45 },
    { translate: '0 0', scale: '1' },
  ], { duration: 520, delay: j * 30, easing: 'ease-in-out' }));
}

/** Clears the page; the letters on screen fly off in all directions
 *  (or just fade, when the computer asks for less motion). */
function clearWithFx() {
  if (!letters.length) return;
  const reduced = motion() === 'reduced';
  const wrap = pageWrap.getBoundingClientRect();
  let n = 0;
  for (let i = els.length - 1; i >= 0 && n < 400; i--) {
    const el = els[i];
    if (!el.classList.contains('ch')) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom < wrap.top) break;          // above the view: no need to look further up
    if (r.top > wrap.bottom) continue;
    const c = fxCopy(el);
    if (!c) continue;
    n++;
    if (reduced) {
      fxAnimate(c, [{ opacity: 1 }, { opacity: 0 }], { duration: 300 });
      continue;
    }
    const angle = Math.random() * Math.PI * 2;
    const dist = Math.max(innerWidth, innerHeight) * (.6 + Math.random() * .4);
    fxAnimate(c, [
      { transform: 'none', opacity: 1 },
      { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist}px) rotate(${rand(1440) - 720}deg) scale(.5)`, opacity: 0 },
    ], { duration: 800 + rand(500), delay: rand(220), easing: 'cubic-bezier(.4,0,.8,.6)' });
  }
  clearPage();
}

// ---------- Ctrl+A: select the whole page ----------
let selected = false;
function setSelected(on) {
  selected = on && letters.length > 0;
  page.classList.toggle('selected', selected);
}

// ---------- Kid toolbar: clear button ----------
function updateClearButton() {
  const btn = document.querySelector('.clear-btn');
  if (btn) btn.disabled = !letters.length;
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
      // The old default (Ctrl+Shift+Alt+F5) switched consoles on Linux.
      const c = settings.combo;
      if (c.ctrl && c.shift && c.alt && c.code === 'F5') settings.combo = { ...DEFAULT_SETTINGS.combo };
      settings.saveCombo = { ...DEFAULT_SETTINGS.saveCombo, ...s.settings.saveCombo };
      const f = s.settings.fonts || {};
      settings.fonts = {
        normal: hasFont(f.normal) ? f.normal : DEFAULT_FONTS.normal,
        funky: Array.isArray(f.funky) ? f.funky.filter(hasFont) : [...DEFAULT_FONTS.funky],
        useThick: f.useThick !== false,
        useThin: f.useThin !== false,
      };
      if (!settings.fonts.funky.length) settings.fonts.funky = [...DEFAULT_FONTS.funky];
      const a = s.settings.anim || {};
      const keep = (list, all, def) => {
        const ok = Array.isArray(list) ? list.filter(x => all.includes(x)) : [];
        return ok.length ? ok : [...def];
      };
      settings.anim = {
        level: LEVELS[a.level] ? a.level : DEFAULT_ANIM.level,
        entrances: keep(a.entrances, ENTRANCES, DEFAULT_ANIM.entrances),
        idles: keep(a.idles, IDLES, DEFAULT_ANIM.idles),
        fx: { ...DEFAULT_ANIM.fx, ...a.fx },
        followOS: a.followOS !== false,
      };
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
    const funky = mode === 'funky';
    a.style.fontFamily = `"${funky ? 'Cherry Bomb One' : 'Agbalumo'}", var(--normal-font)`;
    b.style.fontFamily = `"${funky ? 'Fontdiner Swanky' : 'Mansalva'}", var(--normal-font)`;
    b.style.color = PALETTE[7];
  }
  return [a, b];
}

// Wide fonts (like Oi) would push "Aa" onto two lines: shrink the preview
// until it fits its button. Runs again once web fonts have loaded.
function fitModeButtons() {
  const range = document.createRange();
  for (const btn of document.querySelectorAll('#modes .mode-btn:not(.clear-btn)')) {
    btn.style.fontSize = '';
    const cs = getComputedStyle(btn);
    const room = btn.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    let size = parseFloat(cs.fontSize);
    range.selectNodeContents(btn);
    // Measured without the hover/active zoom, which scales everything alike.
    const wide = () => range.getBoundingClientRect().width / (btn.getBoundingClientRect().width / btn.offsetWidth || 1);
    while (wide() > room && size > 14) {
      size -= 2;
      btn.style.fontSize = size + 'px';
    }
  }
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
  const clear = document.createElement('button');
  clear.className = 'mode-btn clear-btn';
  clear.tabIndex = -1;
  clear.title = 'Clear the page';
  // An eraser.
  clear.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round">' +
    '<path d="M27 8 42 23 24 41H14L6 33Z" fill="#ffd6d6"/><path d="M17 18 32 33"/><path d="M24 41H42"/></g></svg>';
  clear.disabled = !letters.length;
  clear.addEventListener('click', clearWithFx);
  nav.appendChild(clear);
  fitModeButtons();
  document.fonts.ready.then(fitModeButtons);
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
/** The exit and save buttons show their keys; clicking one changes them. */
function showCombos() {
  $('combo-change').textContent = comboText(settings.combo);
  $('save-combo-change').textContent = comboText(settings.saveCombo);
}

function codeLabel(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  return code;
}
function comboText(c) {
  return [c.ctrl && 'Ctrl', c.shift && 'Shift', c.alt && 'Alt', c.code && codeLabel(c.code)]
    .filter(Boolean).join(' + ');
}
function matchesCombo(e, c = settings.combo) {
  return e.code === c.code && e.ctrlKey === c.ctrl && e.shiftKey === c.shift && e.altKey === c.alt;
}
const sameCombo = (a, b) => a.code === b.code && a.ctrl === b.ctrl && a.shift === b.shift && a.alt === b.alt;
const RECORDABLE = /^(Key[A-Z]|Digit\d|F([1-9]|1\d|2[0-4])|Escape|Space|Enter|Backspace|Tab|Insert|Delete|Home|End|PageUp|PageDown|Arrow(Up|Down|Left|Right)|Pause|ScrollLock)$/;
const MODIFIER_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

let recordingFor = 'combo';   // 'combo' (exit keys) or 'saveCombo'
function startRecording(which = 'combo') {
  recording = true;
  recordingFor = which;
  $('recorder-what').textContent = which === 'combo' ? 'exit keys' : 'save keys';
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
  if (mods.ctrl && mods.alt && /^F\d+$/.test(e.code)) {
    $('recorder-live').textContent = 'Ctrl + Alt + F-keys switch screens on Linux. Pick another key.';
    return;
  }
  const combo = { ...mods, code: e.code };
  const other = recordingFor === 'combo' ? settings.saveCombo : settings.combo;
  if (sameCombo(combo, other)) {
    $('recorder-live').textContent = recordingFor === 'combo'
      ? 'Those are the save keys. Pick other keys.' : 'Those are the exit keys. Pick other keys.';
    return;
  }
  settings[recordingFor] = combo;
  showCombos();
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
    // Chunky fonts with see-through patterns (the Rubik display fonts) fool
    // the stroke measure; they look thick on the page.
    const chunky = f.family.startsWith('Rubik');
    FONT_WEIGHT.set(f.family, chunky || stroke >= THICK_STROKE ? 'thick' : stroke <= THIN_STROKE ? 'thin' : 'regular');
  }
}

function applyNormalFont() {
  document.documentElement.style.setProperty(
    '--normal-font', `"${settings.fonts.normal}", ${FALLBACK_FONTS}`);
  fitModeButtons();
  document.fonts.load(`38px "${settings.fonts.normal}"`).then(fitModeButtons, () => {});
}

function fontSummaryText() {
  const picked = settings.fonts.funky.filter(hasFont);
  const used = picked.filter(weightAllowed).length;
  const left = used < picked.length ? ` (${used} in use)` : '';
  return `Normal: ${settings.fonts.normal} · Funky: ${picked.length} fonts${left}`;
}

function updateFontSummaries() {
  $('fonts-open').title = fontSummaryText();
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
// Saved as plain files in the app's data folder (%APPDATA%\LockPaperScribbles\fonts
// or ~/.local/share/LockPaperScribbles/fonts) and loaded at every start.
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
  const info = await window.LPS_parseFont(buf);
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
    face = new FontFace(`lps-preview-${browse.previews.size}`, buf);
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

// ---------- Animations panel (parent mode) ----------
let animPanelOpen = false;
let demoTimer = null;

function animSummaryText() {
  if (motion() === 'reduced') return 'Reduced (this computer asks for less motion)';
  const a = settings.anim;
  const fx = Object.keys(FX_NAMES).filter(k => a.fx[k]).length;
  return `${LEVELS[a.level][0]} · ${a.entrances.length} entrances · ${a.idles.length} motions · ${fx} effects`;
}

/** Applies a change: the page's letters pick it up at once. */
function animChanged({ rerender = false } = {}) {
  lastMotion = motion();
  document.body.classList.toggle('reduce-motion', motion() === 'reduced');
  $('anim-open').title = animSummaryText();
  if (rerender) renderAll();
  if (animPanelOpen) renderAnimPanel();
  scheduleSave();
}

function replayDemo(el, name) {
  el.style.animation = 'none';
  void el.offsetWidth; // restart the animation
  el.style.animation = `enter-${name} ${ENTER_SECONDS}s ease-out both`;
}

function animChip(name, on, kind, i) {
  const chip = document.createElement('label');
  chip.className = 'anim-chip' + (on ? ' on' : '');
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = on;
  const demo = document.createElement('span');
  demo.className = 'demo ch';
  demo.textContent = 'Aa'[i % 2];
  demo.style.color = PALETTE[(i * 5) % PALETTE.length];
  if (kind === 'entrance') {
    demo.dataset.entrance = name;
    replayDemo(demo, name);
    chip.addEventListener('mouseenter', () => replayDemo(demo, name));
  } else {
    const timing = `${(IDLE_SECONDS[name] || [2.2])[0]}s ease-in-out infinite`;
    demo.style.animation = `idle-${name} ${timing}`;
    if (name === 'twinkle') {
      demo.classList.add('twinkle');
      demo.style.setProperty('--tw', timing);
    }
  }
  chip.append(cb, demo, ANIM_NAMES[name]);
  cb.addEventListener('change', () => {
    const key = kind === 'entrance' ? 'entrances' : 'idles';
    const list = settings.anim[key];
    if (cb.checked) list.push(name);
    else if (list.length > 1) list.splice(list.indexOf(name), 1);
    else cb.checked = true; // keep at least one
    animChanged({ rerender: kind === 'idle' });
  });
  return chip;
}

function renderAnimPanel() {
  const a = settings.anim;
  $('reduce-note').hidden = !(reduceQuery.matches && a.followOS);
  $('follow-os').checked = a.followOS;
  $('anim-body').classList.toggle('idle-off', a.level === 'calm');

  const levels = $('levels');
  levels.innerHTML = '';
  for (const [id, [name, help]] of Object.entries(LEVELS)) {
    const box = document.createElement('label');
    box.className = 'level' + (a.level === id ? ' on' : '');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'level';
    radio.checked = a.level === id;
    const text = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = name;
    const span = document.createElement('span');
    span.textContent = help;
    text.append(b, span);
    box.append(radio, text);
    radio.addEventListener('change', () => {
      a.level = id;
      animChanged({ rerender: true });
    });
    levels.appendChild(box);
  }

  const ent = $('entrance-chips');
  ent.innerHTML = '';
  ENTRANCES.forEach((n, i) => ent.appendChild(animChip(n, a.entrances.includes(n), 'entrance', i)));
  const idl = $('idle-chips');
  idl.innerHTML = '';
  IDLES.forEach((n, i) => idl.appendChild(animChip(n, a.idles.includes(n), 'idle', i)));

  const fx = $('fx-list');
  fx.innerHTML = '';
  for (const [key, text] of Object.entries(FX_NAMES)) {
    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!a.fx[key];
    cb.addEventListener('change', () => {
      a.fx[key] = cb.checked;
      animChanged();
    });
    label.append(cb, text);
    fx.appendChild(label);
  }
}

function openAnimPanel() {
  animPanelOpen = true;
  $('anim-panel').hidden = false;
  renderAnimPanel();
  // The entrance demos play again every couple of seconds.
  demoTimer = setInterval(() => {
    document.querySelectorAll('#entrance-chips .demo').forEach(d => replayDemo(d, d.dataset.entrance));
  }, 2200);
}
function closeAnimPanel() {
  animPanelOpen = false;
  $('anim-panel').hidden = true;
  clearInterval(demoTimer);
}

// ---------- Kid Mode ----------
function renderNotes(notes, warn) {
  const ul = $('notes');
  ul.innerHTML = '';
  for (const n of notes) {
    const li = document.createElement('li');
    if (typeof n === 'object') {
      const a = document.createElement('a');
      a.href = n.href; a.textContent = n.text; a.target = '_blank'; a.rel = 'noopener';
      li.appendChild(a);
    } else li.textContent = n;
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

// ---------- Save a picture of the page ----------
// Draws every letter onto a canvas at its place on the page, in its own
// color and font. Places come from the layout (offsetLeft/Top), which
// ignores the letters' motion, so moving letters are drawn at rest. The
// fonts are already loaded by the page, so the canvas can use them.
const MAX_CANVAS_SIDE = 16000;
let saving = false;

function drawPage() {
  const pageEl = $('page');
  const chars = [...pageEl.querySelectorAll('.ch')];
  if (!chars.length) return null;
  {
    const size = parseFloat(getComputedStyle(pageEl).fontSize);
    const margin = Math.round(size * 0.6);
    let bottom = 0;
    // #page is position: relative, so it is every letter's offsetParent.
    const items = chars.map(el => {
      const r = { left: el.offsetLeft, top: el.offsetTop, height: el.offsetHeight };
      bottom = Math.max(bottom, r.top + r.height);
      return { el, r };
    });
    const cssW = Math.ceil(pageEl.clientWidth + 2 * margin);
    const cssH = Math.ceil(bottom + 2 * margin);
    const scale = Math.min(2, MAX_CANVAS_SIDE / cssW, MAX_CANVAS_SIDE / cssH);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(cssW * scale);
    canvas.height = Math.round(cssH * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    // Always the light theme: it prints well and needs little ink.
    ctx.fillStyle = LIGHT_PAPER;
    ctx.fillRect(0, 0, cssW, cssH);
    ctx.textBaseline = 'alphabetic';
    for (const { el, r } of items) {
      const cs = getComputedStyle(el);
      ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      ctx.fillStyle = el.dataset.k != null ? LIGHT_PALETTE[el.dataset.k] : LIGHT_INK;
      const m = ctx.measureText(el.textContent);
      // Same place as the page: the baseline sits half the leading plus the
      // font's ascent below the top of the letter's line box.
      const asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
      const y = r.top + (r.height - asc - desc) / 2 + asc;
      ctx.fillText(el.textContent, r.left + margin, y + margin);
    }
    return canvas;
  }
}

function stampNow() {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

let toastTimer = 0;
function toast(text) {
  const t = $('toast');
  t.textContent = text;
  t.hidden = false;
  t.classList.remove('show');
  void t.offsetWidth;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

async function savePicture() {
  if (saving) return;
  const canvas = drawPage();
  if (!canvas) { toast('Nothing to save yet'); return; }
  saving = true;
  try {
    const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const where = await invoke('export_png', bytes, { headers: { 'x-stamp': stampNow() } });
    const flash = $('flash');
    flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
    toast(kid ? 'Picture saved!' : `Saved: ${where}`);
  } catch (err) {
    toast(`Couldn't save the picture: ${err.message || err}`);
  } finally {
    saving = false;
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
pageWrap.addEventListener('pointerdown', () => setSelected(false));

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
  if (animPanelOpen) {
    if (e.key === 'Escape') closeAnimPanel();
    return;
  }

  if (matchesCombo(e)) {
    e.preventDefault();
    if (kid) invoke('unlock_kid');
    return;
  }
  if (matchesCombo(e, settings.saveCombo)) {
    e.preventDefault();
    if (!e.repeat) savePicture();
    return;
  }

  // In parent mode, let the size slider and checkboxes use their keys.
  if (!kid && e.target instanceof HTMLInputElement) return;

  // Ctrl+A highlights the page; Backspace or Delete then clears it. Any
  // other key just removes the highlight, so mashing can't wipe the page.
  if (e.ctrlKey && !e.altKey && e.code === 'KeyA') {
    e.preventDefault();
    setSelected(true);
    return;
  }
  if (selected && !/^(Control|Shift|Alt|AltGraph|Meta|OS|CapsLock)$/.test(e.key)) {
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault();
      clearWithFx();
      return;
    }
    setSelected(false);
  }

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
$('combo-change').addEventListener('click', () => startRecording('combo'));
$('save-combo-change').addEventListener('click', () => startRecording('saveCombo'));
$('save-now').addEventListener('click', savePicture);
$('open-pictures').addEventListener('click', () =>
  invoke('open_export_dir').catch(err => toast(`Couldn't open the folder: ${err}`)));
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

$('anim-open').addEventListener('click', openAnimPanel);
$('anim-done').addEventListener('click', closeAnimPanel);
$('anim-reset').addEventListener('click', () => {
  settings.anim = structuredClone(DEFAULT_ANIM);
  animChanged({ rerender: true });
});
$('follow-os').addEventListener('change', e => {
  settings.anim.followOS = e.target.checked;
  animChanged({ rerender: true });
});
// The computer's setting can change while the app is open. Some systems
// don't announce it, so it's also checked when the window gets focus back.
let lastMotion = null;
function checkMotion() {
  if (motion() !== lastMotion) {
    const first = lastMotion === null;
    lastMotion = motion();
    if (!first) animChanged({ rerender: true });
  }
}
reduceQuery.addEventListener('change', checkMotion);
window.addEventListener('focus', checkMotion);

// ---------- Light / dark theme ----------
function applyTheme() {
  const dark = settings.theme === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  const t = $('theme-toggle');
  t.setAttribute('aria-checked', String(dark));
  t.title = dark ? 'Dark theme. Click for light.' : 'Light theme. Click for dark.';
}
$('theme-toggle').addEventListener('click', () => {
  settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
  scheduleSave();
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
$('new-page-yes').addEventListener('click', () => { clearWithFx(); closeConfirm(); });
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
  if (settings.theme !== 'dark') settings.theme = 'light';
  applyTheme();
  platformNotes = (await invoke('platform_info').catch(() => null)) || { notes: [] };
  renderNotes(platformNotes.notes || [], platformNotes.session === 'wayland');
  document.documentElement.style.setProperty('--size', `${settings.size}px`);
  sizeInput.value = settings.size;
  $('allow-layout').checked = settings.allowLayout !== false;
  showCombos();
  if (!TAURI) $('open-pictures').hidden = true;
  applyNormalFont();
  updateFontSummaries();
  document.body.classList.toggle('reduce-motion', motion() === 'reduced');
  $('anim-open').title = animSummaryText();
  checkMotion();
  renderModeToggles();
  renderModes();
  // Draw the page once the fonts are in, so letters don't jump.
  await document.fonts.ready.catch(() => {});
  renderAll();
  await classifyFonts();
  updateFontSummaries();
  if (platformNotes.autolock) startKidMode(); // testing aid (LPS_AUTOLOCK)
})();
