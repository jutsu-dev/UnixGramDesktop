//! Account slots: window labels, isolated WebView2 profiles and the
//! add / switch / remove operations behind the account commands.

use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU8, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use keyring::v1::Entry;
use tauri::{AppHandle, Manager, Url, WebviewWindow};

use crate::{
    config::{LOGIN_URL, MAX_ACCOUNTS, PRIMARY_ACCOUNT_ID},
    discord::update_active_section,
    preferences::{
        AccountProfile, ClientPreferences, clean_account_label, load_preferences,
        load_preferences_for_update, normalize_preferences, write_preferences,
    },
    state::AppState,
    tray::refresh_tray_from_state,
    windows::{create_account_window, hide_account_windows, show_active_account},
};

/// Credential Manager entry under which versions that shipped the native
/// client (before the modular refactor) stored a session cookie per slot.
const LEGACY_SESSION_SERVICE: &str = "com.unixgram.desktop.community";
const LEGACY_SESSION_ACCOUNT_PREFIX: &str = "unixgram-session";

#[derive(Default)]
pub(crate) struct StartupAccountFallback(AtomicU8);

impl StartupAccountFallback {
    fn select(&self, saved: u8) -> u8 {
        if saved == self.0.load(Ordering::Relaxed) {
            PRIMARY_ACCOUNT_ID
        } else {
            saved.clamp(PRIMARY_ACCOUNT_ID, MAX_ACCOUNTS)
        }
    }

    fn set_unavailable(&self, id: u8) {
        self.0.store(id, Ordering::Relaxed);
    }
}

pub(crate) fn account_window_label(id: u8) -> String {
    if id == PRIMARY_ACCOUNT_ID {
        "main".to_string()
    } else {
        format!("account-{id}")
    }
}

pub(crate) fn market_window_label(id: u8) -> String {
    if id == PRIMARY_ACCOUNT_ID {
        "unixplace".to_string()
    } else {
        format!("unixplace-{id}")
    }
}

pub(crate) fn inactive_window_labels(active: u8) -> impl Iterator<Item = String> {
    (PRIMARY_ACCOUNT_ID..=MAX_ACCOUNTS)
        .filter(move |id| *id != active)
        .flat_map(|id| [account_window_label(id), market_window_label(id)])
}

/// Account windows show unixgram.com and hide to the tray instead of closing.
pub(crate) fn is_account_window(label: &str) -> bool {
    label == "main" || label.starts_with("account-")
}

pub(crate) fn is_market_window(label: &str) -> bool {
    label.starts_with("unixplace")
}

/// Maps an account or market window label back to its account slot.
pub(crate) fn source_account_id(label: &str) -> u8 {
    label
        .strip_prefix("account-")
        .or_else(|| label.strip_prefix("unixplace-"))
        .and_then(|id| id.parse::<u8>().ok())
        .filter(|id| (1..=MAX_ACCOUNTS).contains(id))
        .unwrap_or(PRIMARY_ACCOUNT_ID)
}

pub(crate) fn active_account_id(app: &AppHandle) -> u8 {
    effective_account_id(app, load_preferences(app).active_account)
}

pub(crate) fn effective_account_id(app: &AppHandle, saved_id: u8) -> u8 {
    app.state::<StartupAccountFallback>().select(saved_id)
}

/// WebView2 data directory of a secondary account. The primary account uses
/// the default profile of the application.
pub(crate) fn account_profile_directory(app: &AppHandle, id: u8) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_| "не удалось открыть папку клиента".to_string())?;
    Ok(root.join("account-profiles").join(format!("account-{id}")))
}

pub(crate) fn reveal_account_window(window: &WebviewWindow) -> Result<(), String> {
    window
        .unminimize()
        .and_then(|()| window.show())
        .map_err(|_| "не удалось показать окно аккаунта".to_string())
}

pub(crate) fn focus_account_window(window: &WebviewWindow, id: u8) {
    let app = window.app_handle();
    hide_account_windows(app, id);
    let _ = window.set_focus();
    if let Ok(url) = window.url() {
        update_active_section(app, &url);
    }
}

fn activate_account_window(
    app: &AppHandle,
    account: &AccountProfile,
    preferences_to_save: Option<&ClientPreferences>,
) -> Result<(), String> {
    let already_open = app
        .get_webview_window(&account_window_label(account.id))
        .is_some();
    let window = create_account_window(app, account)?;
    let was_visible = window.is_visible().unwrap_or(true);
    let was_minimized = window.is_minimized().unwrap_or(false);
    let activated = reveal_account_window(&window).and_then(|()| {
        if let Some(preferences) = preferences_to_save {
            write_preferences(app, preferences)?;
        }
        Ok(())
    });
    if let Err(error) = activated {
        if !already_open {
            let _ = window.destroy();
        } else if !was_visible {
            let _ = window.hide();
        } else if was_minimized {
            let _ = window.minimize();
        }
        return Err(error);
    }
    focus_account_window(&window, account.id);
    Ok(())
}

