//! Project announcements, fetched independently of UnixGram sessions.

use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    future::Future,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, async_runtime::Mutex};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};

use crate::{
    preferences::load_preferences_for_update,
    tray::{project_news_notifications_allowed, show_project_announcement},
};

const NEWS_URL: &str =
    "https://raw.githubusercontent.com/jutsu-dev/UnixGramDesktop/main/news/announcements.json";
const FETCH_ERROR: &str = "Не удалось загрузить новости проекта.";
const MAX_FEED_BYTES: usize = 16 * 1024;
const MAX_ITEMS: usize = 16;
const MAX_ID_LENGTH: usize = 48;
const MAX_TITLE_LENGTH: usize = 80;
const MAX_BODY_LENGTH: usize = 240;
const MAX_SEEN_IDS: usize = 4096;
const MAX_SEEN_BYTES: usize = MAX_SEEN_IDS * (MAX_ID_LENGTH + 32 + 6) + 2;
const CACHE_LIFETIME: Duration = Duration::from_secs(5 * 60);
const CHECK_INTERVAL: Duration = Duration::from_secs(15 * 60);
const TOAST_MAX_AGE: time::Duration = time::Duration::days(30);

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Announcement {
    id: String,
    published_at: String,
    title: String,
    body: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Feed {
    #[serde(skip_serializing)]
    signature: String,
    version: u8,
    announcements: Vec<Announcement>,
}

#[derive(Serialize)]
pub(crate) struct ProjectNewsResponse {
    items: Vec<Announcement>,
    stale: bool,
}

struct CachedNews {
    expires_at: Instant,
    items: Vec<Announcement>,
}

#[derive(Default)]
pub(crate) struct ProjectNews {
    cached: Mutex<Option<CachedNews>>,
}

fn valid_id(id: &str) -> bool {
    let is_id_character =
        |character: u8| character.is_ascii_lowercase() || character.is_ascii_digit();
    id.len() <= MAX_ID_LENGTH
        && id
            .as_bytes()
            .first()
            .is_some_and(|&first| is_id_character(first))
        && id
            .bytes()
            .all(|character| is_id_character(character) || character == b'-')
}

fn valid_text(value: &str, max_length: usize) -> bool {
    if value.is_empty() || value.trim() != value || value.chars().count() > max_length {
        return false;
    }
    if value.chars().any(|character| {
        character.is_control()
            || matches!(character, '<' | '>' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    }) {
        return false;
    }
    let lower = value.to_ascii_lowercase();
    !lower.contains("://") && !lower.contains("www.") && !lower.contains("mailto:")
}

fn publication_time(value: &str) -> Option<OffsetDateTime> {
    if value.len() > 32 || !value.ends_with('Z') {
        return None;
    }
    OffsetDateTime::parse(value, &Rfc3339).ok()
}

fn parse_feed(bytes: &[u8], now: OffsetDateTime) -> Result<Vec<Announcement>, &'static str> {
    if bytes.len() > MAX_FEED_BYTES {
        return Err(FETCH_ERROR);
    }
    let feed = serde_json::from_slice::<Feed>(bytes).map_err(|_| FETCH_ERROR)?;
    let public = hex::decode(include_str!("../news-public.hex").trim()).map_err(|_| FETCH_ERROR)?;
    let signature = hex::decode(&feed.signature).map_err(|_| FETCH_ERROR)?;
    let payload = serde_json::to_vec(&feed).map_err(|_| FETCH_ERROR)?;
    aws_lc_rs::signature::UnparsedPublicKey::new(&aws_lc_rs::signature::ED25519, public)
        .verify(&payload, &signature)
        .map_err(|_| FETCH_ERROR)?;
    validate_feed(feed, now)
}

fn validate_feed(feed: Feed, now: OffsetDateTime) -> Result<Vec<Announcement>, &'static str> {
    if feed.version != 1 || feed.announcements.len() > MAX_ITEMS {
        return Err(FETCH_ERROR);
    }
    let mut ids = BTreeSet::new();
    let mut published = Vec::new();
    for item in feed.announcements {
        let timestamp = publication_time(&item.published_at).ok_or(FETCH_ERROR)?;
        if !valid_id(&item.id)
            || !ids.insert(item.id.clone())
            || !valid_text(&item.title, MAX_TITLE_LENGTH)
            || !valid_text(&item.body, MAX_BODY_LENGTH)
        {
            return Err(FETCH_ERROR);
        }
        if timestamp <= now {
            published.push((timestamp, item));
        }
    }
    published.sort_by(|(time_a, a), (time_b, b)| time_b.cmp(time_a).then_with(|| a.id.cmp(&b.id)));
    Ok(published.into_iter().map(|(_, item)| item).collect())
}

