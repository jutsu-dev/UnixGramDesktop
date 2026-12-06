//! Tray icon: menu, unread counting and the badge drawn over the icon.

use std::{
    collections::hash_map::Entry,
    sync::atomic::Ordering,
    time::{Duration, Instant},
};

use tauri::{
    AppHandle, Manager,
    image::Image,
    menu::MenuBuilder,
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_notification::NotificationExt;
use time::OffsetDateTime;

use crate::{
    config::{DASHBOARD_URL, MESSAGES_URL},
    preferences::{
        ClientPreferences, clock_minutes, load_preferences, load_preferences_for_update,
    },
    state::AppState,
    windows::{
        navigate_active_account, show_active_account, show_market_window, show_settings_window,
        show_updates_settings,
    },
};

const TRAY_ID: &str = "unixgram-history";

/// Creates the tray icon with its menu. Called once during setup.
pub(crate) fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let menu = MenuBuilder::new(app)
        .text("show", "Открыть UnixGram")
        .text("feed", "Лента")
        .text("messages", "Сообщения")
        .text("market", "UnixPlace")
        .text("settings", "Настройки клиента")
        .text("updates-news", "Обновления и новости…")
        .separator()
        .text("quit", "Выйти")
        .build()?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("UnixGram Desktop")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "show" => show_active_account(app),
            "feed" => navigate_active_account(app, DASHBOARD_URL),
            "messages" => navigate_active_account(app, MESSAGES_URL),
            "market" => show_market_window(app),
            "settings" => show_settings_window(app),
            "updates-news" => show_updates_settings(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            ) {
                show_active_account(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon().cloned() {
        tray = tray.icon(icon);
    }
    tray.build(app)?;
    Ok(())
}

/// Reads the "(N) Title" prefix that the site and the desktop runtime put in
/// the document title. Bounded to 999.
fn unread_from_title(title: &str) -> u32 {
    let trimmed = title.trim_start();
    let Some(rest) = trimmed.strip_prefix('(') else {
        return 0;
    };
    let Some((count, _)) = rest.split_once(')') else {
        return 0;
    };
    count.trim().parse::<u32>().unwrap_or(0).min(999)
}

fn digit_rows(digit: char) -> [&'static str; 5] {
    match digit {
        '0' => ["111", "101", "101", "101", "111"],
        '1' => ["010", "110", "010", "010", "111"],
        '2' => ["111", "001", "111", "100", "111"],
        '3' => ["111", "001", "111", "001", "111"],
        '4' => ["101", "101", "111", "001", "001"],
        '5' => ["111", "100", "111", "001", "111"],
        '6' => ["111", "100", "111", "101", "111"],
        '7' => ["111", "001", "010", "010", "010"],
        '8' => ["111", "101", "111", "101", "111"],
        _ => ["111", "101", "111", "001", "111"],
    }
}

fn badged_tray_icon(base: &Image<'_>, count: u32) -> Image<'static> {
    if count == 0 {
        return base.clone().to_owned();
    }
    let width = base.width();
    let height = base.height();
    let mut rgba = base.rgba().to_vec();
    let diameter = ((width.min(height) as f32 * 0.48).round() as u32).max(12);
    let radius = diameter as i32 / 2;
    let center_x = width as i32 - radius - 1;
    let center_y = height as i32 - radius - 1;
    for y in (center_y - radius).max(0)..=(center_y + radius).min(height as i32 - 1) {
        for x in (center_x - radius).max(0)..=(center_x + radius).min(width as i32 - 1) {
            let dx = x - center_x;
            let dy = y - center_y;
            if dx * dx + dy * dy <= radius * radius {
                let offset = ((y as u32 * width + x as u32) * 4) as usize;
                rgba[offset..offset + 4].copy_from_slice(&[235, 62, 82, 255]);
            }
        }
    }
    let text = count.min(99).to_string();
    let scale = (diameter / 12).max(1) as i32;
    let glyph_width = 3 * scale;
    let spacing = scale;
    let total_width =
        glyph_width * text.len() as i32 + spacing * (text.len().saturating_sub(1) as i32);
    let start_x = center_x - total_width / 2;
    let start_y = center_y - (5 * scale) / 2;
    for (index, digit) in text.chars().enumerate() {
        for (row, pattern) in digit_rows(digit).iter().enumerate() {
            for (column, pixel) in pattern.chars().enumerate() {
                if pixel != '1' {
                    continue;
                }
                for sy in 0..scale {
                    for sx in 0..scale {
                        let x = start_x
                            + index as i32 * (glyph_width + spacing)
                            + column as i32 * scale
                            + sx;
                        let y = start_y + row as i32 * scale + sy;
                        if x >= 0 && y >= 0 && x < width as i32 && y < height as i32 {
                            let offset = ((y as u32 * width + x as u32) * 4) as usize;
                            rgba[offset..offset + 4].copy_from_slice(&[255, 255, 255, 255]);
                        }
                    }
                }
            }
        }
    }
    Image::new_owned(rgba, width, height)
}

pub(crate) fn refresh_tray_status(app: &AppHandle, total_unread: u32) {
    let state = app.state::<AppState>();
    let online = state.online.load(Ordering::Relaxed);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let tooltip = if online {
            if total_unread == 0 {
                "UnixGram Desktop".to_string()
            } else {
                format!("UnixGram Desktop · непрочитано: {total_unread}")
            }
        } else {
            "UnixGram Desktop · нет соединения, восстановим автоматически".to_string()
        };
        let _ = tray.set_tooltip(Some(tooltip));
        if let Some(icon) = app.default_window_icon().cloned() {
            let preferences = load_preferences(app);
            let icon = if preferences.tray_unread_badge {
                badged_tray_icon(&icon, total_unread)
            } else {
                icon
            };
            let _ = tray.set_icon(Some(icon));
        }
    }
}

pub(crate) fn refresh_tray_from_state(app: &AppHandle) {
    let total = app
        .state::<AppState>()
        .unread_by_window
        .lock()
        .ok()
        .map(|counts| counts.values().copied().sum::<u32>().min(999))
        .unwrap_or(0);
    refresh_tray_status(app, total);
}

/// Coalesces titles in one 250 ms batch per window, keeping the latest title.
pub(crate) fn queue_unread_for_window(app: &AppHandle, label: &str, title: &str) {
    let changed_at = Instant::now();
    let label = label.to_string();
    let title = title.chars().take(512).collect();
    {
        let state = app.state::<AppState>();
        let Ok(mut pending) = state.pending_titles.lock() else {
            return;
        };
        match pending.entry(label.clone()) {
            Entry::Occupied(mut entry) => {
                entry.get_mut().1 = title;
                return;
            }
            Entry::Vacant(entry) => {
                entry.insert((changed_at, title));
            }
        }
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(250)).await;
        let title = app
            .state::<AppState>()
            .pending_titles
            .lock()
            .ok()
            .and_then(|mut pending| {
                if pending
                    .get(&label)
                    .is_some_and(|(time, _)| *time == changed_at)
                {
                    pending.remove(&label).map(|(_, title)| title)
                } else {
                    None
                }
            });
        if let Some(title) = title
            && app.get_webview_window(&label).is_some()
        {
            update_unread_for_window(&app, &label, &title);
        }
    });
}

