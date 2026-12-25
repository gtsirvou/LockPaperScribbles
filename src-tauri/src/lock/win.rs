//! Windows lock: a low-level keyboard hook swallows the system shortcuts that
//! would leave the app, and ClipCursor keeps the mouse inside the window.
//! The hook also watches for the parent's exit combination, so it works even
//! if the web view has lost keyboard focus.
//!
//! The hook runs in a small helper process (this same exe, started with
//! `--kid-hook`): while the app's own window is in front, Windows does not
//! pass key presses to a hook inside the app's process. The helper prints
//! "unlock" when it sees the exit combination, and quits when the app closes
//! its stdin, which also happens if the app crashes. Windows removes the hook
//! when the helper exits, so the keyboard can never stay locked.

use crate::{Combo, LockReport};
use std::io::{BufRead, Write};
use std::process::{Child, Command, Stdio};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU8, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, WebviewWindow};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::System::Threading::GetCurrentThreadId;
use windows_sys::Win32::UI::Accessibility::{FILTERKEYS, HIGHCONTRASTW, MOUSEKEYS, STICKYKEYS, TOGGLEKEYS};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

// ---------- Shared ----------
static ACTIVE: AtomicBool = AtomicBool::new(false);
/// The thread to post WM_QUIT to: the hook thread in the helper, the
/// foreground-watch thread in the app.
static THREAD_ID: AtomicU32 = AtomicU32::new(0);

// ---------- App side ----------
static HWND_VAL: AtomicIsize = AtomicIsize::new(0);
static HELPER: Mutex<Option<Child>> = Mutex::new(None);
static ENFORCER: Mutex<Option<std::thread::Thread>> = Mutex::new(None);
/// What the helper was started with, to start it again after a lock screen.
static HELPER_ARGS: Mutex<Option<(AppHandle, u8, u16, bool)>> = Mutex::new(None);
static WINDOW: Mutex<Option<WebviewWindow>> = Mutex::new(None);
/// Set while Task Manager is in front and our window has stepped down from
/// always-on-top so the parent can see it.
static TOPMOST_DROPPED: AtomicBool = AtomicBool::new(false);

// ---------- Helper side ----------
static MODS: AtomicU8 = AtomicU8::new(0);
/// Whether the current Right Alt press was swallowed (so its release is too).
static RALT_SWALLOWED: AtomicBool = AtomicBool::new(false);
static COMBO: OnceLock<Option<NativeCombo>> = OnceLock::new();
/// Whether the kid may switch keyboard language (Alt+Shift, Win+Space, Ctrl+Shift).
static ALLOW_LAYOUT: AtomicBool = AtomicBool::new(false);
static SPACE_DOWN: AtomicBool = AtomicBool::new(false);

const M_CTRL: u8 = 1;
const M_SHIFT: u8 = 2;
const M_ALT: u8 = 4;
const M_WIN: u8 = 8;

#[derive(Clone, Copy)]
struct NativeCombo {
    mods: u8,
    vk: u16,
}

