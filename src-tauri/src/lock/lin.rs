//! Linux lock: GDK seat grab of keyboard + pointer on our own window.
//! On X11 this keeps all keys (including the window manager's shortcuts) in
//! the app and confines the pointer. On Wayland, compositors mostly refuse
//! grabs on normal windows, so it is best effort there.
//!
//! The exit combination is detected by the web page (the grab delivers all
//! keys to it). The X server drops the grab if the app exits.

use crate::{Combo, LockReport};
use gtk::gdk;
use gtk::glib;
use gtk::prelude::*;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, WebviewWindow};

static ACTIVE: AtomicBool = AtomicBool::new(false);
static WARNED: AtomicBool = AtomicBool::new(false);
static FOCUS_HOOKED: AtomicBool = AtomicBool::new(false);

/// LPS_DEBUG=1: print each lock step to stderr (Linux).
fn dbg(msg: &str) {
    if std::env::var_os("LPS_DEBUG").is_some() {
        eprintln!("[lps lock] {msg}");
    }
}

/// `_allow_layout`: language switching is up to the desktop here. Switch keys
/// set up in X itself (XKB options such as grp:alt_shift_toggle) still work
/// during the grab; desktop shortcuts like GNOME's Super+Space do not.
pub fn engage(app: &AppHandle, window: &WebviewWindow, _combo: &Combo, _allow_layout: bool) -> LockReport {
    let session = crate::lock::session_kind();
    let notes = crate::lock::platform_notes(&session);
    ACTIVE.store(true, Ordering::SeqCst);
    WARNED.store(false, Ordering::SeqCst);

    let window = window.clone();
    let app2 = app.clone();
    dbg(&format!("engage: session={session}"));
    let wayland = session == "wayland";
    let _ = app.run_on_main_thread(move || {
        grab(&app2, &window, wayland);
        if wayland {
            // On Wayland, don't fight the compositor every second: grab once,
            // and again only when the window gets focus back.
            if !FOCUS_HOOKED.swap(true, Ordering::SeqCst) {
                if let Ok(gtk_win) = window.gtk_window() {
                    let app3 = app2.clone();
                    let window3 = window.clone();
                    gtk_win.connect_focus_in_event(move |_, _| {
                        if ACTIVE.load(Ordering::SeqCst) {
                            dbg("focus back");
                            grab(&app3, &window3, true);
                        }
                        glib::Propagation::Proceed
                    });
                }
            }
            return;
        }
        // X11: re-grab every second: grabs are lost when the window is
        // unmapped or another client grabs briefly.
        let app3 = app2.clone();
        glib::timeout_add_local(Duration::from_millis(1000), move || {
            if !ACTIVE.load(Ordering::SeqCst) {
                return glib::ControlFlow::Break;
            }
            grab(&app3, &window, false);
            glib::ControlFlow::Continue
        });
    });

    LockReport {
        level: if session == "x11" { "full" } else { "partial" },
        notes,
    }
}

fn grab(app: &AppHandle, window: &WebviewWindow, wayland: bool) {
    if !ACTIVE.load(Ordering::SeqCst) {
        return;
    }
    let Ok(gtk_win) = window.gtk_window() else { return };
    if !crate::skipped("keepabove") {
        dbg("set_keep_above");
        gtk_win.set_keep_above(true);
    }
    if !wayland && !crate::skipped("present") {
        dbg("present");
        gtk_win.present();
    }
    if crate::skipped("grab") {
        return;
    }
    let Some(gdk_win) = gtk_win.window() else { return };
    let Some(seat) = gdk_win.display().default_seat() else { return };
    // On Wayland a toplevel can't hold the pointer anyway; ask only for the
    // keyboard (GTK turns that into a "shortcuts inhibit" request).
    let caps = if wayland { gdk::SeatCapabilities::KEYBOARD } else { gdk::SeatCapabilities::ALL };
    dbg(&format!("seat.grab {caps:?}"));
    let status = seat.grab(&gdk_win, caps, true, None, None, None);
    dbg(&format!("seat.grab -> {status:?}"));
    if status != gdk::GrabStatus::Success && !WARNED.swap(true, Ordering::SeqCst) {
        let _ = app.emit(
            "lock-note",
            format!("The desktop refused the keyboard/mouse grab ({status:?}); some system shortcuts may still work."),
        );
    }
}

pub fn release(app: &AppHandle) {
    ACTIVE.store(false, Ordering::SeqCst);
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        use tauri::Manager;
        if let Some(window) = app2.get_webview_window("main") {
            if let Ok(gtk_win) = window.gtk_window() {
                gtk_win.set_keep_above(false);
                if let Some(gdk_win) = gtk_win.window() {
                    if let Some(seat) = gdk_win.display().default_seat() {
                        seat.ungrab();
                    }
                }
            }
        }
    });
}
