//! UnixGram Desktop: an unofficial community Windows shell around unixgram.com.
//!
//! The process opens the UnixGram site in WebView2 windows and adds a tray
//! icon, themes, several accounts, global hotkeys, Discord Rich Presence and
//! a strict navigation policy on top of it. The only local page is the
//! settings window, and it is the only window allowed to call IPC commands.
//!
//! This file only wires the modules together; behaviour lives in the modules.

mod accounts;
mod commands;
mod config;
mod connectivity;
mod discord;
mod navigation;
mod news;
mod preferences;
mod shortcuts;
mod state;
mod theme;
mod tray;
mod updater;
mod webview;
mod windows;

use std::ffi::OsStr;

use tauri::{Manager, RunEvent};
use tauri_plugin_dialog::DialogExt;

fn opens_settings(args: impl IntoIterator<Item = impl AsRef<OsStr>>) -> bool {
    let mut args = args.into_iter().skip(1);
    args.next()
        .is_some_and(|argument| argument.as_ref() == OsStr::new("--settings"))
        && args.next().is_none()
}

fn queue_startup_window(app: &tauri::AppHandle, settings: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if settings {
            windows::show_settings_window(&app);
        } else {
            windows::show_active_account(&app);
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let open_settings = opens_settings(std::env::args_os());
    tauri::Builder::default()
        .manage(state::AppState::default())
        .manage(accounts::StartupAccountFallback::default())
        .manage(news::ProjectNews::default())
        .manage(updater::InstallGate::default())
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            queue_startup_window(app, opens_settings(args));
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(navigation::plugin())
        .plugin(windows::layout_plugin())
        .setup(move |app| {
            let app = app.handle();
            windows::load_window_layouts(app);
            let preferences = preferences::load_preferences(app);
            let recovery_message = accounts::open_startup_account(app, &preferences)?;
            tray::build_tray(app)?;
            news::start_announcements_monitor(app.clone());
            windows::apply_preferences(app, &preferences);
            shortcuts::sync_global_shortcuts(
                app,
                preferences.global_hotkeys,
                &preferences.shortcut_overrides,
            );
            connectivity::start_connection_monitor(app.clone());
            discord::start_presence_loop(app.clone());
            if let Some(message) = recovery_message {
                eprintln!("{message}");
                if let Some(primary) = app
                    .get_webview_window(&accounts::account_window_label(config::PRIMARY_ACCOUNT_ID))
                {
                    app.dialog()
                        .message(message)
                        .title("Аккаунты · UnixGram Desktop")
                        .parent(&primary)
                        .show(|_| {});
                }
            }
            Ok(())
        })
        .on_page_load(|webview, _| windows::handle_page_load(webview))
        .on_window_event(windows::handle_window_event)
        // Keep this list in sync with build.rs and capabilities/settings.json.
        .invoke_handler(tauri::generate_handler![
            commands::desktop_preferences,
            commands::desktop_save_preferences,
            commands::desktop_add_account,
            commands::desktop_switch_account,
            commands::desktop_remove_account,
            commands::desktop_quick_action,
            commands::desktop_open_creator_profile,
            commands::desktop_media_settings,
            commands::desktop_security_status,
            commands::discord_presence,
            updater::desktop_check_update,
            updater::desktop_install_update,
            news::desktop_project_news,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |app, event| {
            if open_settings && matches!(event, RunEvent::Ready) {
                queue_startup_window(app, true);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::opens_settings;

    #[test]
    fn startup_accepts_only_the_literal_settings_flag() {
        assert!(opens_settings(["unixgram-desktop.exe", "--settings"]));
        assert!(!opens_settings(["unixgram-desktop.exe"]));
        assert!(!opens_settings(["--settings"]));
        assert!(!opens_settings(["unixgram-desktop.exe", "--settings=1"]));
        assert!(!opens_settings([
            "unixgram-desktop.exe",
            "https://unixgram.com/--settings",
        ]));
        assert!(!opens_settings([
            "unixgram-desktop.exe",
            "--settings",
            "https://unixgram.com",
        ]));
    }
}