pub fn engage(app: &AppHandle, window: &WebviewWindow, combo: &Combo, allow_layout: bool) -> LockReport {
    let mut notes = crate::lock::platform_notes("windows");

    let mods = (if combo.ctrl { M_CTRL } else { 0 })
        | (if combo.shift { M_SHIFT } else { 0 })
        | (if combo.alt { M_ALT } else { 0 });
    let vk = code_to_vk(&combo.code).unwrap_or(0);
    if vk == 0 {
        // The web page still sees the combo while it has focus.
        notes.push(format!("Exit key {} is only seen while the app has focus.", combo.code));
    }

    let hwnd = match window.hwnd() {
        Ok(h) => h.0 as isize,
        Err(e) => {
            notes.push(format!("Could not find the window handle ({e}); mouse is not confined."));
            0
        }
    };
    HWND_VAL.store(hwnd, Ordering::SeqCst);
    *WINDOW.lock().unwrap() = Some(window.clone());

    if ACTIVE.swap(true, Ordering::SeqCst) {
        return LockReport { level: "full", notes };
    }

    let hooked = if crate::skipped("hook") {
        debug_log("hook skipped (LPS_SKIP)");
        true
    } else {
        *HELPER_ARGS.lock().unwrap() = Some((app.clone(), mods, vk, allow_layout));
        match start_helper(app, mods, vk, allow_layout) {
            Ok(()) => true,
            Err(e) => {
                debug_log(&format!("helper failed: {e}"));
                false
            }
        }
    };

    // Window/mouse enforcement runs on its own thread. It wakes at once when
    // another window comes to the front (see on_foreground), and otherwise
    // checks 4 times a second.
    let skip_enforce = crate::skipped("enforce");
    //
    // Win+L and Ctrl+Alt+Del switch to Windows' secure screen. While it is
    // up we leave everything alone (no focus fights with the lock screen).
    // The keyboard guard never sees the keys being let go over there, so it
    // would think Win or Ctrl+Alt are still held and block every key; when
    // we are back, start it afresh and give the page focus again.
    let enforcer = std::thread::spawn(move || unsafe {
        let mut away = false;
        while ACTIVE.load(Ordering::SeqCst) {
            if !on_user_desktop() {
                if !away {
                    debug_log("secure screen (locked or Ctrl+Alt+Del): pausing");
                    ClipCursor(std::ptr::null());
                }
                away = true;
            } else {
                if away {
                    away = false;
                    debug_log("back from the secure screen: restarting the keyboard guard");
                    restart_helper();
                    if let Some(w) = WINDOW.lock().unwrap().as_ref() {
                        let _ = w.set_focus();
                    }
                }
                if !skip_enforce {
                    enforce();
                }
            }
            std::thread::park_timeout(std::time::Duration::from_millis(250));
        }
        ClipCursor(std::ptr::null());
    });
    *ENFORCER.lock().unwrap() = Some(enforcer.thread().clone());
    std::thread::spawn(|| unsafe { watch_foreground() });

    if !hooked {
        notes.push("The keyboard guard could not start; system shortcuts are not blocked.".into());
        return LockReport { level: "partial", notes };
    }
    LockReport { level: "full", notes }
}

pub fn release(_app: &AppHandle) {
    if ACTIVE.swap(false, Ordering::SeqCst) {
        if let Some(child) = HELPER.lock().unwrap().take() {
            stop_helper(child);
        }
        *HELPER_ARGS.lock().unwrap() = None;
        *WINDOW.lock().unwrap() = None;
        TOPMOST_DROPPED.store(false, Ordering::SeqCst);
        let tid = THREAD_ID.swap(0, Ordering::SeqCst);
        unsafe {
            if tid != 0 {
                PostThreadMessageW(tid, WM_QUIT, 0, 0);
            }
            ClipCursor(std::ptr::null());
        }
        if let Some(t) = ENFORCER.lock().unwrap().take() {
            t.unpark();
        }
    }
}

