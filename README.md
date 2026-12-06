# UnixGram Desktop

Неофициальный клиент [UnixGram](https://unixgram.com/) и UnixPlace для Windows от сообщества [UnixGram History](https://t.me/unixgramhistory).

[**Скачать 2.0.0 для Windows x64**](https://github.com/jutsu-dev/UnixGramDesktop/releases/download/v2.0.0/UnixGram-Desktop-2.0.0-x64-setup.exe) · [Что нового](docs/releases/v2.0.0.md) · [Сборка](#сборка-из-исходного-кода)

```toml
[unixgram.desktop]
version  = "2.0.0"
platform = "Windows 10 / 11 · x64"
runtime  = ["Tauri", "Rust", "WebView2"]

[settings]
profiles     = 3
main_themes  = ["Light", "Black"]
liquid_glass = "optional"
```

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/settings-light-2.0.0.png">
  <img src="docs/images/settings-black-2.0.0.png" alt="Настройки UnixGram Desktop 2.0. Слева разделы, справа темы и предпросмотр чата.">
</picture>

## Установка

2.0.0 доступна как предварительная версия. Установщик работает для текущего пользователя и не имеет цифровой подписи. Скачайте его и `SHA256SUMS.txt` со [страницы выпуска](https://github.com/jutsu-dev/UnixGramDesktop/releases/tag/v2.0.0). Сверьте SHA‑256 перед запуском. [Инструкция для Windows](docs/INSTALL-WINDOWS.md)

```powershell
Get-FileHash .\UnixGram-Desktop-2.0.0-x64-setup.exe -Algorithm SHA256
```

## Сборка из исходного кода

Нужны Node.js 22, Rust с MSVC, Visual Studio Build Tools с компонентами C++ и WebView2 Runtime.

```powershell
git clone https://github.com/jutsu-dev/UnixGramDesktop.git
cd UnixGramDesktop
npm ci --ignore-scripts
npm run tauri:build:windows
```

Готовый NSIS находится в `src-tauri/target/release/bundle/nsis`. Для разработки используйте `npm run tauri:dev`. [Проверки перед отправкой изменений](CONTRIBUTING.md)

## Документация

[Архитектура](docs/ARCHITECTURE.md) · [История версий](CHANGELOG.md) · [Ошибки и предложения](https://github.com/jutsu-dev/UnixGramDesktop/issues/new/choose) · [Конфиденциальность](PRIVACY.md) · [Безопасность](SECURITY.md)

Код распространяется по [MIT](LICENSE), документация и собственная графика по [CC BY 4.0](LICENSES/CC-BY-4.0.txt). [Лицензии зависимостей и права на изображения](docs/LICENSING.md)