pub(crate) fn open_startup_account(
    app: &AppHandle,
    preferences: &ClientPreferences,
) -> Result<Option<String>, String> {
    let primary = preferences
        .accounts
        .iter()
        .find(|account| account.id == PRIMARY_ACCOUNT_ID)
        .cloned()
        .unwrap_or_else(AccountProfile::primary);
    let Some(selected) = preferences.accounts.iter().find(|account| {
        account.id == preferences.active_account && account.id != PRIMARY_ACCOUNT_ID
    }) else {
        activate_account_window(app, &primary, None)?;
        return Ok(None);
    };

    let Err(error) = activate_account_window(app, selected, None) else {
        return Ok(None);
    };
    activate_account_window(app, &primary, None).map_err(|primary_error| {
        format!(
            "аккаунт {}: {error}; основной аккаунт: {primary_error}",
            selected.id
        )
    })?;
    let mut message = format!(
        "Не удалось открыть аккаунт {}. Открыт основной профиль. Причина: {error}.",
        selected.id
    );
    if let Err(save_error) = load_preferences_for_update(app).and_then(|mut stored| {
        stored.active_account = PRIMARY_ACCOUNT_ID;
        write_preferences(app, &stored)
    }) {
        app.state::<StartupAccountFallback>()
            .set_unavailable(selected.id);
        message.push_str(&format!(" Выбор не сохранён: {save_error}."));
    }
    Ok(Some(message))
}

fn available_account_id(accounts: &[AccountProfile]) -> Option<u8> {
    (1..=MAX_ACCOUNTS).find(|id| !accounts.iter().any(|account| account.id == *id))
}

struct DetachedProfile {
    original: PathBuf,
    detached: PathBuf,
}

impl DetachedProfile {
    fn restore(&self) -> Result<(), String> {
        if self.original.try_exists().unwrap_or(true)
            || fs::rename(&self.detached, &self.original).is_err()
        {
            return Err("не удалось вернуть профиль на место; его файлы сохранены".to_string());
        }
        Ok(())
    }
}

