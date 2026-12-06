// Kept in a sibling file on purpose: the last test inspects shortcuts.rs as
// text, and it must not be satisfied by its own assertions.

use super::*;
use tauri_plugin_global_shortcut::{Code, Modifiers};

#[test]
fn global_shortcuts_cover_every_action_with_both_key_sets() {
    let bindings = shortcut_bindings(&ShortcutOverrides::default()).unwrap();
    assert_eq!(bindings.len(), 8);
    assert_eq!(bindings[0].label, "Ctrl+Shift+1");
    assert_eq!(bindings[1].label, "Ctrl+Shift+2");
    assert_eq!(bindings[2].label, "Ctrl+Shift+3");
    assert_eq!(bindings[3].label, "Ctrl+Shift+4");
    assert_eq!(bindings[4].label, "Ctrl+Alt+U");
    for action in [
        ShortcutAction::Open,
        ShortcutAction::Messages,
        ShortcutAction::Market,
        ShortcutAction::Settings,
    ] {
        assert_eq!(
            bindings
                .iter()
                .filter(|binding| binding.action == action)
                .count(),
            2
        );
    }

    let reliable = Modifiers::CONTROL | Modifiers::SHIFT;
    let legacy = Modifiers::CONTROL | Modifiers::ALT;
    let expected = [
        (reliable, Code::Digit1, "Ctrl+Shift+1", ShortcutAction::Open),
        (
            reliable,
            Code::Digit2,
            "Ctrl+Shift+2",
            ShortcutAction::Messages,
        ),
        (
            reliable,
            Code::Digit3,
            "Ctrl+Shift+3",
            ShortcutAction::Market,
        ),
        (
            reliable,
            Code::Digit4,
            "Ctrl+Shift+4",
            ShortcutAction::Settings,
        ),
        (legacy, Code::KeyU, "Ctrl+Alt+U", ShortcutAction::Open),
        (legacy, Code::KeyM, "Ctrl+Alt+M", ShortcutAction::Messages),
        (legacy, Code::KeyG, "Ctrl+Alt+G", ShortcutAction::Market),
        (legacy, Code::KeyS, "Ctrl+Alt+S", ShortcutAction::Settings),
    ];
    for (binding, (modifiers, code, label, action)) in bindings.iter().zip(expected) {
        assert_eq!(
            binding.shortcut,
            Shortcut::new(Some(modifiers), code),
            "{label}"
        );
        assert_eq!(binding.label, label);
        assert_eq!(binding.action, action);
    }
}

#[test]
fn overrides_are_normalized_and_replace_only_the_primary_binding() {
    let mut overrides: ShortcutOverrides = serde_json::from_value(serde_json::json!({
        "focus": " shift + ctrl + k ",
        "messages": "",
        "unixplace": "super+f6",
        "settings": null
    }))
    .unwrap();
    normalize_shortcut_overrides(&mut overrides).unwrap();
    assert_eq!(
        serde_json::to_value(&overrides).unwrap(),
        serde_json::json!({"focus": "Ctrl+Shift+K", "unixplace": "Super+F6"})
    );
    let labels: Vec<_> = shortcut_bindings(&overrides)
        .unwrap()
        .into_iter()
        .map(|binding| binding.label)
        .collect();
    assert_eq!(
        labels,
        [
            "Ctrl+Shift+K",
            "Ctrl+Shift+2",
            "Super+F6",
            "Ctrl+Shift+4",
            "Ctrl+Alt+U",
            "Ctrl+Alt+M",
            "Ctrl+Alt+G",
            "Ctrl+Alt+S",
        ]
    );
}

#[test]
fn rejects_conflicting_actions_but_deduplicates_an_actions_own_legacy_binding() {
    for (focus, messages) in [
        ("Alt+Ctrl+M", None),
        ("ctrl+shift+2", None),
        ("Alt+Z", Some("alt+z")),
    ] {
        let mut overrides = ShortcutOverrides {
            focus: Some(focus.to_string()),
            messages: messages.map(str::to_string),
            ..ShortcutOverrides::default()
        };
        assert!(normalize_shortcut_overrides(&mut overrides).is_err());
    }

    let mut overrides = ShortcutOverrides {
        focus: Some("alt+ctrl+u".to_string()),
        ..ShortcutOverrides::default()
    };
    normalize_shortcut_overrides(&mut overrides).unwrap();
    let bindings = shortcut_bindings(&overrides).unwrap();
    assert_eq!(bindings.len(), 7);
    assert_eq!(bindings[0].label, "Ctrl+Alt+U");
    assert_eq!(bindings[0].action, ShortcutAction::Open);
}

#[test]
fn rejects_unsafe_or_unsupported_key_combinations() {
    for chord in [
        "K",
        "Shift+A",
        "Alt+",
        "Ctrl++K",
        "Ctrl+Alt+ctrl+K",
        "Alt+Ж",
        "Ctrl+F01",
        "Ctrl+F13",
        "Ctrl+Space",
        "Ctrl+K",
        "super+k",
        "https://unixgram.com",
    ] {
        assert!(canonical_shortcut(chord).is_err(), "{chord}");
    }
}

#[test]
fn shortcuts_fire_on_key_press_only() {
    let source = include_str!("shortcuts.rs");
    assert!(source.contains("if event.state == ShortcutState::Pressed {"));
}
