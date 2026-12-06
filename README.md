# UnixGram Desktop

Неофициальный клиент [UnixGram](https://unixgram.com/) для Windows. Сделано в [UnixGram History](https://t.me/unixgramhistory).

[**Скачать 2.0 для Windows x64**](https://github.com/jutsu-dev/UnixGramDesktop/releases/download/v2.0.0/UnixGram-Desktop-2.0.0-x64-setup.exe) · [Что нового](https://github.com/jutsu-dev/UnixGramDesktop/releases/tag/v2.0.0)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/settings-light-2.0.0.png">
  <img src="docs/images/settings-black-2.0.0.png" alt="Настройки UnixGram Desktop 2.0">
</picture>

До трёх аккаунтов, темы Light и Black, UnixPlace в своём окне. `Ctrl+K` открывает поиск в настройках.

[Установка](docs/INSTALL-WINDOWS.md) · [Сообщить об ошибке](https://github.com/jutsu-dev/UnixGramDesktop/issues/new/choose) · [MIT](LICENSE)

## Сборка из исходного кода

<details>
<summary>Команды для Windows</summary>

Нужны Node.js 22, Rust с MSVC, Visual Studio Build Tools с компонентами C++ и WebView2 Runtime.

```powershell
git clone https://github.com/jutsu-dev/UnixGramDesktop.git
cd UnixGramDesktop
npm ci --ignore-scripts
npm run tauri:build:windows
```

Установщик будет в `src-tauri/target/release/bundle/nsis`.

</details>
