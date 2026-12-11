//! Stable Windows updates distributed by the project's GitHub releases.

use std::time::{Duration, Instant};

use reqwest::{Client, StatusCode, Url, redirect};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, EventTarget, State, async_runtime::Mutex as AsyncMutex};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::config::SETTINGS_WINDOW_LABEL;

const RELEASES: &str = "/jutsu-dev/UnixGramDesktop/releases/";
const RELEASE_CDN: &str = "/github-production-release-asset/1343150734/";
const MANIFEST: &str =
    "https://github.com/jutsu-dev/UnixGramDesktop/releases/latest/download/latest.json";
const MANIFEST_MAX_BYTES: usize = 64 * 1024;
const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(180);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);
const PROGRESS_EVENT: &str = "desktop-update-progress";
const CHECK_FAILED: &str = "Не удалось проверить обновления. Попробуйте ещё раз.";
const INVALID_RELEASE: &str = "Данные об обновлении не прошли проверку.";
const RELEASE_CHANGED: &str = "Доступное обновление изменилось. Проверьте обновления ещё раз.";

#[derive(Default)]
pub(crate) struct InstallGate(AsyncMutex<()>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UpdateVersion {
    current_version: String,
    version: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
}

#[derive(Default)]
struct ProgressTracker {
    snapshot: DownloadProgress,
    last_reported: Option<Instant>,
}

impl ProgressTracker {
    fn record(
        &mut self,
        size: usize,
        total: Option<u64>,
        now: Instant,
    ) -> Option<DownloadProgress> {
        self.snapshot.downloaded_bytes = self.snapshot.downloaded_bytes.saturating_add(size as u64);
        self.snapshot.total_bytes = total;
        if self
            .last_reported
            .is_some_and(|last| now.duration_since(last) < PROGRESS_INTERVAL)
        {
            return None;
        }
        self.last_reported = Some(now);
        Some(self.snapshot)
    }
}

fn emit_progress(app: &AppHandle, snapshot: DownloadProgress) {
    let _ = app.emit_to(
        EventTarget::webview_window(SETTINGS_WINDOW_LABEL),
        PROGRESS_EVENT,
        snapshot,
    );
}

fn trusted_release_redirect(url: &Url) -> bool {
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return false;
    }

    match url.host_str() {
        Some("github.com") => {
            url.query().is_none()
                && url
                    .path()
                    .strip_prefix(RELEASES)
                    .is_some_and(|path| path.starts_with("download/v"))
        }
        Some("release-assets.githubusercontent.com") => url.path().starts_with(RELEASE_CDN),
        _ => false,
    }
}

fn release_redirect_policy() -> redirect::Policy {
    redirect::Policy::custom(|attempt| {
        if attempt.previous().len() < 5 && trusted_release_redirect(attempt.url()) {
            attempt.follow()
        } else {
            attempt.error("unexpected release redirect")
        }
    })
}

fn stable_version(version: &str) -> bool {
    semver::Version::parse(version)
        .is_ok_and(|version| version.pre.is_empty() && version.build.is_empty())
}

fn official_installer(version: &str, url: &Url) -> bool {
    stable_version(version)
        && url.as_str()
            == format!(
                "https://github.com{RELEASES}download/v{version}/UnixGram-Desktop-{version}-x64-setup.exe"
            )
}

async fn read_manifest(mut response: reqwest::Response) -> Result<Option<Value>, &'static str> {
    match response.status() {
        StatusCode::NOT_FOUND => return Ok(None),
        StatusCode::OK => (),
        _ => return Err(CHECK_FAILED),
    }
    if response
        .content_length()
        .is_some_and(|size| size > MANIFEST_MAX_BYTES as u64)
    {
        return Err(INVALID_RELEASE);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| CHECK_FAILED)? {
        if chunk.len() > MANIFEST_MAX_BYTES - body.len() {
            return Err(INVALID_RELEASE);
        }
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body)
        .map(Some)
        .map_err(|_| INVALID_RELEASE)
}

async fn fetch_update(app: &AppHandle) -> Result<Option<Update>, &'static str> {
    if !cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        return Ok(None);
    }

    let response = Client::builder()
        .timeout(CHECK_TIMEOUT)
        .redirect(release_redirect_policy())
        .build()
        .map_err(|_| CHECK_FAILED)?
        .get(MANIFEST)
        .send()
        .await
        .map_err(|_| CHECK_FAILED)?;
    let Some(manifest) = read_manifest(response).await? else {
        return Ok(None);
    };

    let exit_app = app.clone();
    let updater = app
        .updater_builder()
        .endpoints(vec![MANIFEST.parse().map_err(|_| CHECK_FAILED)?])
        .map_err(|_| CHECK_FAILED)?
        .timeout(DOWNLOAD_TIMEOUT)
        .configure_client(|client| client.redirect(release_redirect_policy()))
        .on_before_exit(move || crate::windows::save_window_layouts(&exit_app))
        .build()
        .map_err(|_| CHECK_FAILED)?;
    // The plugin validates the manifest and requires the signature's trusted comment
    // to bind the downloaded artifact to the version shown in Settings.
    let update = updater
        .restore_update(manifest)
        .map_err(|_| INVALID_RELEASE)?;
    if update.as_ref().is_some_and(|update| {
        !official_installer(&update.version, &update.download_url) || update.signature.is_empty()
    }) {
        return Err(INVALID_RELEASE);
    }
    Ok(update)
}