async fn detach_account_profile_directory(
    directory: PathBuf,
    id: u8,
) -> Result<Option<DetachedProfile>, String> {
    let root = directory
        .parent()
        .ok_or_else(|| "некорректная папка профиля".to_string())?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let detached = root.join(format!(".account-{id}-delete-{nonce}"));
    let mut last_error = None;
    for _ in 0..20 {
        match fs::rename(&directory, &detached) {
            Ok(()) => {
                return Ok(Some(DetachedProfile {
                    original: directory,
                    detached,
                }));
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => last_error = Some(error),
        }
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    Err(format!(
        "WebView2 ещё использует профиль; повторите удаление через несколько секунд{}",
        last_error
            .map(|error| format!(" ({})", error.kind()))
            .unwrap_or_default()
    ))
}

fn delete_detached_profile(directory: PathBuf) {
    std::thread::spawn(move || {
        for _ in 0..20 {
            if !directory.exists() || fs::remove_dir_all(&directory).is_ok() {
                return;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        eprintln!("не удалось очистить отсоединённый профиль WebView2");
    });
}

fn legacy_session_account(account_id: u8) -> String {
    format!("{LEGACY_SESSION_ACCOUNT_PREFIX}-{account_id}")
}

/// Deletes the session cookie that versions before the modular refactor kept
/// in Windows Credential Manager for this slot. Nothing writes there any more:
/// sessions live only in the WebView2 profiles. The cleanup runs whenever a
/// slot is prepared, reset or removed so an old secret never outlives it.
fn purge_legacy_keyring_session(account_id: u8) -> Result<(), String> {
    let entry = Entry::new(LEGACY_SESSION_SERVICE, &legacy_session_account(account_id))
        .map_err(|_| "Windows Credential Manager недоступен".to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::v1::Error::NoEntry) => Ok(()),
        Err(_) => Err("не удалось удалить сохранённую сессию".to_string()),
    }
}

async fn prepare_unused_account_slot(app: &AppHandle, id: u8) -> Result<(), String> {
    purge_legacy_keyring_session(id)?;
    if let Some(window) = app.get_webview_window(&account_window_label(id)) {
        let _ = window.clear_all_browsing_data();
        let _ = window.destroy();
    }
    if let Some(window) = app.get_webview_window(&market_window_label(id)) {
        let _ = window.clear_all_browsing_data();
        let _ = window.destroy();
    }
    if let Some(profile) =
        detach_account_profile_directory(account_profile_directory(app, id)?, id).await?
    {
        delete_detached_profile(profile.detached);
    }
    Ok(())
}

/// Adds an account in the first free slot and makes it the active one.
pub(crate) async fn add_account(
    app: &AppHandle,
    label: String,
) -> Result<ClientPreferences, String> {
    let state = app.state::<AppState>();
    let _transaction = state.preferences_transaction.lock().await;
    let mut preferences = load_preferences_for_update(app)?;
    if preferences.accounts.len() >= usize::from(MAX_ACCOUNTS) {
        return Err("можно подключить не больше трёх аккаунтов".to_string());
    }
    let id = available_account_id(&preferences.accounts)
        .ok_or_else(|| "нет свободного профиля".to_string())?;
    prepare_unused_account_slot(app, id).await?;
    let account = AccountProfile {
        id,
        label: clean_account_label(id, &label),
    };
    preferences.accounts.push(account.clone());
    preferences.active_account = id;
    preferences = normalize_preferences(preferences);
    activate_account_window(app, &account, Some(&preferences))?;
    app.state::<StartupAccountFallback>().set_unavailable(0);
    Ok(preferences)
}

pub(crate) async fn switch_account(app: &AppHandle, id: u8) -> Result<ClientPreferences, String> {
    let state = app.state::<AppState>();
    let _transaction = state.preferences_transaction.lock().await;
    let mut preferences = load_preferences_for_update(app)?;
    let account = preferences
        .accounts
        .iter()
        .find(|account| account.id == id)
        .cloned()
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    let changed = preferences.active_account != id;
    preferences.active_account = id;
    activate_account_window(app, &account, changed.then_some(&preferences))?;
    app.state::<StartupAccountFallback>().set_unavailable(0);
    Ok(preferences)
}

fn clear_unread_for_account(app: &AppHandle, id: u8) {
    let state = app.state::<AppState>();
    let label = account_window_label(id);
    if let Ok(mut pending) = state.pending_titles.lock() {
        pending.remove(&label);
    }
    if let Ok(mut counts) = state.unread_by_window.lock() {
        counts.remove(&label);
    }
    refresh_tray_from_state(app);
}

fn reset_primary_account(
    app: &AppHandle,
    account: &AccountProfile,
    preferences: &mut ClientPreferences,
) -> Result<(), String> {
    let window = create_account_window(app, account)?;
    let market = app.get_webview_window(&market_window_label(PRIMARY_ACCOUNT_ID));
    purge_legacy_keyring_session(PRIMARY_ACCOUNT_ID)?;
    if let Some(market) = &market {
        market
            .clear_all_browsing_data()
            .map_err(|_| "не удалось очистить сессию UnixPlace".to_string())?;
    }
    window
        .clear_all_browsing_data()
        .map_err(|_| "не удалось очистить локальную сессию основного аккаунта".to_string())?;
    if let Some(market) = market {
        let _ = market.destroy();
    }
    let _ = window.navigate(Url::parse(LOGIN_URL).expect("trusted UnixGram login URL"));
    clear_unread_for_account(app, PRIMARY_ACCOUNT_ID);
    let changed = preferences.active_account != PRIMARY_ACCOUNT_ID;
    preferences.active_account = PRIMARY_ACCOUNT_ID;
    activate_account_window(app, account, changed.then_some(&*preferences))
        .map_err(|error| format!("сессия сброшена, но {error}"))?;
    Ok(())
}

async fn close_and_detach_secondary_profile(
    app: &AppHandle,
    id: u8,
) -> Result<Option<DetachedProfile>, String> {
    let directory = account_profile_directory(app, id)?;
    for label in [market_window_label(id), account_window_label(id)] {
        if let Some(window) = app.get_webview_window(&label) {
            window
                .destroy()
                .map_err(|_| "не удалось закрыть окно удаляемого аккаунта".to_string())?;
        }
    }
    detach_account_profile_directory(directory, id).await
}

/// Removes a secondary account together with its profile. The primary account
/// cannot be removed: its session is reset and the login page is shown instead.
pub(crate) async fn remove_account(app: &AppHandle, id: u8) -> Result<ClientPreferences, String> {
    let state = app.state::<AppState>();
    let _transaction = state.preferences_transaction.lock().await;
    let mut preferences = load_preferences_for_update(app)?;
    let account = preferences
        .accounts
        .iter()
        .find(|account| account.id == id)
        .cloned()
        .ok_or_else(|| "аккаунт не найден".to_string())?;
    if id == PRIMARY_ACCOUNT_ID {
        reset_primary_account(app, &account, &mut preferences)?;
        return Ok(preferences);
    }

    let was_active = preferences.active_account == id;
    let detached = match close_and_detach_secondary_profile(app, id).await {
        Ok(detached) => detached,
        Err(error) => {
            if was_active {
                show_active_account(app);
            }
            return Err(error);
        }
    };
    preferences.accounts.retain(|account| account.id != id);
    if was_active {
        preferences.active_account = preferences
            .accounts
            .first()
            .map(|account| account.id)
            .unwrap_or(PRIMARY_ACCOUNT_ID);
    }
    let committed =
        purge_legacy_keyring_session(id).and_then(|()| write_preferences(app, &preferences));
    if let Err(error) = committed {
        if let Some(profile) = &detached
            && let Err(restore_error) = profile.restore()
        {
            return Err(format!("{error}; {restore_error}"));
        }
        if was_active {
            show_active_account(app);
        }
        return Err(error);
    }
    if let Some(profile) = detached {
        delete_detached_profile(profile.detached);
    }
    clear_unread_for_account(app, id);
    show_active_account(app);
    Ok(preferences)
}

#[cfg(test)]
#[path = "accounts_tests.rs"]
mod tests;
