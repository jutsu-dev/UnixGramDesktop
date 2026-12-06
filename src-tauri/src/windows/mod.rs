//! Window management: creation, sizing and visibility of account, market
//! and settings windows, and applying preferences to a window.

mod account;
mod market;
mod settings;

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::PathBuf,
};

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, RunEvent, Webview, WebviewWindow, Window,
    WindowEvent, Wry,
    plugin::{Builder, TauriPlugin},
};

pub(crate) use account::{
    create_account_window, hide_account_windows, navigate_active_account, show_active_account,
};
pub(crate) use market::{show_market_url, show_market_window};
pub(crate) use settings::{show_settings_window, show_updates_settings};

use crate::{
    accounts::{account_window_label, is_account_window, is_market_window},
    config::SETTINGS_WINDOW_LABEL,
    preferences::{ClientPreferences, load_preferences},
    state::AppState,
    webview::preferences_script,
};

#[derive(Clone, Copy, PartialEq, Deserialize, Serialize)]
struct WindowBounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

#[derive(Default)]
pub(crate) struct WindowLayouts {
    bounds: HashMap<String, WindowBounds>,
    ready: HashSet<String>,
    dirty: bool,
}

fn layout_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|directory| directory.join("window-layout.json"))
}

pub(crate) fn load_window_layouts(app: &AppHandle) {
    let bounds = layout_path(app)
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default();
    if let Ok(mut layouts) = app.state::<AppState>().window_layouts.lock() {
        layouts.bounds = bounds;
    }
}

pub(crate) fn save_window_layouts(app: &AppHandle) {
    let state = app.state::<AppState>();
    let Ok(mut layouts) = state.window_layouts.lock() else {
        return;
    };
    if !layouts.dirty {
        return;
    }
    let Some(path) = layout_path(app) else {
        return;
    };
    let Ok(json) = serde_json::to_vec_pretty(&layouts.bounds) else {
        return;
    };
    let temporary = path.with_extension("json.tmp");
    if fs::write(&temporary, json)
        .and_then(|()| fs::rename(&temporary, path))
        .is_ok()
    {
        layouts.dirty = false;
    }
}

fn placement_in_work_area(
    bounds: WindowBounds,
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    scale: f64,
) -> Option<(PhysicalPosition<i32>, PhysicalSize<u32>)> {
    if !(0.5..=8.0).contains(&bounds.scale)
        || !(0.5..=8.0).contains(&scale)
        || bounds.width == 0
        || bounds.height == 0
    {
        return None;
    }
    let area_width = f64::from(size.width);
    let area_height = f64::from(size.height);
    let width_room = area_width - 32.0 * scale;
    let height_room = area_height - 64.0 * scale;
    if width_room < 1.0 || height_room < 1.0 {
        return None;
    }
    let width = (f64::from(bounds.width) / bounds.scale * scale)
        .max((360.0 * scale).min(width_room))
        .min(width_room);
    let height = (f64::from(bounds.height) / bounds.scale * scale)
        .max((320.0 * scale).min(height_room))
        .min(height_room);
    let left = f64::from(position.x);
    let top = f64::from(position.y);
    let x = f64::from(bounds.x).clamp(left, left + (width_room - width));
    let y = f64::from(bounds.y).clamp(top, top + (height_room - height));
    Some((
        PhysicalPosition::new(x.round() as i32, y.round() as i32),
        PhysicalSize::new(width.round() as u32, height.round() as u32),
    ))
}

fn apply_saved_bounds(window: &Window, bounds: WindowBounds) {
    let center_x = f64::from(bounds.x) + f64::from(bounds.width) / 2.0;
    let center_y = f64::from(bounds.y) + f64::from(bounds.height) / 2.0;
    let monitor = window
        .monitor_from_point(center_x, center_y)
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        if let Some((position, size)) =
            placement_in_work_area(bounds, area.position, area.size, monitor.scale_factor())
        {
            let _ = window.set_position(position);
            let _ = window.set_size(size);
        }
    }
}

fn restore_window_layout(window: Window) {
    let label = window.label();
    if !(is_account_window(label) || is_market_window(label) || label == SETTINGS_WINDOW_LABEL) {
        return;
    }
    let state = window.app_handle().state::<AppState>();
    let saved = state
        .window_layouts
        .lock()
        .ok()
        .and_then(|layouts| layouts.bounds.get(label).copied());
    if let Some(bounds) = saved
        && window.is_fullscreen().ok() == Some(false)
    {
        apply_saved_bounds(&window, bounds);
    }
    if let Ok(mut layouts) = state.window_layouts.lock() {
        layouts.ready.insert(label.to_string());
    }
}