/// The notification states only how many chats are unread, never who wrote
/// or what was written.
fn unread_notification_body(count: u32) -> String {
    format!("Непрочитанных чатов: {count}")
}

fn time_is_quiet(start: &str, end: &str, now: u32) -> bool {
    let (Some(start), Some(end)) = (clock_minutes(start), clock_minutes(end)) else {
        return false;
    };
    if start <= end {
        (start..end).contains(&now)
    } else {
        now >= start || now < end
    }
}

fn clock_minute_of_day(now: OffsetDateTime) -> u32 {
    u32::from(now.hour()) * 60 + u32::from(now.minute())
}

/// Checks this app's local notification preferences against the Windows clock.
pub(crate) fn desktop_notifications_allowed(preferences: &ClientPreferences) -> bool {
    if !preferences.windows_notifications {
        return false;
    }
    if !preferences.quiet_hours_enabled {
        return true;
    }
    // Keep alerts silent if the local time cannot be determined during quiet hours.
    OffsetDateTime::now_local().is_ok_and(|now| {
        !time_is_quiet(
            &preferences.quiet_hours_start,
            &preferences.quiet_hours_end,
            clock_minute_of_day(now),
        )
    })
}

pub(crate) fn project_news_notifications_allowed(preferences: &ClientPreferences) -> bool {
    preferences.news_enabled && desktop_notifications_allowed(preferences)
}

/// Re-check the current settings just before requesting the Windows toast.
pub(crate) fn show_project_announcement(app: &AppHandle, title: &str, body: &str) -> bool {
    if !load_preferences_for_update(app)
        .is_ok_and(|prefs| project_news_notifications_allowed(&prefs))
    {
        return false;
    }
    app.notification()
        .builder()
        .title(format!("UnixGram Desktop · {title}"))
        .body(body)
        .show()
        .is_ok()
}