async fn fetch_news() -> Result<Vec<Announcement>, &'static str> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(7))
        .user_agent(concat!("UnixGram-Desktop/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| FETCH_ERROR)?;
    let mut response = client.get(NEWS_URL).send().await.map_err(|_| FETCH_ERROR)?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|size| size > MAX_FEED_BYTES as u64)
    {
        return Err(FETCH_ERROR);
    }

    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| FETCH_ERROR)? {
        if chunk.len() > MAX_FEED_BYTES.saturating_sub(bytes.len()) {
            return Err(FETCH_ERROR);
        }
        bytes.extend_from_slice(&chunk);
    }
    parse_feed(&bytes, OffsetDateTime::now_utc())
}

impl ProjectNews {
    async fn snapshot(
        &self,
        fetch: impl Future<Output = Result<Vec<Announcement>, &'static str>>,
    ) -> Result<ProjectNewsResponse, &'static str> {
        // Keep one request in flight for both the monitor and settings.
        let mut cached = self.cached.lock().await;
        if let Some(news) = cached.as_ref()
            && Instant::now() < news.expires_at
        {
            return Ok(ProjectNewsResponse {
                items: news.items.clone(),
                stale: false,
            });
        }
        match fetch.await {
            Ok(items) => {
                *cached = Some(CachedNews {
                    expires_at: Instant::now() + CACHE_LIFETIME,
                    items: items.clone(),
                });
                Ok(ProjectNewsResponse {
                    items,
                    stale: false,
                })
            }
            Err(error) => cached
                .as_ref()
                .map(|news| ProjectNewsResponse {
                    items: news.items.clone(),
                    stale: true,
                })
                .ok_or(error),
        }
    }
}

#[tauri::command]
pub(crate) async fn desktop_project_news(app: AppHandle) -> Result<ProjectNewsResponse, String> {
    app.state::<ProjectNews>()
        .snapshot(fetch_news())
        .await
        .map_err(str::to_string)
}

type SeenAnnouncements = BTreeMap<String, String>;

fn seen_path(app: &AppHandle) -> Option<PathBuf> {
    let directory = app.path().app_config_dir().ok()?;
    fs::create_dir_all(&directory).ok()?;
    Some(directory.join("announcement-state.json"))
}

fn parse_seen(bytes: &[u8]) -> io::Result<SeenAnnouncements> {
    if bytes.len() <= MAX_SEEN_BYTES
        && let Ok(seen) = serde_json::from_slice::<SeenAnnouncements>(bytes)
        && seen.len() <= MAX_SEEN_IDS
        && seen
            .iter()
            .all(|(id, timestamp)| valid_id(id) && publication_time(timestamp).is_some())
    {
        return Ok(seen);
    }
    Err(io::Error::new(
        io::ErrorKind::InvalidData,
        "invalid announcement state",
    ))
}

fn load_seen(path: &Path) -> io::Result<SeenAnnouncements> {
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(SeenAnnouncements::new());
        }
        Err(error) => return Err(error),
    };
    let mut bytes = Vec::new();
    file.take((MAX_SEEN_BYTES + 1) as u64)
        .read_to_end(&mut bytes)?;
    parse_seen(&bytes)
}