/// Closing its stdin tells the helper to quit; make sure it does.
fn stop_helper(mut child: Child) {
    drop(child.stdin.take());
    for _ in 0..50 {
        if matches!(child.try_wait(), Ok(Some(_))) {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// Replaces the helper with a fresh one: a new hook with no memory of keys
/// that were pressed before a lock screen.
fn restart_helper() {
    let Some((app, mods, vk, allow_layout)) = HELPER_ARGS.lock().unwrap().clone() else {
        return;
    };
    if let Some(child) = HELPER.lock().unwrap().take() {
        stop_helper(child);
    }
    match start_helper(&app, mods, vk, allow_layout) {
        Ok(()) => debug_log("helper restarted"),
        Err(e) => debug_log(&format!("helper restart failed: {e}")),
    }
    // Kid Mode may have ended while we were restarting.
    if !ACTIVE.load(Ordering::SeqCst) {
        if let Some(child) = HELPER.lock().unwrap().take() {
            stop_helper(child);
        }
    }
}

/// False while Windows shows its secure screen (lock screen, Ctrl+Alt+Del,
/// UAC prompts): then the input desktop is not the normal "Default" one, or
/// we may not even open it.
unsafe fn on_user_desktop() -> bool {
    use windows_sys::Win32::System::StationsAndDesktops::{
        CloseDesktop, GetUserObjectInformationW, OpenInputDesktop, DESKTOP_READOBJECTS, UOI_NAME,
    };
    let desk = OpenInputDesktop(0, 0, DESKTOP_READOBJECTS);
    if desk.is_null() {
        return false;
    }
    let mut buf = [0u16; 64];
    let mut need = 0u32;
    let ok = GetUserObjectInformationW(desk, UOI_NAME, buf.as_mut_ptr().cast(), (buf.len() * 2) as u32, &mut need) != 0;
    CloseDesktop(desk);
    if !ok {
        return true;
    }
    let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..n]).eq_ignore_ascii_case("Default")
}

/// Whether this window is Task Manager or one of its dialogs.
unsafe fn is_task_manager(h: HWND) -> bool {
    if h.is_null() {
        return false;
    }
    class_of(h) == "TaskManagerWindow" || class_of(GetAncestor(h, GA_ROOTOWNER)) == "TaskManagerWindow"
}

/// Starts the hook helper and waits until it reports that the hook is on.
fn start_helper(app: &AppHandle, mods: u8, vk: u16, allow_layout: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut child = Command::new(exe)
        .args(["--kid-hook", &mods.to_string(), &vk.to_string(), if allow_layout { "1" } else { "0" }])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let (tx, rx) = std::sync::mpsc::channel::<bool>();
    let app = app.clone();
    std::thread::spawn(move || {
        let mut tx = Some(tx);
        for line in std::io::BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            match line.trim() {
                "ready" => {
                    if let Some(tx) = tx.take() {
                        let _ = tx.send(true);
                    }
                }
                "unlock" => crate::unlock(&app),
                _ => {}
            }
        }
        // The helper is gone; if it never got ready, say so.
        if let Some(tx) = tx.take() {
            let _ = tx.send(false);
        }
    });
    *HELPER.lock().unwrap() = Some(child);
    match rx.recv_timeout(std::time::Duration::from_secs(5)) {
        Ok(true) => Ok(()),
        _ => Err("the keyboard helper did not start".into()),
    }
}

/// Windows calls this whenever any window comes to the front; it only wakes
/// the enforcer thread.
unsafe extern "system" fn on_foreground(
    _hook: windows_sys::Win32::UI::Accessibility::HWINEVENTHOOK,
    _event: u32,
    _hwnd: HWND,
    _object: i32,
    _child: i32,
    _thread: u32,
    _time: u32,
) {
    if let Ok(t) = ENFORCER.try_lock() {
        if let Some(t) = t.as_ref() {
            t.unpark();
        }
    }
}

unsafe fn watch_foreground() {
    use windows_sys::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent};
    THREAD_ID.store(GetCurrentThreadId(), Ordering::SeqCst);
    let hook = SetWinEventHook(
        EVENT_SYSTEM_FOREGROUND,
        EVENT_SYSTEM_FOREGROUND,
        null_mut(),
        Some(on_foreground),
        0,
        0,
        WINEVENT_OUTOFCONTEXT,
    );
    if ACTIVE.load(Ordering::SeqCst) {
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    if !hook.is_null() {
        UnhookWinEvent(hook);
    }
}

/// Set LPS_DEBUG=1 to log hook activity to %TEMP%\LockPaperScribbles-debug.log.
/// Lines go to a writer thread: the hook must never wait on file I/O, or
/// Windows skips it and the key gets through.
pub fn debug_log(msg: &str) {
    static TX: OnceLock<Option<Mutex<std::sync::mpsc::Sender<String>>>> = OnceLock::new();
    let tx = TX.get_or_init(|| {
        std::env::var_os("LPS_DEBUG")?;
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let who = if std::env::args().nth(1).as_deref() == Some("--kid-hook") { "helper" } else { "app" };
        std::thread::spawn(move || {
            let path = std::env::temp_dir().join("LockPaperScribbles-debug.log");
            for line in rx {
                // Opened per line, as the app and the helper share the file.
                if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                    let _ = writeln!(f, "[{who}] {line}");
                }
            }
        });
        Some(Mutex::new(tx))
    });
    if let Some(tx) = tx {
        if let Ok(tx) = tx.lock() {
            let _ = tx.send(msg.to_string());
        }
    }
}