fn update_unread_for_window(app: &AppHandle, label: &str, title: &str) {
    let count = unread_from_title(title);
    let state = app.state::<AppState>();
    let previous = {
        let Ok(mut counts) = state.unread_by_window.lock() else {
            return;
        };
        counts.insert(label.to_string(), count)
    };
    if previous.unwrap_or(0) == count {
        return;
    }
    refresh_tray_from_state(app);
    let preferences = load_preferences(app);
    let focused = app
        .get_webview_window(label)
        .is_some_and(|window| window.is_focused().unwrap_or(false));
    if !focused
        && previous.is_some_and(|old| count > old)
        && desktop_notifications_allowed(&preferences)
    {
        let _ = app
            .notification()
            .builder()
            .title("UnixGram Desktop")
            .body(unread_notification_body(count))
            .show();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_news_requires_both_notification_settings() {
        assert!(project_news_notifications_allowed(
            &ClientPreferences::default()
        ));
        for (news_enabled, windows_notifications) in [(true, false), (false, true), (false, false)]
        {
            assert!(!project_news_notifications_allowed(&ClientPreferences {
                news_enabled,
                windows_notifications,
                ..ClientPreferences::default()
            }));
        }
    }

    #[test]
    fn unread_badge_parser_is_bounded_and_ignores_normal_titles() {
        assert_eq!(unread_from_title("(7) UnixGram"), 7);
        assert_eq!(unread_from_title("  (1200) Сообщения"), 999);
        assert_eq!(unread_from_title("UnixGram (7)"), 0);
        assert_eq!(unread_from_title("(нет) UnixGram"), 0);

        let base = Image::new_owned(vec![0; 32 * 32 * 4], 32, 32);
        let plain = badged_tray_icon(&base, 0);
        let badged = badged_tray_icon(&base, 42);
        assert_eq!(plain.rgba(), base.rgba());
        assert_ne!(badged.rgba(), base.rgba());
    }

    #[test]
    fn badge_stays_inside_the_icon_and_caps_the_number_at_two_digits() {
        for size in [16_u32, 24, 32, 48, 256] {
            let base = Image::new_owned(vec![0; (size * size * 4) as usize], size, size);
            let badged = badged_tray_icon(&base, 7);
            assert_eq!((badged.width(), badged.height()), (size, size));
            assert_eq!(badged.rgba().len(), base.rgba().len());
        }
        let base = Image::new_owned(vec![0; 32 * 32 * 4], 32, 32);
        assert_eq!(
            badged_tray_icon(&base, 99).rgba(),
            badged_tray_icon(&base, 1200).rgba()
        );
        assert_ne!(
            badged_tray_icon(&base, 1).rgba(),
            badged_tray_icon(&base, 2).rgba()
        );
    }

    #[test]
    fn unread_notification_reveals_only_the_count() {
        assert_eq!(unread_notification_body(3), "Непрочитанных чатов: 3");
    }

    #[test]
    fn quiet_hours_include_the_start_and_exclude_the_end() {
        assert!(!time_is_quiet("10:30", "12:00", 10 * 60 + 29));
        assert!(time_is_quiet("10:30", "12:00", 10 * 60 + 30));
        assert!(time_is_quiet("10:30", "12:00", 11 * 60 + 59));
        assert!(!time_is_quiet("10:30", "12:00", 12 * 60));
    }

    #[test]
    fn quiet_hours_can_span_midnight_and_reject_invalid_or_empty_ranges() {
        assert!(!time_is_quiet("22:00", "08:00", 21 * 60 + 59));
        assert!(time_is_quiet("22:00", "08:00", 22 * 60));
        assert!(time_is_quiet("22:00", "08:00", 0));
        assert!(time_is_quiet("22:00", "08:00", 7 * 60 + 59));
        assert!(!time_is_quiet("22:00", "08:00", 8 * 60));
        assert!(!time_is_quiet("22:00", "22:00", 22 * 60));
        assert!(!time_is_quiet("8:00", "08:00", 8 * 60));
        assert!(!time_is_quiet("24:00", "08:00", 0));
        assert!(!time_is_quiet("22:00", "08:60", 0));
        assert!(!time_is_quiet("22:00", "０８:００", 0));
    }

    #[test]
    fn quiet_hours_use_the_wall_clock_after_applying_the_local_offset() {
        let utc = OffsetDateTime::UNIX_EPOCH.replace_hour(21).unwrap();
        let local = utc.to_offset(time::UtcOffset::from_hms(3, 30, 0).unwrap());
        assert_eq!(clock_minute_of_day(utc), 21 * 60);
        assert_eq!(clock_minute_of_day(local), 30);
        assert!(time_is_quiet("22:00", "08:00", clock_minute_of_day(local)));
    }

    #[test]
    fn disabling_windows_notifications_overrides_quiet_hours() {
        assert!(desktop_notifications_allowed(&ClientPreferences {
            windows_notifications: true,
            quiet_hours_enabled: false,
            ..ClientPreferences::default()
        }));
        assert!(!desktop_notifications_allowed(&ClientPreferences {
            windows_notifications: false,
            quiet_hours_enabled: true,
            ..ClientPreferences::default()
        }));
    }
}
