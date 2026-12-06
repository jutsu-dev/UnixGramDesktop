# Чек-лист выпуска

Отметьте в заметках о выпуске, какие проверки выполнены и какие остаются открыты.

## Версия

- [ ] Сверена версия в `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` и `CITATION.cff`.
- [ ] В [CHANGELOG.md](../CHANGELOG.md) добавлен раздел выпуска с датой. Подготовлены заметки `docs/releases/vX.Y.Z.md`.

## Автоматические проверки

- [ ] На коммите выпуска прошли веб-проверки, Rust, CSS тем, лицензии, Gitleaks и Trivy. [Release quality](../.github/workflows/release-quality.yml)
- [ ] `npm run audit:dependencies` прошёл до сборки установщика. Проверены зафиксированные зависимости npm и Rust по OSV, а также `npm audit`.
- [ ] Из этого коммита собран x64 NSIS. Задания `windows-installer-upgrade` использовали тот же артефакт и проверили режим обновления поверх 1.3.4 и обычный запуск установщика поверх 2.0.0.
- [ ] Список сторонних лицензий актуален по `node scripts/third-party-notices.mjs --check`.

Для локальной сборки используйте чистое рабочее дерево.

```powershell
npm ci --ignore-scripts
npm run tauri:build:windows
```

## Ручная проверка в Windows

- [ ] Чистая установка, первый запуск, вход на тестовом аккаунте, выход и повторный запуск. Проверены пароль, появление QR и подтверждение Telegram.
- [ ] Дополнительные аккаунты добавляются, переключаются и удаляются. UnixPlace открывается в профиле активного слота.
- [ ] Работают трей, счётчик, уведомления, горячие клавиши и Discord Rich Presence. Завершение через трей и удаление приложения остановили процесс.
- [ ] В отдельной Windows проверены показ объявления в трее, выключение новостей, тихие часы и установка подписанного обновления из настроек.
- [ ] Лента, профиль, сообщения, публикация и просмотр подарков работают. Покупки для проверки не выполняются.
- [ ] Внешняя ссылка требует подтверждения перед открытием в системном браузере.
- [ ] Настройки проверены клавиатурой, NVDA и axe. Открытых нарушений уровней `critical` и `serious` нет.

## Артефакты

- [ ] Установщик из `src-tauri\target\release\bundle\nsis` подготовлен под именем `UnixGram-Desktop-X.Y.Z-x64-setup.exe`.
- [ ] В `SHA256SUMS.txt` записаны SHA-256 подготовленного файла и его имя. Сумма сверена после копирования.
- [ ] Подпись Tauri содержит номер выпуска. Скрипт подготовки проверил подпись файла и сформировал `latest.json` с адресом этого установщика.

Для доставки обновлений подпишите готовый NSIS. Сначала примените Windows Authenticode, если используете его. Передайте путь к приватному ключу и пароль через `TAURI_SIGNING_PRIVATE_KEY_PATH` и `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` только процессу подписания. Приватный ключ хранится вне репозитория.

```powershell
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
$installer = "src-tauri/target/release/bundle/nsis/UnixGram Desktop_${version}_x64-setup.exe"
node node_modules/@tauri-apps/cli/tauri.js signer sign --app-version $version $installer
New-Item -ItemType Directory -Force artifacts | Out-Null
node scripts/stage-release-update.mjs $installer "artifacts/release-v$version"
```

### SBOM

Сформируйте CycloneDX на коммите выпуска после `npm ci --ignore-scripts`.

```powershell
trivy fs --format cyclonedx --output artifacts\sbom.cdx.json .
```

## Публикация

- [ ] Тег `vX.Y.Z` указывает на проверенный коммит. В черновик GitHub Release приложены установщик, `.sig`, `latest.json`, `SHA256SUMS.txt` и SBOM. После публикации стабильный релиз отмечен как latest.
- [ ] Заметки выпуска содержат результаты проверок, статус цифровой подписи и информацию о том, что клиент неофициальный. Ссылки работают со страницы релиза.

Для пометки «стабильный» нужны ручная проверка с тестовым аккаунтом и доверенная цифровая подпись установщика и приложения, проверенная через `signtool verify /pa /v`.

Переход с 2.0.0 на 2.1.0 выполняется запуском установщика. Кнопка в 2.1.0 устанавливает следующие подписанные выпуски.
