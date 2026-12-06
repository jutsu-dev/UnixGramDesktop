//! The settings window: the only window that loads the bundled local page
//! and the only one allowed to call IPC commands.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use super::initial_window_size;
use crate::{config::SETTINGS_WINDOW_LABEL, discord::update_active_section_label};

/// Entry page of the bundled frontend, which renders the settings UI.
pub(crate) const SETTINGS_PAGE: &str = "index.html";

fn report_window_error(stage: &str, error: &tauri::Error) {
    let category = match error {
        tauri::Error::Runtime(_) => "runtime",
        tauri::Error::WindowLabelAlreadyExists(_) => "window label already exists",
        tauri::Error::WebviewLabelAlreadyExists(_) => "webview label already exists",
        tauri::Error::FailedToReceiveMessage => "runtime channel closed",
        tauri::Error::Io(error) => {
            eprintln!(
                "settings window {stage}: I/O kind {:?}, OS code {:?}",
                error.kind(),
                error.raw_os_error()
            );
            return;
        }
        _ => "other Tauri error",
    };
    eprintln!("settings window {stage}: {category}");
}

pub(crate) fn show_settings_window(app: &AppHandle) {
    let window = if let Some(window) = app.get_webview_window(SETTINGS_WINDOW_LABEL) {
        window
    } else {
        let (width, height) = initial_window_size(app, (1110.0, 760.0));
        match WebviewWindowBuilder::new(
            app,
            SETTINGS_WINDOW_LABEL,
            WebviewUrl::App(SETTINGS_PAGE.into()),
        )
        .title("Настройки UnixGram Desktop")
        .inner_size(width, height)
        .min_inner_size(width.min(360.0), height.min(320.0))
        .center()
        .build()
        {
            Ok(window) => window,
            Err(error) => {
                report_window_error("build failed", &error);
                return;
            }
        }
    };
    if let Err(error) = window.unminimize().and_then(|()| window.show()) {
        report_window_error("show failed", &error);
        return;
    }
    update_active_section_label(app, "Настройки");
    if let Err(error) = window.set_focus() {
        report_window_error("focus failed", &error);
    }
}