/// Entry point of the helper process:
/// `lockpaperscribbles --kid-hook <mods> <vk> <allow language switch: 0|1>`.
/// Returns when the app closes our stdin.
pub fn helper_main(args: &[String]) {
    let mods: u8 = args.first().and_then(|a| a.parse().ok()).unwrap_or(0);
    let vk: u16 = args.get(1).and_then(|a| a.parse().ok()).unwrap_or(0);
    ALLOW_LAYOUT.store(args.get(2).map(String::as_str) == Some("1"), Ordering::SeqCst);
    let _ = COMBO.set((vk != 0).then_some(NativeCombo { mods, vk }));
    ACTIVE.store(true, Ordering::SeqCst);
    unsafe {
        THREAD_ID.store(GetCurrentThreadId(), Ordering::SeqCst);
        let hmod = GetModuleHandleW(std::ptr::null());
        let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), hmod, 0);
        debug_log(&format!("hook installed: {}", !hook.is_null()));
        if hook.is_null() {
            return;
        }
        let shortcuts = AccessShortcuts::turn_off();
        say("ready");

        // Quit when the app closes our stdin (on unlock, or if it dies).
        let tid = GetCurrentThreadId();
        std::thread::spawn(move || {
            let mut sink = String::new();
            while std::io::stdin().read_line(&mut sink).map_or(false, |n| n > 0) {
                sink.clear();
            }
            PostThreadMessageW(tid, WM_QUIT, 0, 0);
        });

        // This thread does nothing but answer the hook.
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        UnhookWindowsHookEx(hook);
        shortcuts.restore();
        debug_log("hook removed");
    }
}

/// Windows' accessibility shortcuts: Shift five times (Sticky Keys), holding
/// Right Shift (Filter Keys) or Num Lock (Toggle Keys), and Left Alt+Left
/// Shift with Num Lock (Mouse Keys) or Print Screen (High Contrast). Windows
/// acts on them before any keyboard hook, so they can't be swallowed; their
/// shortcuts are switched off during Kid Mode instead. The features
/// themselves are left as they are. Nothing is written to the user's saved
/// settings, and the helper puts the shortcuts back even if the app crashes.
struct AccessShortcuts {
    sticky: STICKYKEYS,
    toggle: TOGGLEKEYS,
    filter: FILTERKEYS,
    mouse: MOUSEKEYS,
    contrast: HIGHCONTRASTW,
}

/// "Shortcut enabled": the same bit in all five settings (SKF_, TKF_, FKF_,
/// MKF_ and HCF_HOTKEYACTIVE).
const HOTKEY_ACTIVE: u32 = 0x4;
/// HCF_OPTION_NOTHEMECHANGE: don't re-apply the Windows theme.
const NO_THEME_CHANGE: u32 = 0x1000;

unsafe fn get_param<T>(action: u32, value: &mut T) {
    let size = std::mem::size_of::<T>() as u32;
    if SystemParametersInfoW(action, size, (value as *mut T).cast(), 0) == 0 {
        debug_log(&format!("reading setting {action:#x} failed"));
    }
}

unsafe fn set_param<T>(action: u32, value: &T) {
    let size = std::mem::size_of::<T>() as u32;
    if SystemParametersInfoW(action, size, (value as *const T).cast_mut().cast(), 0) == 0 {
        debug_log(&format!("changing setting {action:#x} failed"));
    }
}