fn save_seen(path: &Path, seen: &SeenAnnouncements) -> io::Result<()> {
    let bytes = serde_json::to_vec(seen)?;
    let temporary = path.with_extension("json.tmp");
    let mut file = fs::File::create(&temporary)?;
    file.write_all(&bytes)?;
    file.sync_all()?;
    drop(file);
    fs::rename(temporary, path)
}

fn deliver_one(
    items: &[Announcement],
    seen: &mut SeenAnnouncements,
    now: OffsetDateTime,
    show: impl FnOnce(&Announcement) -> bool,
) -> bool {
    if seen.len() >= MAX_SEEN_IDS {
        return false;
    }
    let Some(item) = items.iter().find(|item| {
        !seen.contains_key(&item.id)
            && publication_time(&item.published_at)
                .is_some_and(|timestamp| timestamp <= now && now - timestamp < TOAST_MAX_AGE)
    }) else {
        return false;
    };
    if !show(item) {
        return false;
    }
    seen.insert(item.id.clone(), item.published_at.clone());
    true
}

pub(crate) fn start_announcements_monitor(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(15)).await;
        let Some(path) = seen_path(&app) else { return };
        let mut seen = None;
        let mut needs_save = false;
        loop {
            if seen.is_none() {
                seen = load_seen(&path).ok();
            }
            if let Some(seen) = seen.as_mut() {
                if load_preferences_for_update(&app)
                    .is_ok_and(|prefs| project_news_notifications_allowed(&prefs))
                    && let Ok(news) = app.state::<ProjectNews>().snapshot(fetch_news()).await
                    && !news.stale
                {
                    needs_save |=
                        deliver_one(&news.items, seen, OffsetDateTime::now_utc(), |item| {
                            show_project_announcement(&app, &item.title, &item.body)
                        });
                }
                if needs_save {
                    needs_save = save_seen(&path, seen).is_err();
                }
            }
            tokio::time::sleep(CHECK_INTERVAL).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};

    fn now() -> OffsetDateTime {
        publication_time("2026-12-05T12:00:00Z").unwrap()
    }

    fn item(id: &str, published_at: &str) -> Value {
        json!({
            "id": id, "publishedAt": published_at,
            "title": "Новости Desktop", "body": "Вышло обновление."
        })
    }

    fn parse_items(items: Vec<Value>) -> Result<Vec<Announcement>, &'static str> {
        let feed =
            serde_json::from_value(json!({"version":1,"announcements":items,"signature":""}))
                .map_err(|_| FETCH_ERROR)?;
        validate_feed(feed, now())
    }

    #[test]
    fn only_authentic_news_is_accepted() {
        let bytes = include_bytes!("../../news/announcements.json");
        assert!(parse_feed(bytes, now()).is_ok());
        let mut modified: Value = serde_json::from_slice(bytes).unwrap();
        modified["announcements"] = json!([item("test-modified", "2026-12-05T12:00:00Z")]);
        assert!(parse_feed(&serde_json::to_vec(&modified).unwrap(), now()).is_err());
        assert!(parse_feed(br#"{"version":1,"announcements":[]}"#, now()).is_err());
    }

    #[test]
    fn history_is_sorted_and_omits_scheduled_items() {
        assert!(parse_items(vec![]).unwrap().is_empty());
        let items = parse_items(vec![
            item("old", "2026-11-07T12:00:00Z"),
            item("planned", "2026-12-06T12:00:00Z"),
            item("now", "2026-12-05T11:00:00Z"),
        ])
        .unwrap();
        assert_eq!(
            items
                .iter()
                .map(|item| item.id.as_str())
                .collect::<Vec<_>>(),
            ["now", "old"]
        );
    }

    #[test]
    fn rejects_invalid_schema_links_and_limits() {
        assert!(parse_feed(&vec![0; MAX_FEED_BYTES + 1], now()).is_err());
        assert!(parse_feed(br#"{"version":2,"announcements":[]}"#, now()).is_err());
        assert!(parse_items(vec![item("sample", "2026-12-05T12:00:00+00:00")]).is_err());
        assert!(parse_items(vec![item("Invalid-ID", "2026-12-05T12:00:00Z")]).is_err());
        let valid = item("same-id", "2026-12-05T12:00:00Z");
        assert!(parse_items(vec![valid.clone(), valid.clone()]).is_err());
        assert!(parse_items(vec![valid.clone(); MAX_ITEMS + 1]).is_err());
        let mut with_url = valid.clone();
        with_url["url"] = json!("https://example.test");
        assert!(parse_items(vec![with_url]).is_err());
        let mut with_link = valid.clone();
        with_link["body"] = json!("Откройте https://example.test");
        assert!(parse_items(vec![with_link]).is_err());
        let mut with_control = valid.clone();
        with_control["body"] = json!("Строка\nТекст");
        assert!(parse_items(vec![with_control]).is_err());
        let mut too_long = valid;
        too_long["title"] = json!("Д".repeat(MAX_TITLE_LENGTH + 1));
        assert!(parse_items(vec![too_long]).is_err());
    }

    #[test]
    fn a_suppressed_toast_remains_pending_and_seen_ids_survive_reload() {
        let items = parse_items(vec![
            item("fresh", "2026-12-05T12:00:00Z"),
            item("too-old", "2026-01-01T00:00:00Z"),
        ])
        .unwrap();
        let mut seen = parse_seen(b"{}").unwrap();
        assert!(!deliver_one(&items, &mut seen, now(), |_| false));
        assert!(seen.is_empty());
        assert!(deliver_one(&items, &mut seen, now(), |_| true));
        let saved = serde_json::to_vec(&seen).unwrap();
        assert_eq!(saved, br#"{"fresh":"2026-12-05T12:00:00Z"}"#);
        let mut restarted = parse_seen(&saved).unwrap();
        assert!(!deliver_one(&items, &mut restarted, now(), |_| panic!(
            "already delivered"
        )));
        assert!(parse_seen(br#"{"../invalid":"2026-12-05T12:00:00Z"}"#).is_err());
    }

    #[test]
    fn seen_state_replaces_the_file_and_retains_previous_announcements() {
        let directory = std::env::temp_dir().join(format!(
            "ugd-announcements-{}-{}",
            std::process::id(),
            OffsetDateTime::now_utc().unix_timestamp_nanos()
        ));
        fs::create_dir(&directory).unwrap();
        let path = directory.join("announcement-state.json");
        let mut seen = load_seen(&path).unwrap();
        seen.insert("first".into(), "2026-12-05T10:00:00Z".into());
        save_seen(&path, &seen).unwrap();
        seen.insert("second".into(), "2026-12-05T12:00:00Z".into());
        save_seen(&path, &seen).unwrap();
        assert_eq!(load_seen(&path).unwrap(), seen);
        assert!(!path.with_extension("json.tmp").exists());
        fs::remove_file(path).unwrap();
        fs::remove_dir(directory).unwrap();
    }

    #[test]
    fn history_uses_the_last_good_snapshot_when_refresh_fails() {
        tauri::async_runtime::block_on(async {
            let news = ProjectNews::default();
            assert!(news.snapshot(async { Err(FETCH_ERROR) }).await.is_err());
            let items = parse_items(vec![item("first", "2026-12-05T12:00:00Z")]).unwrap();
            assert!(!news.snapshot(async { Ok(items) }).await.unwrap().stale);
            assert!(
                !news
                    .snapshot(async { panic!("reuse the fresh cache") })
                    .await
                    .unwrap()
                    .stale
            );
            news.cached.lock().await.as_mut().unwrap().expires_at = Instant::now();
            let stale = news.snapshot(async { Err(FETCH_ERROR) }).await.unwrap();
            assert!(stale.stale);
            assert_eq!(stale.items[0].id, "first");
            let empty = news.snapshot(async { Ok(vec![]) }).await.unwrap();
            assert!(!empty.stale);
            assert!(empty.items.is_empty());
        });
    }
}
