//! The IPC surface. Commands stay thin and delegate to the feature modules.
//!
//! Every command here is also declared in build.rs and granted in
//! capabilities/settings.json, so only the local settings window may call it.

use std::sync::atomic::Ordering;

use serde::Deserialize;
use tauri::{AppHandle, Manager, State};

use crate::{
    accounts,
    config::{CREATOR_PROFILE_URL, DASHBOARD_URL, MESSAGES_URL},
    discord::update_discord_presence,
    navigation::validate_unixgram_url,
    preferences::{
        ClientPreferences, load_preferences, load_preferences_for_update, normalize_preferences,
        write_preferences,
    },
    shortcuts::{normalize_shortcut_overrides, sync_global_shortcuts},
    state::{AppState, SecurityStatus},
    tray::refresh_tray_from_state,
    windows::{apply_preferences, navigate_active_account, show_market_window},
};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum QuickAction {
    Feed,
    Messages,
    UnixPlace,
}

#[tauri::command]
pub(crate) fn desktop_preferences(app: AppHandle) -> Result<ClientPreferences, String> {
    load_preferences_for_update(&app)
}

#[tauri::command]
pub(crate) async fn desktop_save_preferences(
    app: AppHandle,
    preferences: ClientPreferences,
) -> Result<ClientPreferences, String> {
    let state = app.state::<AppState>();
    let _transaction = state.preferences_transaction.lock().await;
    // Account membership is changed only by the account commands, never by a stale settings form.
    let current = load_preferences_for_update(&app)?;
    let mut preferences = normalize_preferences(preferences);
    normalize_shortcut_overrides(&mut preferences.shortcut_overrides)?;
    preferences.accounts = current.accounts;
    preferences.active_account = current.active_account;
    write_preferences(&app, &preferences)?;
    apply_preferences(&app, &preferences);
    if preferences.tray_unread_badge != current.tray_unread_badge {
        refresh_tray_from_state(&app);
    }
    if preferences.global_hotkeys != current.global_hotkeys
        || preferences.shortcut_overrides != current.shortcut_overrides
    {
        sync_global_shortcuts(
            &app,
            preferences.global_hotkeys,
            &preferences.shortcut_overrides,
        );
    }
    Ok(preferences)
}

#[tauri::command]
pub(crate) async fn desktop_add_account(
    app: AppHandle,
    label: String,
) -> Result<ClientPreferences, String> {
    accounts::add_account(&app, label).await
}

#[tauri::command]
pub(crate) async fn desktop_switch_account(
    app: AppHandle,
    id: u8,
) -> Result<ClientPreferences, String> {
    accounts::switch_account(&app, id).await
}

#[tauri::command]
pub(crate) async fn desktop_remove_account(
    app: AppHandle,
    id: u8,
) -> Result<ClientPreferences, String> {
    accounts::remove_account(&app, id).await
}

#[tauri::command]
pub(crate) async fn desktop_quick_action(
    app: AppHandle,
    action: QuickAction,
) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _transaction = state.preferences_transaction.lock().await;
    match action {
        QuickAction::Feed => navigate_active_account(&app, DASHBOARD_URL),
        QuickAction::Messages => navigate_active_account(&app, MESSAGES_URL),
        QuickAction::UnixPlace => show_market_window(&app),
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn desktop_open_creator_profile(app: AppHandle) -> Result<(), String> {
    validate_unixgram_url(CREATOR_PROFILE_URL)?;
    navigate_active_account(&app, CREATOR_PROFILE_URL);
    Ok(())
}

/// Windows settings page for a media device, or `None` for an unknown device.
fn media_settings_uri(device: &str) -> Option<&'static str> {
    match device {
        "microphone" => Some("ms-settings:privacy-microphone"),
        "camera" => Some("ms-settings:privacy-webcam"),
        "sound" => Some("ms-settings:sound"),
        _ => None,
    }
}

#[tauri::command]
pub(crate) fn desktop_media_settings(device: String) -> Result<(), String> {
    let target = media_settings_uri(&device).ok_or_else(|| "неизвестное устройство".to_string())?;
    open::that_detached(target).map_err(|_| "не удалось открыть настройки Windows".to_string())
}

#[tauri::command]
pub(crate) fn desktop_security_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> SecurityStatus {
    let preferences = load_preferences(&app);
    let hotkeys = state
        .hotkeys
        .lock()
        .ok()
        .map(|status| status.clone())
        .unwrap_or_default();
    SecurityStatus::snapshot(
        preferences.accounts.len(),
        hotkeys,
        state.online.load(Ordering::Relaxed),
    )
}

#[tauri::command]
pub(crate) fn discord_presence(
    state: State<'_, AppState>,
    enabled: bool,
    section: String,
    show_section: bool,
) -> Result<String, String> {
    update_discord_presence(&state, enabled, &section, show_section)
}

#[cfg(test)]
#[path = "commands_tests.rs"]
mod tests;