impl AccessShortcuts {
    unsafe fn turn_off() -> Self {
        let mut a: AccessShortcuts = std::mem::zeroed();
        a.sticky.cbSize = std::mem::size_of::<STICKYKEYS>() as u32;
        a.toggle.cbSize = std::mem::size_of::<TOGGLEKEYS>() as u32;
        a.filter.cbSize = std::mem::size_of::<FILTERKEYS>() as u32;
        a.mouse.cbSize = std::mem::size_of::<MOUSEKEYS>() as u32;
        a.contrast.cbSize = std::mem::size_of::<HIGHCONTRASTW>() as u32;
        get_param(SPI_GETSTICKYKEYS, &mut a.sticky);
        get_param(SPI_GETTOGGLEKEYS, &mut a.toggle);
        get_param(SPI_GETFILTERKEYS, &mut a.filter);
        get_param(SPI_GETMOUSEKEYS, &mut a.mouse);
        get_param(SPI_GETHIGHCONTRAST, &mut a.contrast);
        a.apply(!HOTKEY_ACTIVE);
        debug_log("accessibility shortcuts off");
        a
    }

    unsafe fn restore(&self) {
        self.apply(!0);
    }

    /// Sets all five, keeping only the flags in `mask`. A shortcut that was
    /// already off is not touched.
    unsafe fn apply(&self, mask: u32) {
        if self.sticky.dwFlags & HOTKEY_ACTIVE != 0 {
            set_param(SPI_SETSTICKYKEYS, &STICKYKEYS { dwFlags: self.sticky.dwFlags & mask, ..self.sticky });
        }
        if self.toggle.dwFlags & HOTKEY_ACTIVE != 0 {
            set_param(SPI_SETTOGGLEKEYS, &TOGGLEKEYS { dwFlags: self.toggle.dwFlags & mask, ..self.toggle });
        }
        if self.filter.dwFlags & HOTKEY_ACTIVE != 0 {
            set_param(SPI_SETFILTERKEYS, &FILTERKEYS { dwFlags: self.filter.dwFlags & mask, ..self.filter });
        }
        if self.mouse.dwFlags & HOTKEY_ACTIVE != 0 {
            set_param(SPI_SETMOUSEKEYS, &MOUSEKEYS { dwFlags: self.mouse.dwFlags & mask, ..self.mouse });
        }
        if self.contrast.dwFlags & HOTKEY_ACTIVE != 0 {
            let dw_flags = (self.contrast.dwFlags & mask) | NO_THEME_CHANGE;
            set_param(SPI_SETHIGHCONTRAST, &HIGHCONTRASTW { dwFlags: dw_flags, ..self.contrast });
        }
    }
}

/// Sends a line to the app.
fn say(line: &str) {
    let mut out = std::io::stdout();
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}

unsafe fn enforce() {
    let hwnd = HWND_VAL.load(Ordering::SeqCst) as HWND;
    if hwnd.is_null() {
        return;
    }
    // Ctrl+Alt+Del then Task Manager is the parent's way out if all else
    // fails: let it come to the front, free the mouse, and step down from
    // always-on-top so it is not hidden behind our full-screen window.
    let fg = GetForegroundWindow();
    let flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
    if is_task_manager(fg) {
        ClipCursor(std::ptr::null());
        if !TOPMOST_DROPPED.swap(true, Ordering::SeqCst) {
            SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags);
            debug_log("Task Manager in front: stepping back");
        }
        return;
    }
    if TOPMOST_DROPPED.swap(false, Ordering::SeqCst) {
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags);
    }
    let mut rect: RECT = std::mem::zeroed();
    if GetWindowRect(hwnd, &mut rect) != 0 && rect.right > rect.left && rect.bottom > rect.top {
        ClipCursor(&rect);
    }
    if fg != hwnd {
        // Xbox Game Bar stays on screen after losing focus; Escape closes it.
        let exe = exe_of(fg);
        let game_bar = exe.to_ascii_lowercase().contains("gamebar");
        if game_bar {
            press_escape();
        }
        // Windows only lets the foreground thread hand over focus, so join
        // its input queue for a moment, take focus, then detach.
        use windows_sys::Win32::System::Threading::AttachThreadInput;
        let fg_tid = if fg.is_null() { 0 } else { GetWindowThreadProcessId(fg, null_mut()) };
        let me = GetCurrentThreadId();
        let attached = fg_tid != 0 && fg_tid != me && AttachThreadInput(me, fg_tid, 1) != 0;
        BringWindowToTop(hwnd);
        SetForegroundWindow(hwnd);
        if attached {
            AttachThreadInput(me, fg_tid, 0);
        }
        let front = GetForegroundWindow() == hwnd;
        let class = class_of(fg);
        // Windows never hands focus back from the Start menu or search, so
        // close them the way a person would: press Escape.
        let closed = !front && !game_bar && class == "Windows.UI.Core.CoreWindow";
        if closed {
            press_escape();
        }
        debug_log(&format!(
            "enforce: fg was {fg:?} ({class}, {exe}), ours {hwnd:?} ({}), now front={front}{}",
            class_of(hwnd),
            if closed || game_bar { ", sent Escape" } else { "" }
        ));
    }
}

