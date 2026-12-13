# words4kids

A playful writing app for small kids. A grown-up presses **Start Kid Mode**; the app
takes over the screen, and the kid can bash the keyboard and mouse safely.
Letters can be plain, colorful, funky (random fonts) or animated: 11 ways to
appear, 7 ways to keep moving (words ripple like a wave), letters that fly away
on Backspace, words that hop on Space, lines that wave on Enter, and sparkles.
Grown-ups pick how lively it is under **Animations → Choose…**, and the app
follows the computer's "reduce motion" setting.

In Kid Mode, **Ctrl+A** highlights the page and **Backspace**/**Delete** then
clears it (other keys just remove the highlight); the eraser button in the
kid toolbar clears the page in one click.

**Exit Kid Mode:** `Ctrl + Shift + Alt + F5` (changeable in the grown-ups bar).

See [SPEC.md](SPEC.md) for the full design.

## Run it

| | |
|---|---|
| Windows | Run `words4kids.exe` (portable, nothing to install; needs WebView2, which ships with Windows 10/11). |
| Linux | `chmod +x words4kids_*.AppImage` and run it. For the strongest lock use an X11/Xorg session. |

The page and settings are saved in `%APPDATA%\words4kids` (Windows) or
`~/.local/share/words4kids` (Linux).

## What Kid Mode blocks

- **Windows:** Win key, Alt (so no Alt+Tab, Alt+F4, Alt+Esc, Alt+Space or window
  menu; AltGr still types letters), F10, Ctrl+Esc, Ctrl+Shift+Esc, the menu key,
  media/browser keys; the mouse can't leave the window
  and the app takes focus back if something else grabs it. Ctrl+Alt+Del and Win+L
  can't be blocked (Windows reserves them). The key blocking runs in a hidden
  second copy of `words4kids.exe` (Windows doesn't pass key presses to a hook
  inside the app while the app is in front); it exits with the app, even after
  a crash.
- **Keyboard language:** with "Kid can switch keyboard language" ticked (the
  default), Alt+Shift, Win+Space and Ctrl+Shift switch to the next installed
  language in Kid Mode; untick it to keep the language fixed. On Linux only
  switch keys set up in X itself (e.g. `grp:alt_shift_toggle`) work during the
  lock; GNOME's Super+Space does not.
- **Linux (X11):** all keys and the pointer are grabbed by the app. Ctrl+Alt+F-keys
  (text consoles) still work.
- **Linux (Wayland):** best effort; the app shows a warning. Start it with
  `GDK_BACKEND=x11` or use an X11 session for a stronger lock.

If the exit keys are forgotten: Ctrl+Alt+Del → Task Manager (Windows) or a text
console (Linux) and end `words4kids`. The page is saved continuously.

Troubleshooting switches (environment variables, Windows):

- `W4K_DEBUG=1` logs every key the lock sees to `%TEMP%\words4kids-debug.log`.
- `W4K_AUTOLOCK=1` starts Kid Mode at launch.
- `W4K_SKIP=hook,enforce,keylock,fullscreen,topmost` leaves out parts of Kid
  Mode (the key-blocking helper, focus/mouse keeping, the web engine's key
  capture, fullscreen, always-on-top), to find which one causes a problem.

## Security & privacy

Kid Mode works the way a keylogger does: it sees every key pressed on the
computer, so it can block the ones that would leave the app. Here is exactly
what the app does and doesn't do.

- **No internet, ever.** The app makes no network connections: no updates
  check, no analytics, no accounts. This is enforced, not just promised: the
  page runs under a strict Content Security Policy (`src-tauri/tauri.conf.json`)
  that only allows the app's own files and its messages to its Rust side.
  Remote scripts, images, fonts and connections are refused, and so is `eval`.
- **Keys are blocked, never kept.** On Windows the key filter (a low-level
  keyboard hook) runs in a hidden second copy of `words4kids.exe` that starts
  with Kid Mode and exits when Kid Mode ends, the app closes, or the app
  crashes. For each key it only decides "block or let through"; the only things
  it tells the app are "the exit keys were pressed" and "switch the keyboard
  language". Letters reach the page through the normal window, like in any app.
  On Linux the app grabs the keyboard and pointer through GTK (X11) instead.
  Outside Kid Mode there is no hook and no grab.
- **The debug log is off unless you switch it on.** Started with `W4K_DEBUG=1`,
  the app writes the code of every key the lock sees to
  `%TEMP%\words4kids-debug.log`, which reveals what was typed. Use it only for
  troubleshooting and delete the file afterwards.
- **What it stores, and where:** the page and settings in `state.json`, and
  fonts you added in `fonts/`, inside `%APPDATA%\words4kids` (Windows) or
  `~/.local/share/words4kids` (Linux). The built-in web engine also keeps its
  own working folder (caches; about 30 MB) in `%LOCALAPPDATA%\com.words4kids.app`
  (Windows) or `~/.local/share/com.words4kids.app` and
  `~/.cache/com.words4kids.app` (Linux). Nothing else is written, except the
  debug log above. To remove the app, delete the exe (or AppImage) and those
  folders.
- **What it reads:** its own data folder, font files you pick, and, for
  **Add from this computer…**, font files inside the system's font folders
  (the Rust side refuses any other path). The page has only Tauri's core
  permissions: no shell, file-system, HTTP or clipboard plugins.
- **No admin rights.** Nothing is installed system-wide and no system settings
  are changed. While Kid Mode is on the window stays on top, full-screen and
  holds the mouse; all of that ends with Kid Mode.
- **Unsigned for now.** Windows SmartScreen will say "unknown publisher", and
  some antivirus tools may be wary of a keyboard hook. Build it yourself from
  this source (below) if you'd rather not trust a downloaded exe.

Found a problem? See [SECURITY.md](SECURITY.md).

## Build from source

Needs Node.js 18+, Rust (rustup) and Tauri's
[system prerequisites](https://v2.tauri.app/start/prerequisites/)
(Windows: Visual Studio C++ Build Tools; Linux: `libwebkit2gtk-4.1-dev`,
`libgtk-3-dev`, `librsvg2-dev`, `build-essential` …).

```sh
npm install
npm run dev            # run with hot reload
npm run build          # Windows: portable exe in src-tauri/target/release/words4kids.exe
npm run build:linux    # Linux: AppImage in src-tauri/target/release/bundle/appimage/
```

The AppImage has to be built on Linux (Tauri can't cross-build it from Windows).
On Linux, `bash scripts/build-linux.sh` does it all: installs the system
packages (apt, dnf or pacman) and Rust if missing, builds, and copies the
AppImage to `dist/`. Its output is saved to `build-linux.log`.

`node scripts/preview-server.mjs` serves the UI on http://localhost:5178 for quick
styling work in a normal browser (nothing gets locked there).

## Project layout

```
src/                 web UI (plain HTML/CSS/JS, no bundler)
  fonts/             bundled OFL fonts (regenerate with `npm run fonts`)
src-tauri/src/
  main.rs            commands: lock/unlock, platform info
  storage.rs         autosave to the profile folder
  lock/win.rs        Windows keyboard hook (helper process) + mouse clip
  lock/lin.rs        Linux GDK keyboard/pointer grab
```

## Fonts

73 fonts are bundled (all SIL Open Font License 1.1; licence texts in
`src/fonts/licenses/`), covering left-to-right alphabets: Latin (Western,
Nordic, Central European, Baltic, Turkish, Romanian, Vietnamese), Greek,
Cyrillic, Georgian, Armenian and Ethiopic. Right-to-left scripts and scripts
whose letters join or stack (Arabic, Hebrew, Indic, Thai) and Chinese/Japanese/
Korean aren't supported.

Grown-ups pick fonts in the app: **Fonts → Choose…** sets the Normal-mode font
and which fonts Funky/Animated modes use. Each card shows boxes for the
languages the font can write, and the chips above the grid filter by language.
"Thick fonts" / "Thin fonts" tick boxes keep Funky from mixing very heavy and
very light fonts (the app sorts fonts by measuring their stroke width).
Defaults: Didact Gothic for Normal; Caveat, Chewy, Bungee, Pacifico, Press
Start 2P, Bangers, Amatic SC, Oi, Mynerve and Luckiest Guy for Funky. Funky
only gives a letter a font that can draw it; letters no picked font covers use
the Normal font, then Noto Sans (Georgian, Armenian, Ethiopic versions too).

**Adding your own fonts (no rebuild):** the font picker has two buttons.

- **Add from this computer…** lists the fonts installed on this PC (Windows:
  `%WINDIR%\Fonts` and per-user `%LOCALAPPDATA%\Microsoft\Windows\Fonts`;
  Linux: `/usr/share/fonts`, `/usr/local/share/fonts`, `~/.local/share/fonts`,
  `~/.fonts`). One card per family (the regular face), with a preview, the
  language boxes, a name search and the language filters. Icon-only fonts are
  left out. Listing is done in Rust (`src-tauri/src/sysfonts.rs`).
- **Add from a file…** takes `.ttf`, `.otf`, `.ttc` (first font) or `.woff`
  files from anywhere.

Either way the app checks the font (`src/fontparse.js` reads its name and
which letters it has), copies it to `%APPDATA%\words4kids\fonts` (Linux:
`~/.local/share/words4kids/fonts`) and loads it at every start, so it keeps
working even if it's later uninstalled from the PC. Added fonts are listed
first, ticked for Funky, and get the same language boxes and Thick/Thin
sorting; **Remove** (click twice) deletes the copy. WOFF2, symbol-only fonts
and non-font files are refused with a message. A font file dropped into that
folder by hand is picked up at the next start too.

To bundle a font into the exe instead: `npm i -D @fontsource/<name>` then
`npm run fonts` (bundles every installed `@fontsource` package and regenerates
`src/fonts/fonts.js`).