fn remember_normal_window_bounds(window: &Window) {
    if window.is_visible().ok() != Some(true)
        || window.is_minimized().ok() != Some(false)
        || window.is_maximized().ok() != Some(false)
        || window.is_fullscreen().ok() != Some(false)
    {
        return;
    }
    let (Ok(position), Ok(size), Ok(scale)) = (
        window.outer_position(),
        window.inner_size(),
        window.scale_factor(),
    ) else {
        return;
    };
    let bounds = WindowBounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        scale,
    };
    let state = window.app_handle().state::<AppState>();
    if let Ok(mut layouts) = state.window_layouts.lock()
        && layouts.ready.contains(window.label())
        && layouts.bounds.get(window.label()) != Some(&bounds)
    {
        layouts.bounds.insert(window.label().to_string(), bounds);
        layouts.dirty = true;
    }
}

pub(crate) fn layout_plugin() -> TauriPlugin<Wry> {
    Builder::<Wry, ()>::new("unixgram-window-layout")
        .on_window_ready(restore_window_layout)
        .on_event(|app, event| {
            if matches!(event, RunEvent::ExitRequested { .. }) {
                save_window_layouts(app);
            }
        })
        .build()
}

/// Shrinks the preferred logical size so the window fits the work area of the
/// monitor. `width` and `height` are physical pixels, `scale` is the DPI factor.
fn fitted_window_size(width: f64, height: f64, scale: f64, preferred: (f64, f64)) -> (f64, f64) {
    let scale = if scale.is_finite() && scale > 0.0 {
        scale
    } else {
        1.0
    };
    // Leave room for window decorations; taskbar is excluded by work_area.
    (
        preferred.0.min((width / scale - 32.0).max(1.0)),
        preferred.1.min((height / scale - 64.0).max(1.0)),
    )
}

fn initial_window_size(app: &AppHandle, preferred: (f64, f64)) -> (f64, f64) {
    app.primary_monitor()
        .ok()
        .flatten()
        .map(|monitor| {
            let area = monitor.work_area();
            fitted_window_size(
                area.size.width as f64,
                area.size.height as f64,
                monitor.scale_factor(),
                preferred,
            )
        })
        .unwrap_or((preferred.0.min(1000.0), preferred.1.min(640.0)))
}

/// Applies window-level preferences and injects the theme into the page.
pub(crate) fn apply_preferences_to_window(window: &WebviewWindow, preferences: &ClientPreferences) {
    let _ = window.set_fullscreen(preferences.fullscreen);
    let _ = window.set_always_on_top(preferences.always_on_top);
    let _ = window.set_zoom(preferences.zoom.clamp(0.8, 1.4));
    let _ = window.eval(preferences_script(preferences));
}

/// Applies preferences to every open account window.
pub(crate) fn apply_preferences(app: &AppHandle, preferences: &ClientPreferences) {
    for account in &preferences.accounts {
        if let Some(window) = app.get_webview_window(&account_window_label(account.id)) {
            apply_preferences_to_window(&window, preferences);
        }
    }
}

/// Re-applies preferences after every page load of an account window.
pub(crate) fn handle_page_load(webview: &Webview) {
    if is_account_window(webview.label()) {
        let preferences = load_preferences(webview.app_handle());
        if let Some(webview_window) = webview.app_handle().get_webview_window(webview.label()) {
            apply_preferences_to_window(&webview_window, &preferences);
        }
    }
}

/// Account windows hide to the tray instead of closing. Closing a market
/// window hides it and brings the active account back.
pub(crate) fn handle_window_event(window: &Window, event: &WindowEvent) {
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => remember_normal_window_bounds(window),
        WindowEvent::Focused(false) | WindowEvent::CloseRequested { .. } => {
            save_window_layouts(window.app_handle());
        }
        WindowEvent::Destroyed => {
            if let Ok(mut layouts) = window
                .app_handle()
                .state::<AppState>()
                .window_layouts
                .lock()
            {
                layouts.ready.remove(window.label());
            }
        }
        _ => {}
    }
    if is_account_window(window.label())
        && let WindowEvent::CloseRequested { api, .. } = event
    {
        api.prevent_close();
        let _ = window.hide();
    } else if is_market_window(window.label())
        && matches!(event, WindowEvent::CloseRequested { .. })
    {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = window.hide();
        }
        show_active_account(window.app_handle());
    }
}

#[cfg(test)]
mod layout_tests {
    use super::*;

    #[test]
    fn placement_preserves_size_on_the_same_dpi_and_fits_after_monitor_changes() {
        let bounds = WindowBounds {
            x: -1100,
            y: 120,
            width: 900,
            height: 600,
            scale: 1.5,
        };
        assert_eq!(
            placement_in_work_area(
                bounds,
                PhysicalPosition::new(-1600, 0),
                PhysicalSize::new(1600, 900),
                1.5,
            ),
            Some((
                PhysicalPosition::new(-1100, 120),
                PhysicalSize::new(900, 600)
            ))
        );
        assert_eq!(
            placement_in_work_area(
                bounds,
                PhysicalPosition::new(0, 0),
                PhysicalSize::new(800, 480),
                1.0,
            ),
            Some((PhysicalPosition::new(0, 16), PhysicalSize::new(600, 400)))
        );
    }
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
