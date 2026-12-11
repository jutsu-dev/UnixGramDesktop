//! The persisted client preferences: model, normalisation and atomic storage.

use std::{
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::{
    config::{MAX_ACCOUNTS, PRIMARY_ACCOUNT_ID},
    shortcuts::ShortcutOverrides,
    theme::{DEFAULT_THEME, is_known_theme},
};

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AccountProfile {
    pub(crate) id: u8,
    pub(crate) label: String,
}

impl AccountProfile {
    /// The primary account always exists and cannot be removed.
    pub(crate) fn primary() -> Self {
        Self {
            id: PRIMARY_ACCOUNT_ID,
            label: "Основной".to_string(),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ClientPreferences {
    pub(crate) theme: String,
    pub(crate) liquid_glass: bool,
    pub(crate) glass_strength: f64,
    pub(crate) glass_mode: String,
    pub(crate) reduce_transparency: bool,
    pub(crate) compact_chats: bool,
    pub(crate) large_chat_text: bool,
    pub(crate) reduce_motion: bool,
    pub(crate) smooth_scroll: bool,
    pub(crate) underline_links: bool,
    pub(crate) fullscreen: bool,
    pub(crate) always_on_top: bool,
    pub(crate) zoom: f64,
    pub(crate) discord_presence: bool,
    pub(crate) discord_show_section: bool,
    pub(crate) tray_unread_badge: bool,
    pub(crate) windows_notifications: bool,
    pub(crate) news_enabled: bool,
    pub(crate) quiet_hours_enabled: bool,
    pub(crate) quiet_hours_start: String,
    pub(crate) quiet_hours_end: String,
    pub(crate) reconnect_enabled: bool,
    pub(crate) global_hotkeys: bool,
    pub(crate) shortcut_overrides: ShortcutOverrides,
    pub(crate) active_account: u8,
    pub(crate) accounts: Vec<AccountProfile>,
}

impl Default for ClientPreferences {
    fn default() -> Self {
        Self {
            theme: "oled".to_string(),
            liquid_glass: false,
            glass_strength: 0.72,
            glass_mode: "frosted".to_string(),
            reduce_transparency: false,
            compact_chats: false,
            large_chat_text: false,
            reduce_motion: false,
            smooth_scroll: false,
            underline_links: false,
            fullscreen: false,
            always_on_top: false,
            zoom: 1.0,
            discord_presence: false,
            discord_show_section: false,
            tray_unread_badge: true,
            windows_notifications: true,
            news_enabled: true,
            quiet_hours_enabled: false,
            quiet_hours_start: QUIET_HOURS_START.into(),
            quiet_hours_end: QUIET_HOURS_END.into(),
            reconnect_enabled: true,
            global_hotkeys: true,
            shortcut_overrides: ShortcutOverrides::default(),
            active_account: PRIMARY_ACCOUNT_ID,
            accounts: vec![AccountProfile::primary()],
        }
    }
}

fn preferences_path(app: &AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|_| "не удалось открыть папку настроек".to_string())?;
    fs::create_dir_all(&directory).map_err(|_| "не удалось создать папку настроек".to_string())?;
    Ok(directory.join("client-preferences.json"))
}

pub(crate) fn load_preferences(app: &AppHandle) -> ClientPreferences {
    load_preferences_for_update(app).unwrap_or_default()
}

pub(crate) fn load_preferences_for_update(app: &AppHandle) -> Result<ClientPreferences, String> {
    read_preferences(&preferences_path(app)?)
}

fn read_preferences(path: &Path) -> Result<ClientPreferences, String> {
    match fs::read_to_string(path) {
        Ok(contents) => serde_json::from_str(&contents)
            .map(normalize_preferences)
            .map_err(|_| "файл настроек повреждён".to_string()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(ClientPreferences::default()),
        Err(_) => Err("не удалось прочитать файл настроек".to_string()),
    }
}

/// Label stored for an account: trimmed, free of control characters and at
/// most 32 characters long. An empty label falls back to the slot number.
pub(crate) fn clean_account_label(id: u8, label: &str) -> String {
    let clean = label
        .trim()
        .chars()
        .filter(|character| !character.is_control())
        .take(32)
        .collect::<String>();
    if clean.is_empty() {
        format!("Аккаунт {id}")
    } else {
        clean
    }
}

const QUIET_HOURS_START: &str = "22:00";
const QUIET_HOURS_END: &str = "08:00";

pub(crate) fn clock_minutes(value: &str) -> Option<u32> {
    let [h1, h2, b':', m1, m2] = value.as_bytes() else {
        return None;
    };
    if ![h1, h2, m1, m2].into_iter().all(u8::is_ascii_digit) {
        return None;
    }
    let hours = u32::from((h1 - b'0') * 10 + (h2 - b'0'));
    let minutes = u32::from((m1 - b'0') * 10 + (m2 - b'0'));
    (hours < 24 && minutes < 60).then_some(hours * 60 + minutes)
}

pub(crate) fn normalize_preferences(mut preferences: ClientPreferences) -> ClientPreferences {
    if !is_known_theme(&preferences.theme) {
        preferences.theme = DEFAULT_THEME.to_string();
    }
    if clock_minutes(&preferences.quiet_hours_start).is_none() {
        preferences.quiet_hours_start = QUIET_HOURS_START.into();
    }
    if clock_minutes(&preferences.quiet_hours_end).is_none() {
        preferences.quiet_hours_end = QUIET_HOURS_END.into();
    }
    preferences.zoom = preferences.zoom.clamp(0.8, 1.4);
    preferences.glass_strength = preferences.glass_strength.clamp(0.58, 0.90);
    if !["frosted", "clear"].contains(&preferences.glass_mode.as_str()) {
        preferences.glass_mode = "frosted".to_string();
    }
    preferences
        .accounts
        .retain(|account| (1..=MAX_ACCOUNTS).contains(&account.id));
    preferences.accounts.sort_by_key(|account| account.id);
    preferences.accounts.dedup_by_key(|account| account.id);
    preferences.accounts.truncate(usize::from(MAX_ACCOUNTS));
    if !preferences
        .accounts
        .iter()
        .any(|account| account.id == PRIMARY_ACCOUNT_ID)
    {
        preferences.accounts.insert(0, AccountProfile::primary());
    }
    for account in &mut preferences.accounts {
        account.label = clean_account_label(account.id, &account.label);
    }
    if !preferences
        .accounts
        .iter()
        .any(|account| account.id == preferences.active_account)
    {
        preferences.active_account = PRIMARY_ACCOUNT_ID;
    }
    preferences
}

/// Replaces the settings only after the complete temporary file is flushed.
/// Callers hold the preferences transaction lock for the entire update.
pub(crate) fn write_preferences(
    app: &AppHandle,
    preferences: &ClientPreferences,
) -> Result<(), String> {
    let serialized = serde_json::to_string_pretty(preferences)
        .map_err(|_| "не удалось сохранить настройки".to_string())?;
    let path = preferences_path(app)?;
    let temporary = path.with_extension("json.tmp");
    let mut file = fs::File::create(&temporary)
        .map_err(|_| "не удалось создать временный файл настроек".to_string())?;
    file.write_all(serialized.as_bytes())
        .and_then(|()| file.sync_all())
        .map_err(|_| "не удалось сохранить настройки".to_string())?;
    drop(file);
    fs::rename(&temporary, &path).map_err(|_| "не удалось применить настройки".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn news_defaults_on_and_respects_saved_opt_out() {
        let older: ClientPreferences = serde_json::from_str("{}").unwrap();
        assert!(older.news_enabled);
        let saved: ClientPreferences = serde_json::from_str(r#"{"newsEnabled":false}"#).unwrap();
        assert!(!normalize_preferences(saved.clone()).news_enabled);
        assert_eq!(serde_json::to_value(saved).unwrap()["newsEnabled"], false);
    }

    // Presence requires opt-in on fresh installs.
    #[test]
    fn presence_defaults_off_and_preserves_saved_choices() {
        let fresh: ClientPreferences = serde_json::from_str("{}").unwrap();
        assert!(!fresh.discord_presence);
        let opted_in: ClientPreferences =
            serde_json::from_str(r#"{"discordPresence":true}"#).unwrap();
        assert!(normalize_preferences(opted_in).discord_presence);
        assert!(!fresh.discord_show_section);
        assert!(!fresh.smooth_scroll);
        assert!(!fresh.underline_links);
        let saved: ClientPreferences = serde_json::from_str(
            r#"{"discordPresence":false,"smoothScroll":true,"underlineLinks":true}"#,
        )
        .unwrap();
        let restored = normalize_preferences(saved);
        assert!(!restored.discord_presence);
        assert!(restored.smooth_scroll);
        assert!(restored.underline_links);
        let encoded = serde_json::to_value(restored).unwrap();
        assert_eq!(encoded["discordPresence"], false);
        assert_eq!(encoded["smoothScroll"], true);
        assert_eq!(encoded["underlineLinks"], true);
    }

    #[test]
    fn new_install_uses_oled_and_preserves_known_legacy_themes() {
        assert_eq!(ClientPreferences::default().theme, "oled");
        for theme in ["native", "light", "mexican-pink"] {
            let stored: ClientPreferences = serde_json::from_value(serde_json::json!({
                "theme": theme,
            }))
            .unwrap();
            assert_eq!(normalize_preferences(stored).theme, theme);
        }
    }

    #[test]
    fn account_preferences_are_limited_sanitized_and_keep_primary() {
        let preferences = ClientPreferences {
            theme: "unknown".to_string(),
            active_account: 3,
            accounts: vec![
                AccountProfile {
                    id: 2,
                    label: "  рынок\n".to_string(),
                },
                AccountProfile {
                    id: 2,
                    label: "duplicate".to_string(),
                },
                AccountProfile {
                    id: 4,
                    label: "invalid".to_string(),
                },
            ],
            ..ClientPreferences::default()
        };
        let normalized = normalize_preferences(preferences);
        assert_eq!(normalized.theme, "native");
        assert_eq!(normalized.active_account, 1);
        assert_eq!(normalized.accounts.len(), 2);
        assert_eq!(normalized.accounts[0].id, 1);
        assert_eq!(normalized.accounts[1].label, "рынок");
    }

    #[test]
    fn account_labels_are_trimmed_bounded_and_never_empty() {
        assert_eq!(clean_account_label(2, "  Работа\t"), "Работа");
        assert_eq!(clean_account_label(2, " \n "), "Аккаунт 2");
        assert_eq!(clean_account_label(3, &"я".repeat(40)).chars().count(), 32);
        assert_eq!(AccountProfile::primary().id, 1);
        assert_eq!(ClientPreferences::default().accounts.len(), 1);
    }

    #[test]
    fn out_of_range_numbers_are_clamped() {
        let normalized = normalize_preferences(ClientPreferences {
            zoom: 9.0,
            glass_strength: 0.1,
            glass_mode: "mirror".to_string(),
            ..ClientPreferences::default()
        });
        assert_eq!(normalized.zoom, 1.4);
        assert_eq!(normalized.glass_strength, 0.58);
        assert_eq!(normalized.glass_mode, "frosted");
    }
}
