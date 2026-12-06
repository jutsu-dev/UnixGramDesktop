//! JavaScript injected into UnixGram pages. Nothing here is loaded by the
//! local settings window.

use serde_json::json;

use crate::{
    preferences::ClientPreferences,
    theme::{site_theme, theme_css},
};

/// Initialization script of every account window: unread counter and reconnect notice.
pub(crate) const DESKTOP_RUNTIME: &str = include_str!("desktop-runtime.js");

/// Evaluated in account and market windows when the connection comes back.
pub(crate) const RECOVERY_SCRIPT: &str = include_str!("recovery.js");

/// Builds the script that applies theme CSS and runtime options to an account page.
pub(crate) fn preferences_script(preferences: &ClientPreferences) -> String {
    let css = serde_json::to_string(&theme_css(preferences)).unwrap_or_else(|_| "\"\"".to_string());
    let runtime_options = json!({"reconnectEnabled": preferences.reconnect_enabled, "trayUnreadBadge": preferences.tray_unread_badge, "windowsNotifications": preferences.windows_notifications});
    let site_theme = site_theme(&preferences.theme);
    format!(
        r#"
            (() => {{
              if (window.top !== window || !['https://unixgram.com','https://www.unixgram.com'].includes(location.origin)) return;
              window.__ugdRuntime?.configure({runtime_options});
              const root = document.documentElement;
              window.__ugdThemeObserver?.disconnect();
              if ('{site_theme}' === 'native') {{
                if (Object.hasOwn(window, '__ugdOriginalTheme')) {{
                  if (window.__ugdOriginalTheme === null) root.removeAttribute('data-theme');
                  else root.setAttribute('data-theme', window.__ugdOriginalTheme);
                  delete window.__ugdOriginalTheme;
                }}
              }} else {{
                if (!Object.hasOwn(window, '__ugdOriginalTheme')) window.__ugdOriginalTheme = root.getAttribute('data-theme');
                const keepTheme = () => {{ if (root.getAttribute('data-theme') !== '{site_theme}') root.setAttribute('data-theme', '{site_theme}'); }};
                keepTheme();
                window.__ugdThemeObserver = new MutationObserver(keepTheme);
                window.__ugdThemeObserver.observe(root, {{ attributes: true, attributeFilter: ['data-theme'] }});
              }}
              let style = document.getElementById('unixgram-desktop-preferences');
              if (!style) {{ style = document.createElement('style'); style.id = 'unixgram-desktop-preferences'; document.head.appendChild(style); }}
              const css = {css};
              if (style.textContent !== css) style.textContent = css;
            }})()
        "#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remote_window_automatically_refreshes_only_the_expired_qr_control() {
        assert!(DESKTOP_RUNTIME.contains("text.includes('qr-код истёк')"));
        assert!(DESKTOP_RUNTIME.contains("text.includes('обновить')"));
        assert!(DESKTOP_RUNTIME.contains("button.getClientRects().length > 0"));
        assert!(DESKTOP_RUNTIME.contains("now - lastQrRefresh < 10000"));
    }

    #[test]
    fn preferences_script_carries_runtime_options_theme_and_escaped_css() {
        let script = preferences_script(&ClientPreferences {
            theme: "light".to_string(),
            reconnect_enabled: false,
            ..ClientPreferences::default()
        });
        assert!(script.contains(
            r#"configure({"reconnectEnabled":false,"trayUnreadBadge":true,"windowsNotifications":true});"#
        ));
        assert!(script.contains("root.setAttribute('data-theme', 'light')"));
        // The CSS travels as a JSON string literal, never as raw script text.
        assert!(script.contains(r#"const css = "html{--ugd-bg:#f1f2f5;"#));
        assert!(script.contains("['https://unixgram.com','https://www.unixgram.com']"));

        let native = preferences_script(&ClientPreferences {
            theme: "native".to_string(),
            ..ClientPreferences::default()
        });
        assert!(native.contains("if ('native' === 'native')"));
    }

    #[test]
    fn injected_scripts_only_run_on_unixgram_and_cooperate_on_recovery() {
        assert!(DESKTOP_RUNTIME.contains(
            "!['https://unixgram.com', 'https://www.unixgram.com'].includes(location.origin)"
        ));
        assert!(DESKTOP_RUNTIME.contains("window.__ugdRuntime = {"));
        assert!(DESKTOP_RUNTIME.contains("recover()"));
        assert!(
            RECOVERY_SCRIPT
                .contains("if (window.__ugdRuntime) { window.__ugdRuntime.recover(); return; }")
        );
        assert!(RECOVERY_SCRIPT.contains("const hasDraft"));
        assert!(RECOVERY_SCRIPT.contains("unixgram-desktop-recovery-notice"));
    }
}