/// Marks key events we send ourselves, so the hook lets them through.
const OUR_INPUT: usize = 0x5734_4B21;

unsafe fn press_escape() {
    let key = |flags: u32| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: VK_ESCAPE, wScan: 0, dwFlags: flags, time: 0, dwExtraInfo: OUR_INPUT },
        },
    };
    let inputs = [key(0), key(KEYEVENTF_KEYUP)];
    SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32);
}

unsafe fn class_of(h: HWND) -> String {
    if h.is_null() {
        return "-".into();
    }
    let mut buf = [0u16; 128];
    let n = GetClassNameW(h, buf.as_mut_ptr(), buf.len() as i32);
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// File name of the program a window belongs to.
unsafe fn exe_of(h: HWND) -> String {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    let mut pid = 0u32;
    if h.is_null() || GetWindowThreadProcessId(h, &mut pid) == 0 {
        return "-".into();
    }
    let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if process.is_null() {
        return "?".into();
    }
    let mut buf = [0u16; 512];
    let mut len = buf.len() as u32;
    let ok = QueryFullProcessImageNameW(process, 0, buf.as_mut_ptr(), &mut len) != 0;
    CloseHandle(process);
    if !ok {
        return "?".into();
    }
    let path = String::from_utf16_lossy(&buf[..len as usize]);
    path.rsplit('\\').next().unwrap_or("?").to_string()
}

fn mod_bit(vk: u16) -> u8 {
    match vk {
        VK_LCONTROL | VK_RCONTROL | VK_CONTROL => M_CTRL,
        VK_LSHIFT | VK_RSHIFT | VK_SHIFT => M_SHIFT,
        VK_LMENU | VK_RMENU | VK_MENU => M_ALT,
        VK_LWIN | VK_RWIN => M_WIN,
        _ => 0,
    }
}

unsafe extern "system" fn keyboard_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && ACTIVE.load(Ordering::Relaxed) {
        let kb = &*(lparam as *const KBDLLHOOKSTRUCT);
        let vk = kb.vkCode as u16;
        let msg = wparam as u32;
        let down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;

        // Keys we send ourselves (closing the Start menu) pass untouched.
        if kb.dwExtraInfo == OUR_INPUT {
            return CallNextHookEx(null_mut(), code, wparam, lparam);
        }

        // Track modifiers ourselves; keys we swallow never reach GetKeyState.
        let bit = mod_bit(vk);
        let tracked = MODS.load(Ordering::Relaxed);
        if bit != 0 {
            let m = if down { tracked | bit } else { tracked & !bit };
            MODS.store(m, Ordering::Relaxed);
        }
        // In case a press ever slips past us, also ask Windows: the Alt flag
        // on this event, and the live key state.
        let mods_before = tracked | live_mods(kb.flags);

        if down && bit == 0 {
            if let Some(Some(c)) = COMBO.get() {
                let held = mods_before & (M_CTRL | M_SHIFT | M_ALT);
                if vk == c.vk && held == c.mods {
                    debug_log("exit combination");
                    std::thread::spawn(|| say("unlock"));
                    return 1;
                }
            }
        }

        // Keyboard language: Alt and Win are swallowed, so Windows never sees
        // Alt+Shift or Win+Space; switch for the kid ourselves. (Ctrl+Shift
        // is simply let through, see should_block.)
        let allow_layout = ALLOW_LAYOUT.load(Ordering::Relaxed);
        if allow_layout && down {
            let ctrl = mods_before & M_CTRL != 0;
            let fresh = |b: u8| tracked & b == 0; // not an auto-repeat
            let alt_shift = !ctrl
                && ((bit == M_SHIFT && fresh(M_SHIFT) && mods_before & M_ALT != 0)
                    || (bit == M_ALT && fresh(M_ALT) && mods_before & M_SHIFT != 0));
            let win_space = vk == VK_SPACE && mods_before & M_WIN != 0 && !SPACE_DOWN.load(Ordering::Relaxed);
            if alt_shift || win_space {
                debug_log("switch keyboard language");
                std::thread::spawn(|| switch_layout());
            }
        }
        if vk == VK_SPACE {
            SPACE_DOWN.store(down, Ordering::Relaxed);
        }

        let block = match vk {
            // Left Alt: swallowed both ways. On its own it opens the window
            // menu; with other keys it makes Alt+Tab, Alt+F4, … Our own
            // modifier tracking above still sees it for the exit combo.
            VK_LMENU | VK_MENU => true,
            // Right Alt: same, except as AltGr (Ctrl held), which types
            // letters on many layouts. Release matches the press.
            VK_RMENU => {
                if down {
                    let swallow = mods_before & M_CTRL == 0;
                    RALT_SWALLOWED.store(swallow, Ordering::Relaxed);
                    swallow
                } else {
                    RALT_SWALLOWED.swap(false, Ordering::Relaxed)
                }
            }
            // Never swallow the release of Ctrl/Shift, or Windows would
            // think the key is still held down.
            // The fake Left Ctrl that AltGr sends (scan code 0x21D) must pass.
            VK_LCONTROL if kb.scanCode & 0x200 != 0 => false,
            _ => {
                let is_plain_mod = bit == M_CTRL || bit == M_SHIFT;
                // Alt+letter opens overlays of games and graphics drivers.
                // Only the press: the key may have gone down before Alt, and
                // then Windows must see it come up. Ctrl+Alt is AltGr.
                let alt_key = down && bit == 0 && mods_before & M_ALT != 0 && mods_before & M_CTRL == 0;
                alt_key || should_block(vk, mods_before, allow_layout) && (down || !is_plain_mod)
            }
        };
        debug_log(&format!(
            "vk={vk:#04x} msg={msg:#x} flags={:#x} mods={mods_before:#x} (tracked {tracked:#x}) block={block}",
            kb.flags
        ));
        if block {
            return 1;
        }
    }
    CallNextHookEx(null_mut(), code, wparam, lparam)
}

