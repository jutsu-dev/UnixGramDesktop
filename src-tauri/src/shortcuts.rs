//! Global hotkeys. Each action has a configurable primary binding and a
//! fixed legacy binding.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::{
    config::MESSAGES_URL,
    state::{AppState, HotkeyRuntimeStatus},
    windows::{
        navigate_active_account, show_active_account, show_market_window, show_settings_window,
    },
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ShortcutAction {
    Open,
    Messages,
    Market,
    Settings,
}

#[derive(Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct ShortcutOverrides {
    #[serde(skip_serializing_if = "Option::is_none")]
    focus: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    messages: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unixplace: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    settings: Option<String>,
}

struct ShortcutBinding {
    shortcut: Shortcut,
    label: String,
    action: ShortcutAction,
}

const DEFAULT_BINDINGS: [(ShortcutAction, &str, &str); 4] = [
    (ShortcutAction::Open, "Ctrl+Shift+1", "Ctrl+Alt+U"),
    (ShortcutAction::Messages, "Ctrl+Shift+2", "Ctrl+Alt+M"),
    (ShortcutAction::Market, "Ctrl+Shift+3", "Ctrl+Alt+G"),
    (ShortcutAction::Settings, "Ctrl+Shift+4", "Ctrl+Alt+S"),
];

fn canonical_shortcut(chord: &str) -> Result<Option<String>, String> {
    const MODIFIERS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Super"];
    const INVALID: &str = "Укажите Ctrl, Alt или Super и одну клавишу A–Z, 0–9 или F1–F12";

    let chord = chord.trim();
    if chord.is_empty() {
        return Ok(None);
    }
    if chord.len() > 64 || !chord.is_ascii() {
        return Err(INVALID.to_string());
    }
    let parts: Vec<_> = chord.split('+').map(str::trim).collect();
    let (key, modifiers) = parts.split_last().expect("split yields at least one part");
    let key = key.to_ascii_uppercase();
    let valid_key = matches!(key.as_bytes(), [b'A'..=b'Z' | b'0'..=b'9'])
        || matches!(
            key.as_str(),
            "F1" | "F2" | "F3" | "F4" | "F5" | "F6" | "F7" | "F8" | "F9" | "F10" | "F11" | "F12"
        );
    if !valid_key {
        return Err(INVALID.to_string());
    }
    let mut selected = [false; MODIFIERS.len()];
    for modifier in modifiers {
        let index = MODIFIERS
            .iter()
            .position(|name| name.eq_ignore_ascii_case(modifier))
            .ok_or_else(|| INVALID.to_string())?;
        if selected[index] {
            return Err("Модификатор указан дважды".to_string());
        }
        selected[index] = true;
    }
    if !(selected[0] || selected[1] || selected[3]) {
        return Err(INVALID.to_string());
    }
    let mut tokens: Vec<_> = MODIFIERS
        .into_iter()
        .zip(selected)
        .filter_map(|(name, enabled)| enabled.then_some(name))
        .collect();
    tokens.push(&key);
    let canonical = tokens.join("+");
    if matches!(canonical.as_str(), "Ctrl+K" | "Super+K") {
        return Err("Сочетание зарезервировано для поиска и команд".into());
    }
    Ok(Some(canonical))
}

pub(crate) fn normalize_shortcut_overrides(
    overrides: &mut ShortcutOverrides,
) -> Result<(), String> {
    for value in [
        &mut overrides.focus,
        &mut overrides.messages,
        &mut overrides.unixplace,
        &mut overrides.settings,
    ] {
        if let Some(chord) = value {
            *value = canonical_shortcut(chord)?;
        }
    }
    shortcut_bindings(overrides)?;
    Ok(())
}

fn shortcut_bindings(overrides: &ShortcutOverrides) -> Result<Vec<ShortcutBinding>, String> {
    let custom = [
        overrides.focus.as_deref(),
        overrides.messages.as_deref(),
        overrides.unixplace.as_deref(),
        overrides.settings.as_deref(),
    ];
    let mut bindings = Vec::<ShortcutBinding>::with_capacity(2 * DEFAULT_BINDINGS.len());
    let mut add_binding = |label: String, action| {
        let shortcut = label
            .parse::<Shortcut>()
            .map_err(|_| format!("Windows не поддерживает сочетание {label}"))?;
        if let Some(previous) = bindings.iter().find(|binding| binding.shortcut == shortcut) {
            if previous.action == action {
                return Ok(());
            }
            return Err(format!(
                "Сочетание {label} уже используется для другого действия"
            ));
        }
        bindings.push(ShortcutBinding {
            shortcut,
            label,
            action,
        });
        Ok(())
    };
    for ((action, primary, _), override_chord) in DEFAULT_BINDINGS.into_iter().zip(custom) {
        let label = canonical_shortcut(override_chord.unwrap_or(primary))?
            .unwrap_or_else(|| primary.to_string());
        add_binding(label, action)?;
    }
    for (action, _, legacy) in DEFAULT_BINDINGS {
        add_binding(legacy.to_string(), action)?;
    }
    Ok(bindings)
}

fn run_shortcut_action(app: &AppHandle, action: ShortcutAction) {
    match action {
        ShortcutAction::Open => show_active_account(app),
        ShortcutAction::Messages => navigate_active_account(app, MESSAGES_URL),
        ShortcutAction::Market => show_market_window(app),
        ShortcutAction::Settings => show_settings_window(app),
    }
}

/// Re-registers every binding and records which ones Windows refused, so the
/// settings window can show the real state.
pub(crate) fn sync_global_shortcuts(app: &AppHandle, enabled: bool, overrides: &ShortcutOverrides) {
    let manager = app.global_shortcut();
    let mut unavailable = Vec::new();
    if manager.unregister_all().is_err() {
        unavailable.push("предыдущая регистрация Windows".to_string());
    }
    if !enabled {
        if let Ok(mut status) = app.state::<AppState>().hotkeys.lock() {
            *status = HotkeyRuntimeStatus {
                enabled: false,
                registered: 0,
                expected: 0,
                unavailable,
            };
        }
        return;
    }
    let bindings = match shortcut_bindings(overrides) {
        Ok(bindings) => bindings,
        Err(error) => {
            unavailable.push(error);
            shortcut_bindings(&ShortcutOverrides::default()).unwrap_or_default()
        }
    };
    let expected = bindings.len();
    let mut registered = 0;
    for binding in bindings {
        let action = binding.action;
        if manager
            .on_shortcut(binding.shortcut, move |handle, _, event| {
                if event.state == ShortcutState::Pressed {
                    run_shortcut_action(handle, action);
                }
            })
            .is_ok()
        {
            registered += 1;
        } else {
            unavailable.push(binding.label);
        }
    }
    if let Ok(mut status) = app.state::<AppState>().hotkeys.lock() {
        *status = HotkeyRuntimeStatus {
            enabled: true,
            registered,
            expected,
            unavailable,
        };
    }
}

#[cfg(test)]
#[path = "shortcuts_tests.rs"]
mod tests;
