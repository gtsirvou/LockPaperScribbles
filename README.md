# LockPaperScribbles

A playful writing app for small kids. A grown-up starts **Kid Mode**, and the
app takes over the screen: the kid can bash away at the keyboard and mouse and
watch their letters appear, with no way to close the app or mess up anything
else on the computer.

![Kid Mode in action: "Look Mom! I can write but can't touch the settings!" typed in plain, colorful, funky and animated letters; a typo flies away, the letters wiggle, and the eraser button clears the page](docs/demo.gif)

**[▶ Try it in your browser](https://gtsirvou.github.io/LockPaperScribbles/demo/)**: play with the
writing styles before downloading. (The browser version can't lock anything;
that needs the app.)

## What it does

- **Safe Kid Mode:** the kid can't switch apps, close the window or open
  menus. A grown-up leaves Kid Mode with **Ctrl + Shift + Alt + K** (you can
  change these keys).
- **Four writing styles**, picked with big buttons the kid can press:
  - **Normal:** plain letters
  - **Colorful:** every letter gets a bright color
  - **Funky:** every letter also gets a different font
  - **Animated:** letters pop, bounce and spin in, then wiggle and dance
- **Fun animations:** words wave like a ripple, deleted letters fly away,
  finished words hop, and sparkles burst as letters land. Grown-ups choose how
  lively it gets, and the app calms down if the computer is set to reduce
  motion.
- **Big, easy letters** in a size you choose.
- **Light and dark:** a warm light theme and a soft dark one for the evening,
  switched with the sun/moon button. Saved pictures always come out light.
- **Many alphabets:** English and other European languages, Greek, Cyrillic,
  Georgian, Armenian and more. The kid can switch keyboard language in Kid
  Mode (you can turn that off).
- **Lots of fonts:** 55 kid-friendly fonts built in. You can also add fonts
  from your computer and choose which ones the app uses.
- **Easy clearing:** an eraser button wipes the page, or press **Ctrl + A**
  then **Backspace**.
- **Saves by itself:** the page is still there next time you open the app.
- **Keep their work:** save the page as a picture with **Save now** in the
  grown-ups bar, or with **Ctrl + Shift + Alt + P** during Kid Mode (you can
  change these keys). Pictures go to your **Pictures\LockPaperScribbles**
  folder.
- **Private:** no internet, no ads, no accounts. Nothing leaves your computer.
- **Windows and Linux.** Nothing to install, and no admin rights needed.

## Run it

**Latest version: 0.2.0.** Check back for a new version! See [what's new](CHANGELOG.md).

Just want a look first? [Try the browser demo](https://gtsirvou.github.io/LockPaperScribbles/demo/).
The app also has a [website](https://gtsirvou.github.io/LockPaperScribbles/).

**Windows:** [⬇ Download LockPaperScribbles.exe](https://github.com/gtsirvou/LockPaperScribbles/releases/latest/download/LockPaperScribbles.exe)
and double-click it. If Windows says it "protected your PC", click
**More info → Run anyway** (the app isn't signed yet).

**Linux (tested on COSMIC desktop and Arch Hyprland):** [⬇ Download LockPaperScribbles-x86_64.AppImage](https://github.com/gtsirvou/LockPaperScribbles/releases/latest/download/LockPaperScribbles-x86_64.AppImage),
right-click it → **Properties → Permissions** → tick **Allow executing as
program**, then double-click it.

These links always get the newest version. Older versions and release notes
are on the [Releases page](https://github.com/gtsirvou/LockPaperScribbles/releases).

Then click **Start Kid Mode** and hand over the keyboard. To get out, press
**Ctrl + Shift + Alt + K**.

> Forgot the exit keys? On Windows, press **Ctrl + Alt + Del**, open **Task
> Manager** and end **LockPaperScribbles**. On Linux, see
> [What Kid Mode blocks](#what-kid-mode-blocks). Nothing is lost: the page saves
> as the kid types.

How the downloads are built and signed: [Code signing policy](CODE_SIGNING_POLICY.md).

## Donations

LockPaperScribbles is free, and I don't take donations for it. If it makes your kids
happy, please help other kids instead:

**[Donate to the Hemedi Open Pediatric Clinic in Tanzania](https://whydonate.com/fundraising/ygeionomiki-frontida-paidion-sto-gongo-stin-tanzania)**

Every six weeks, a Greek pediatrician and the local organization SANA examine more than
300 children in six villages in rural Tanzania. Donations pay for medicine, medical
supplies and getting seriously ill children to a hospital. The fundraiser is run by
SANA together with Wheeling2help.

The page opens in Greek. For English, click **Read more** and scroll down: the full
English text is below the Greek.

The money goes straight to the fundraiser, not to this app. Thank you! ♥

## License

LockPaperScribbles is free software under the
[GNU General Public License v3.0 or later](LICENSE). The bundled fonts keep
their own SIL Open Font License (see `src/fonts/licenses/`).

## Credits

The light and dark themes borrow colors from two lovely open color schemes,
both under the MIT License (texts in `src/licenses/`):

- **[Rosé Pine](https://rosepinetheme.com)** by mvllow and contributors: the
  light theme's page and controls (Rosé Pine Dawn) and the dark theme's letter
  colors (based on Rosé Pine Moon).
- **[Catppuccin](https://catppuccin.com)**: the dark theme's page and controls
  (Catppuccin Frappé).

---

## Technical details

Everything below is for the curious and for developers. You don't need any of
it to use the app. The full design is in [SPEC.md](SPEC.md).

### Where things are saved

The page and settings are saved in `%APPDATA%\LockPaperScribbles` (Windows) or
`~/.local/share/LockPaperScribbles` (Linux). Saved pictures of the page go to
`Pictures\LockPaperScribbles` (Linux: `~/Pictures/LockPaperScribbles`), named
with the date and time; no dialog opens, so saving works during Kid Mode. The
picture shows the letters at rest, in their colors and fonts. The Windows exe is portable and needs
WebView2, which ships with Windows 10 and 11. On Linux, use an X11/Xorg session
for the strongest lock.

### What Kid Mode blocks

- **Windows:** Win key, Alt (so no Alt+Tab, Alt+F4, Alt+Esc, Alt+Space, window
  menu or Alt+key overlays; AltGr still types letters), F10, Ctrl+Esc,
  Ctrl+Shift+Esc, the menu key, media/browser keys; the mouse can't leave the
  window and the app takes focus back if something else grabs it (Xbox Game Bar
  is closed if it opens). Ctrl+Alt+Del and Win+L can't be blocked (Windows
  reserves them): Kid Mode pauses meanwhile and carries on afterwards, and Task
  Manager may open in front of the app. The key blocking runs in a hidden
  second copy of `lockpaperscribbles.exe` (Windows doesn't pass key presses to a hook
  inside the app while the app is in front); it exits with the app, even after
  a crash.
- **Windows accessibility shortcuts:** Shift five times (Sticky Keys), holding
  Right Shift (Filter Keys) or Num Lock (Toggle Keys), and Left Alt+Left Shift
  with Num Lock (Mouse Keys) or Print Screen (High Contrast). Windows acts on
  these before any key filter, so their shortcuts are switched off during Kid
  Mode and put back afterwards. The features themselves stay as you set them.
- **Keyboard language:** with "Kid can switch language" ticked (the
  default), Alt+Shift, Win+Space and Ctrl+Shift switch to the next installed
  language in Kid Mode; untick it to keep the language fixed. On Linux only
  switch keys set up in X itself (e.g. `grp:alt_shift_toggle`) work during the
  lock; GNOME's Super+Space does not.
- **Linux (X11):** all keys and the pointer are grabbed by the app. Ctrl+Alt+F-keys
  (text consoles) still work, and are the way out on Linux if the exit keys are
  forgotten.
- **Linux (Wayland):** the app asks the desktop to pass it every key
  (Wayland's "keyboard shortcuts inhibit"); how much that blocks is up to the
  desktop, so the app shows a note. On COSMIC everything is blocked, even
  Ctrl+Alt+Del: there the exit keys are the only way out (a text console,
  Ctrl+Alt+F3, may still work). On desktops that ignore the request, desktop
  shortcuts such as Super+Tab still work; an X11 session locks more.

In Kid Mode, **Ctrl+A** highlights the page and **Backspace**/**Delete** then
clears it; any other key just removes the highlight, so mashing keys can't
wipe the page.

### Troubleshooting switches

Environment variables:

- `LPS_DEBUG=1` logs every key the lock sees to `%TEMP%\LockPaperScribbles-debug.log`
  (Windows), or prints each step of the lock, without keys, in the terminal (Linux).
- `LPS_AUTOLOCK=1` starts Kid Mode at launch.
- `LPS_SKIP=hook,enforce,keylock,fullscreen,topmost` leaves out parts of Kid
  Mode (the key-blocking helper, focus/mouse keeping, the web engine's key
  capture, fullscreen, always-on-top), to find which one causes a problem.
  On Linux the parts are `grab,keepabove,present,fullscreen,topmost`.

### Animations

Animated mode has 11 entrances (pop, bounce, spin, drop, jelly, swoop, flip,
stamp, rise, zoom, rubber band) and 7 idle motions (wobble, float, pulse,
swing, hop, shimmer, twinkle). Letters of a word share their motion and move
0.12 s apart, like a wave; only the newest ~50 animated letters keep moving.
Effects: Backspace makes the letter fly away, Space makes the finished word
hop, Enter makes the line wave, and sparkles burst where a letter lands.

The **Animations** button sets how lively it is (Calm: letters only move as
they appear; Gentle: they move for ~5 s, then rest; Lively: the newest keep
moving), which entrances, motions and effects are used, and whether to follow
the computer's reduce-motion setting (on by default: letters then only fade
in).

### Security & privacy

Kid Mode works the way a keylogger does: it sees every key pressed on the
computer, so it can block the ones that would leave the app. Here is exactly
what the app does and doesn't do.

- **No internet, ever.** The app makes no network connections: no updates
  check, no analytics, no accounts. This is enforced, not just promised: the
  page runs under a strict Content Security Policy (`src-tauri/tauri.conf.json`)
  that only allows the app's own files and its messages to its Rust side.
  Remote scripts, images, fonts and connections are refused, and so is `eval`.
- **Keys are blocked, never kept.** On Windows the key filter (a low-level
  keyboard hook) runs in a hidden second copy of `lockpaperscribbles.exe` that starts
  with Kid Mode and exits when Kid Mode ends, the app closes, or the app
  crashes. For each key it only decides "block or let through", and it switches the
  keyboard language itself; the only things it tells the app are "I'm ready"
  and "the exit keys were pressed". Letters reach the page through the normal window, like in any app.
  On Linux the app grabs the keyboard and pointer through GTK (X11) instead.
  Outside Kid Mode there is no hook and no grab.
- **The debug log is off unless you switch it on.** Started with `LPS_DEBUG=1`
  on Windows, the app writes the code of every key the lock sees to
  `%TEMP%\LockPaperScribbles-debug.log`, which reveals what was typed. Use it only for
  troubleshooting and delete the file afterwards.
- **What it stores, and where:** the page and settings in `state.json`, and
  fonts you added in `fonts/`, inside `%APPDATA%\LockPaperScribbles` (Windows) or
  `~/.local/share/LockPaperScribbles` (Linux). The built-in web engine also keeps its
  own working folder (caches; about 30 MB) in `%LOCALAPPDATA%\com.lockpaperscribbles.app`
  (Windows) or `~/.local/share/com.lockpaperscribbles.app` and
  `~/.cache/com.lockpaperscribbles.app` (Linux). Pictures you save of the page go
  to `Pictures\LockPaperScribbles`. Nothing else is written, except the
  debug log above. To remove the app, delete the exe (or AppImage) and those
  folders (keep the pictures folder if you want the pictures).
- **What it reads:** its own data folder, font files you pick, and, for
  **Add from this computer…**, font files inside the system's font folders
  (the Rust side refuses any other path). The page has only Tauri's core
  permissions: no shell, file-system, HTTP or clipboard plugins.
- **No admin rights.** Nothing is installed system-wide and no saved system
  settings are changed. While Kid Mode is on the window stays on top,
  full-screen and holds the mouse, and on Windows the accessibility shortcuts
  above are off; all of that ends with Kid Mode, even if the app crashes. (If
  you end the hidden second copy itself in Task Manager, the shortcuts come
  back the next time you sign in to Windows.)
- **Built in the open.** Release files are built by GitHub Actions from the
  public source (`.github/workflows/build.yml`), not on anyone's PC. Each
  release lists SHA-256 checksums and has a build attestation; with the GitHub
  CLI, `gh attestation verify LockPaperScribbles.exe --repo gtsirvou/LockPaperScribbles` shows
  which commit and workflow built the file.
- **Unsigned for now.** Windows SmartScreen will say "unknown publisher", and
  some antivirus tools may be wary of a keyboard hook. The plan is to get free
  signing through SignPath Foundation once the app has more users; see the
  [Code signing policy](CODE_SIGNING_POLICY.md). Build it yourself from this
  source (below) if you'd rather not trust a downloaded exe.

Found a problem? See [SECURITY.md](SECURITY.md).

### Fonts

55 fonts are bundled (all SIL Open Font License 1.1; licence texts in
`src/fonts/licenses/`), covering left-to-right alphabets: Latin (Western,
Nordic, Central European, Baltic, Turkish, Romanian, Vietnamese), Greek,
Cyrillic, Georgian, Armenian and Ethiopic. Right-to-left scripts and scripts
whose letters join or stack (Arabic, Hebrew, Indic, Thai) and Chinese/Japanese/
Korean aren't supported.

Grown-ups pick fonts in the app: the **Fonts** button sets the Normal-mode font
and which fonts Funky/Animated modes use. Each card shows boxes for the
languages the font can write, and the chips above the grid filter by language.
"Thick fonts" / "Thin fonts" tick boxes keep Funky from mixing very heavy and
very light fonts (the app sorts fonts by measuring their stroke width).
Defaults: Google Sans for Normal (it covers every language above); for Funky,
24 eye-catching fonts mixing heavy and light: Pacifico, Press Start 2P, Chewy,
Bubblegum Sans, Gochi Hand, Comic Relief, Playpen Sans, Mansalva, Bagel Fat One,
Cherry Bomb One, Knewave, Fontdiner Swanky, Chelsea Market, Annie Use Your
Telescope, Atma, Barriecito, Hachi Maru Pop, Hi Melody, Love Ya Like A Sister,
Mountains of Christmas, Righteous, Underdog, Handjet and Oi. Funky only gives a letter a font
that can draw it; letters no picked font covers use the Normal font, then
Google Sans, Noto Sans Georgian and Agbalumo. Free fonts with Georgian,
Armenian or Ethiopic letters are rare: 2–4 bundled fonts cover each.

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
which letters it has), copies it to `%APPDATA%\LockPaperScribbles\fonts` (Linux:
`~/.local/share/LockPaperScribbles/fonts`) and loads it at every start, so it keeps
working even if it's later uninstalled from the PC. Added fonts are listed
first, ticked for Funky, and get the same language boxes and Thick/Thin
sorting; **Remove** (click twice) deletes the copy. WOFF2, symbol-only fonts
and non-font files are refused with a message. A font file dropped into that
folder by hand is picked up at the next start too.

To bundle a font into the exe instead: `npm i -D @fontsource/<name>` then
`npm run fonts` (bundles every installed `@fontsource` package and regenerates
`src/fonts/fonts.js`).

### Build from source

Needs Node.js 18+, Rust (rustup) and Tauri's
[system prerequisites](https://v2.tauri.app/start/prerequisites/)
(Windows: Visual Studio C++ Build Tools; Linux: `libwebkit2gtk-4.1-dev`,
`libgtk-3-dev`, `librsvg2-dev`, `build-essential` …). This repository uses
Git's SHA-256 format, so cloning needs Git 2.42 or newer.

```sh
npm install
npm run dev            # run with hot reload
npm run build          # Windows: portable exe in src-tauri/target/release/lockpaperscribbles.exe
npm run build:linux    # Linux: AppImage in src-tauri/target/release/bundle/appimage/
```

The AppImage has to be built on Linux (Tauri can't cross-build it from Windows).
On Linux, `bash scripts/build-linux.sh` does it all: installs the system
packages (apt, dnf or pacman) and Rust if missing, builds, and copies the
AppImage to `dist/`. Its output is saved to `build-linux.log`.

**Releases:** pushing a tag like `v0.2.0` (matching the version in
`src-tauri/tauri.conf.json`) makes GitHub Actions build both files and publish
the release. Bump the version in `package.json`, `package-lock.json`,
`src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` and `src-tauri/tauri.conf.json`,
and the **Latest version** line under *Run it* above, and add a section for the
version to [CHANGELOG.md](CHANGELOG.md): it becomes "What's new" on the release
page. The app's title bar takes
its version from the build; the website's download buttons take theirs from
`tauri.conf.json` when the site is published. Every push to `main` also builds both, as downloadable workflow
artifacts kept for 7 days.

`node scripts/preview-server.mjs` serves the UI on http://localhost:5178 for quick
styling work in a normal browser (nothing gets locked there).

### Project layout

```
src/                 web UI (plain HTML/CSS/JS, no bundler)
  app.js             writing page, modes, animations, font and animation panels
  fontparse.js       reads added font files (name, letters covered)
  fonts/             bundled OFL fonts (regenerate with `npm run fonts`)
src-tauri/src/
  main.rs            commands: lock/unlock, platform info
  storage.rs         autosave and added fonts, in the profile folder
  export.rs          saves pictures of the page to Pictures/LockPaperScribbles
  sysfonts.rs        lists and reads the computer's installed fonts
  lock/win.rs        Windows keyboard hook (helper process) + mouse clip
  lock/lin.rs        Linux GDK keyboard/pointer grab
.github/workflows/
  build.yml          builds the exe and AppImage; publishes releases on v* tags
  demo.yml           publishes the website (site/) and the browser demo (src/) on GitHub Pages
  wayland-test.yml   tests the Linux lock under a Wayland desktop (run by hand)
site/                the website's landing page, with its own two fonts
docs/                README pictures (demo.gif, screenshot.png)
```