/// Modifiers Windows says are down right now, whether or not we saw them.
unsafe fn live_mods(flags: u32) -> u8 {
    let held = |vk: u16| GetAsyncKeyState(vk as i32) < 0;
    let mut m = 0;
    if flags & LLKHF_ALTDOWN != 0 {
        m |= M_ALT;
    }
    if held(VK_CONTROL) {
        m |= M_CTRL;
    }
    if held(VK_SHIFT) {
        m |= M_SHIFT;
    }
    if held(VK_LWIN) || held(VK_RWIN) {
        m |= M_WIN;
    }
    m
}

/// Moves the focused window to the next keyboard language, like Alt+Shift.
fn switch_layout() {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.is_null() {
            return;
        }
        // The web page's own window (inside the web engine) has the focus,
        // and the language belongs to its thread.
        let mut gti: GUITHREADINFO = std::mem::zeroed();
        gti.cbSize = std::mem::size_of::<GUITHREADINFO>() as u32;
        let fg_tid = GetWindowThreadProcessId(fg, null_mut());
        let target = if GetGUIThreadInfo(fg_tid, &mut gti) != 0 && !gti.hwndFocus.is_null() {
            gti.hwndFocus
        } else {
            fg
        };
        let current = GetKeyboardLayout(GetWindowThreadProcessId(target, null_mut()));
        let mut list = [null_mut(); 32];
        let n = GetKeyboardLayoutList(list.len() as i32, list.as_mut_ptr()).max(0) as usize;
        if n < 2 {
            return;
        }
        let i = list[..n].iter().position(|&h| h == current).unwrap_or(0);
        let next = list[(i + 1) % n];
        PostMessageW(target, WM_INPUTLANGCHANGEREQUEST, 0, next as LPARAM);
        debug_log(&format!("language {current:?} -> {next:?}"));
    }
}

