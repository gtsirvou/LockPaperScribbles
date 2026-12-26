# LockPaperScribbles — spec (v0.2)

A writing app for small kids. A parent starts **Kid Mode**, the app takes over the
screen, and the kid can mash the keyboard and mouse without reaching anything else
on the computer. Only a secret key combination gets back out.

## Platforms and stack
- Windows and Linux.
- Tauri 2: plain HTML/CSS/JS frontend (no bundler), Rust core for the lock.
- Shipped as a **portable Windows .exe** (needs WebView2, built into Windows 10/11)
  and a **Linux AppImage**.
- Data (page + settings) in the user profile: `%APPDATA%\LockPaperScribbles` on Windows,
  `~/.local/share/LockPaperScribbles` on Linux.

## Kid Mode lock
- Fullscreen, always on top, window cannot be closed.
- **Windows:** low-level keyboard hook blocks Win keys, Alt+Tab, Alt+Esc, Alt+F4,
  Alt+Space, Ctrl+Esc, Ctrl+Shift+Esc, the menu key and media/browser/launch
  keys; it runs in a helper process. The mouse is clipped to the window.
  Alt with any other key is swallowed too (AltGr still types). Accessibility
  shortcuts (5x Shift and similar) are switched off during Kid Mode, then put
  back. Ctrl+Alt+Del and Win+L can't be blocked (Windows reserves them): the
  lock pauses, starts afresh on return, and lets Task Manager come in front.
- **Linux X11:** keyboard and pointer are grabbed by the window (pointer confined).
- **Linux Wayland:** best effort (fullscreen + keep above + grab attempt);
  parent mode shows a warning that some system shortcuts can't be blocked.
- **Exit:** Ctrl+Shift+Alt+K by default (until v0.1.2 it was F5, which
  switches text consoles on Linux; saved settings with F5 switch over); parents can record another combo
  (at least two of Ctrl/Shift/Alt plus a key). No PIN, no backdoor: if the combo
  is forgotten, Ctrl+Alt+Del / a text console is the way out. If the app dies,
  the OS drops the hook and grabs automatically.
- Keyboard language: the kid may switch it (Alt+Shift, Win+Space, Ctrl+Shift)
  unless the parent unticks "Kid can switch language".

## Writing page
- Big letters on a page that wraps and scrolls; letter size set by the parent.
- Kid keys: printable characters (any OS layout, dead keys and AltGr included),
  Enter (new line), Backspace. Ctrl+A highlights the whole page; Backspace or
  Delete then clears it, any other key just removes the highlight (so mashing
  can't wipe the page). Everything else is ignored. Cursor always at end.
- Kid toolbar: the mode buttons plus an eraser button that clears the page in
  one click (the letters on screen fly away).
- Left-to-right alphabets only: Latin (incl. Nordic, Central European, Baltic,
  Turkish, Romanian, Vietnamese), Greek, Cyrillic, Georgian, Armenian, Ethiopic.
  A combining mark joins the letter before it.

## Writing modes
Chosen with big toolbar buttons (clickable in Kid Mode). A mode change applies to
letters typed from then on; each letter keeps its own style.
1. **Normal** — plain, in the parent's Normal font (default Google Sans, which
   covers every supported alphabet).
2. **Colorful** — random color from a curated bright palette.
3. **Funky** — colorful + random font from the fonts the parent picked.
4. **Animated** — funky + a random entrance (pop, bounce, spin, drop, jelly,
   swoop, flip, stamp, rise, zoom, rubber band), then an idle motion (wobble,
   float, pulse, swing, hop, shimmer, twinkle). Letters of a word share their
   motion and move one after the other (0.12 s apart), like a wave. Only the
   newest ~50 animated letters keep moving.
   Effects for animated letters: Backspace makes the letter fly away (shrink and
   spin, pop like a bubble, fall, or float up); Space makes the finished word
   hop; Enter makes the line wave; sparkles burst where a letter lands.

### Animations (parent panel)
- **How lively:** Calm (entrances only), Gentle (idle motion stops after ~5 s),
  Lively (newest letters keep moving; default).
- Tick boxes for every entrance and idle motion (at least one of each stays on),
  with live demos, and for each effect.
- **Reduce motion:** follows the computer's setting by default — then letters
  only fade in, nothing else moves, and clearing just fades. Can be unticked.

## Parent mode
- App starts here; big **Start Kid Mode** button.
- Change exit combo, letter size slider, enable/disable modes, animations
  (see above), new (clear) page.
- Font picker: 55 bundled OFL fonts; choose the Normal font and the set used by
  Funky/Animated (at least one). Each card shows a box per language group it
  supports; chips filter by language. Thick/Thin tick boxes (measured stroke
  width) limit which picked fonts Funky uses. A letter only gets a font that
  can draw it; otherwise Normal font, then Google Sans and other fallbacks.
- **Add from this computer…**: lists installed fonts (one regular face per
  family, icon fonts left out) with previews, search and language filters.
  **Add from a file…**: .ttf/.otf/.ttc/.woff from anywhere. Either way the font
  is checked, copied to the data folder's `fonts/`, loaded at every start, and
  removable (two clicks). Letters in a removed font fall back to the Normal font.
- Light and dark theme (sun/moon switch near the bottom right); saved pictures
  are always light. The version is in the title bar.
- Page and styles autosave and come back on next launch.
- **Save picture:** a PNG of the whole page (letters at rest, in their colors
  and fonts) goes to Pictures/LockPaperScribbles with the date and time in the
  name, no dialog. Parent mode: **Save now** and **Open folder**. Kid Mode:
  Ctrl+Shift+Alt+P by default, changeable; it can't be the same as the exit
  keys. A camera flash and "Picture saved!" show it worked.

## Not included
Sounds, printing, gallery of pages, PIN/grown-up check.