#[tauri::command]
pub(crate) async fn desktop_check_update(app: AppHandle) -> Result<Option<UpdateVersion>, String> {
    Ok(fetch_update(&app).await?.map(|update| UpdateVersion {
        current_version: update.current_version,
        version: update.version,
    }))
}

#[tauri::command]
pub(crate) async fn desktop_install_update(
    app: AppHandle,
    gate: State<'_, InstallGate>,
    expected_version: String,
) -> Result<(), String> {
    if !stable_version(&expected_version) {
        return Err(RELEASE_CHANGED.into());
    }
    let _install = gate
        .0
        .try_lock()
        .map_err(|_| "Установка обновления уже началась.")?;
    let update = fetch_update(&app)
        .await?
        .filter(|update| update.version == expected_version)
        .ok_or(RELEASE_CHANGED)?;
    let response = Client::builder()
        .timeout(DOWNLOAD_TIMEOUT)
        .redirect(release_redirect_policy())
        .build()
        .map_err(|_| DOWNLOAD_FAILED)?
        .get(update.download_url.clone())
        .send()
        .await
        .map_err(|_| DOWNLOAD_FAILED)?;
    let bytes = read_installer(response, INSTALLER_MAX_BYTES, |progress| {
        emit_progress(&app, progress)
    })
    .await?;
    // Tauri verifies both the bytes and signed version in Update::install.
    update
        .install(bytes)
        .map_err(|_| "Не удалось проверить подпись или запустить установщик.".into())
}

const INSTALLER_MAX_BYTES: usize = 64 * 1024 * 1024;
const DOWNLOAD_FAILED: &str = "Не удалось скачать установщик.";