/// Keys that would leave the app, open system UI or switch layout.
fn should_block(vk: u16, mods: u8, allow_layout: bool) -> bool {
    let ctrl = mods & M_CTRL != 0;
    let shift = mods & M_SHIFT != 0;
    let alt = mods & M_ALT != 0;
    match vk {
        // Start menu, Win+anything, the menu key.
        VK_LWIN | VK_RWIN | VK_APPS => true,
        _ if mods & M_WIN != 0 => true,
        // Alt+Tab, Alt+Esc, Alt+F4, Alt+Space, Ctrl+Esc, Ctrl+Shift+Esc.
        VK_TAB if alt => true,
        VK_ESCAPE if alt || ctrl => true,
        VK_F4 if alt => true,
        VK_SPACE if alt && !ctrl => true,
        // Layout switching with Ctrl+Shift, unless the parent allows it
        // (Alt+Shift can't happen: Alt is swallowed). With AltGr (Ctrl+Alt)
        // Shift must pass for capitals.
        VK_LSHIFT | VK_RSHIFT | VK_SHIFT if ctrl && !alt && !allow_layout => true,
        VK_LCONTROL | VK_RCONTROL | VK_CONTROL if shift && !allow_layout => true,
        // F10 opens the window menu, like Alt.
        VK_F10 => true,
        // Sleep, browser, media and app-launch keys.
        VK_SLEEP => true,
        0xA6..=0xB7 => true,
        _ => false,
    }
}

/// Maps a `KeyboardEvent.code` to a Windows virtual-key code.
fn code_to_vk(code: &str) -> Option<u16> {
    if let Some(rest) = code.strip_prefix("Key") {
        let c = rest.chars().next()?;
        if rest.len() == 1 && c.is_ascii_uppercase() {
            return Some(c as u16);
        }
    }
    if let Some(rest) = code.strip_prefix("Digit") {
        let c = rest.chars().next()?;
        if rest.len() == 1 && c.is_ascii_digit() {
            return Some(c as u16);
        }
    }
    if let Some(rest) = code.strip_prefix('F') {
        if let Ok(n) = rest.parse::<u16>() {
            if (1..=24).contains(&n) {
                return Some(VK_F1 + n - 1);
            }
        }
    }
    Some(match code {
        "Escape" => VK_ESCAPE,
        "Space" => VK_SPACE,
        "Enter" => VK_RETURN,
        "Backspace" => VK_BACK,
        "Tab" => VK_TAB,
        "Insert" => VK_INSERT,
        "Delete" => VK_DELETE,
        "Home" => VK_HOME,
        "End" => VK_END,
        "PageUp" => VK_PRIOR,
        "PageDown" => VK_NEXT,
        "ArrowUp" => VK_UP,
        "ArrowDown" => VK_DOWN,
        "ArrowLeft" => VK_LEFT,
        "ArrowRight" => VK_RIGHT,
        "Pause" => VK_PAUSE,
        "ScrollLock" => VK_SCROLL,
        _ => return None,
    })
}