async fn read_installer(
    mut response: reqwest::Response,
    limit: usize,
    mut report: impl FnMut(DownloadProgress),
) -> Result<Vec<u8>, &'static str> {
    let total = response.content_length();
    if response.status() != StatusCode::OK
        || total.is_some_and(|size| size == 0 || size > limit as u64)
    {
        return Err(INVALID_RELEASE);
    }
    let mut progress = ProgressTracker::default();
    report(progress.snapshot);
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| DOWNLOAD_FAILED)? {
        if chunk.len() > limit - bytes.len() {
            return Err(INVALID_RELEASE);
        }
        bytes.extend_from_slice(&chunk);
        if let Some(snapshot) = progress.record(chunk.len(), total, Instant::now()) {
            report(snapshot);
        }
    }
    if bytes.is_empty() {
        return Err(INVALID_RELEASE);
    }
    report(progress.snapshot);
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{Read, Write},
        net::TcpListener,
        thread,
    };

    #[test]
    fn only_the_official_version_specific_installer_is_accepted() {
        let official = "https://github.com/jutsu-dev/UnixGramDesktop/releases/download/v2.1.0/UnixGram-Desktop-2.1.0-x64-setup.exe";
        assert!(official_installer("2.1.0", &official.parse().unwrap()));
        assert!(!official_installer("2.1.1", &official.parse().unwrap()));
        for url in [
            official.replace("https:", "http:"),
            official.replace("jutsu-dev", "other"),
            official.replace("github.com", "user@github.com"),
            official.replace("github.com", "github.com:444"),
            official.replace("x64", "arm64"),
            format!("{official}?download=1"),
            format!("{official}#setup"),
        ] {
            assert!(!official_installer("2.1.0", &url.parse().unwrap()), "{url}");
        }
        for version in [
            "v2.1.0",
            "02.1.0",
            "2.1",
            "2.1.0-rc.1",
            "2.1.0+build",
            "2.1.0.0",
        ] {
            assert!(!stable_version(version), "{version}");
        }
    }

    #[test]
    fn redirects_stay_on_github_release_storage() {
        for accepted in [
            "https://github.com/jutsu-dev/UnixGramDesktop/releases/download/v2.1.0/latest.json",
            "https://release-assets.githubusercontent.com/github-production-release-asset/1343150734/abcd?token=abc",
        ] {
            assert!(
                trusted_release_redirect(&accepted.parse().unwrap()),
                "{accepted}"
            );
        }
        for rejected in [
            "https://github.com/other/UnixGramDesktop/releases/download/v2.1.0/latest.json",
            "https://github.com/jutsu-dev/UnixGramDesktop/issues/1",
            "http://release-assets.githubusercontent.com/github-production-release-asset/1343150734/abcd",
            "https://release-assets.githubusercontent.com/github-production-release-asset/42/abcd",
            "https://github.com.example/jutsu-dev/UnixGramDesktop/releases/download/v2.1.0/latest.json",
            "https://release-assets.githubusercontent.com/unexpected",
            "https://127.0.0.1/github-production-release-asset/42",
        ] {
            assert!(
                !trusted_release_redirect(&rejected.parse().unwrap()),
                "{rejected}"
            );
        }
    }

    #[test]
    fn download_progress_accumulates_bytes_and_throttles_streaming_events() {
        let start = Instant::now();
        let mut progress = ProgressTracker::default();
        assert_eq!(
            progress.record(10, None, start),
            Some(DownloadProgress {
                downloaded_bytes: 10,
                total_bytes: None
            })
        );
        assert_eq!(
            progress.record(20, None, start + Duration::from_millis(50)),
            None
        );
        assert_eq!(
            progress.record(30, Some(100), start + PROGRESS_INTERVAL),
            Some(DownloadProgress {
                downloaded_bytes: 60,
                total_bytes: Some(100)
            })
        );
        assert_eq!(
            progress.record(40, Some(100), start + Duration::from_millis(260)),
            None
        );
        assert_eq!(
            serde_json::to_value(progress.snapshot).unwrap(),
            serde_json::json!({"downloadedBytes": 100, "totalBytes": 100})
        );
        assert_eq!(
            serde_json::to_value(DownloadProgress::default()).unwrap(),
            serde_json::json!({"downloadedBytes": 0, "totalBytes": null})
        );
    }

    async fn local_response(response: Vec<u8>) -> reqwest::Response {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}", listener.local_addr().unwrap());
        thread::spawn(move || {
            let (mut connection, _) = listener.accept().unwrap();
            connection.set_read_timeout(Some(CHECK_TIMEOUT)).unwrap();
            let mut request = [0; 1024];
            let _ = connection.read(&mut request).unwrap();
            let _ = connection.write_all(&response);
        });
        Client::builder()
            .no_proxy()
            .timeout(CHECK_TIMEOUT)
            .build()
            .unwrap()
            .get(endpoint)
            .send()
            .await
            .unwrap()
    }

    async fn local_manifest(response: Vec<u8>) -> Result<Option<Value>, &'static str> {
        read_manifest(local_response(response).await).await
    }

    #[test]
    fn installer_limit_also_applies_without_content_length() {
        tauri::async_runtime::block_on(async {
            for response in [
            http_response("200 OK","12345"),
            http_response("200 OK",""),
            http_response("206 Partial Content","12"),
            b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\n123\r\n2\r\n45\r\n0\r\n\r\n".to_vec()
        ] {
            assert!(read_installer(local_response(response).await,4, |_| {}).await.is_err());
        }
            let response = local_response(http_response("200 OK", "1234")).await;
            assert_eq!(read_installer(response, 4, |_| {}).await.unwrap(), b"1234");
        });
    }

    fn http_response(status: &str, body: &str) -> Vec<u8> {
        format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len(),
        )
        .into_bytes()
    }

    #[test]
    fn manifest_read_distinguishes_unpublished_invalid_and_unavailable_releases() {
        tauri::async_runtime::block_on(async {
            let good = r#"{"version":"2.2.0","platforms":{}}"#;
            assert_eq!(
                local_manifest(http_response("200 OK", good))
                    .await
                    .unwrap()
                    .unwrap()["version"],
                "2.2.0"
            );
            assert_eq!(
                local_manifest(http_response("404 Not Found", "")).await,
                Ok(None)
            );
            assert_eq!(
                local_manifest(http_response("503 Service Unavailable", "")).await,
                Err(CHECK_FAILED)
            );
            assert_eq!(
                local_manifest(http_response("200 OK", "<html>")).await,
                Err(INVALID_RELEASE)
            );
            let oversized = " ".repeat(MANIFEST_MAX_BYTES + 1);
            assert_eq!(
                local_manifest(http_response("200 OK", &oversized)).await,
                Err(INVALID_RELEASE)
            );
            let chunked = format!(
                "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:X}\r\n{oversized}\r\n0\r\n\r\n",
                oversized.len()
            );
            assert_eq!(
                local_manifest(chunked.into_bytes()).await,
                Err(INVALID_RELEASE)
            );
        });
    }
}
