# UnixGram Desktop

Неофициальный клиент [UnixGram](https://unixgram.com/) для Windows от сообщества [UnixGram History](https://t.me/unixgramhistory).

[Скачать последний выпуск](https://github.com/jutsu-dev/UnixGramDesktop/releases/latest)

![Окно UnixGram Desktop](docs/images/app-main.png)

## Возможности

- UnixGram и UnixPlace в отдельных окнах.
- До трёх аккаунтов с отдельными профилями WebView2.
- Темы, значок в трее, горячие клавиши и статус Discord.

Последний опубликованный выпуск — 1.3.4. Изменения 2.0 описаны в [журнале версий](CHANGELOG.md).

## Установка

Нужны Windows 10 или 11 x64 и WebView2 Runtime. На странице выпуска скачайте установщик и `SHA256SUMS.txt`. Сверьте SHA‑256 файла перед запуском. Установщик работает для текущего пользователя и не имеет цифровой подписи. [Инструкция для Windows](docs/INSTALL-WINDOWS.md)

## Сборка из исходного кода

Для сборки нужны Node.js 22, Rust с MSVC и Visual Studio Build Tools с компонентами C++.

```powershell
git clone https://github.com/jutsu-dev/UnixGramDesktop.git
cd UnixGramDesktop
npm ci --ignore-scripts
npm run tauri:build:windows
```

Установщик появится в `src-tauri/target/release/bundle/nsis`. Для разработки используйте `npm run tauri:dev`. [Проверки перед отправкой изменений](CONTRIBUTING.md)

## Поддержка

- [Ошибки и предложения](https://github.com/jutsu-dev/UnixGramDesktop/issues/new/choose)
- [Приватный отчёт об уязвимости](SECURITY.md)
- [Хранение сессий и настроек](PRIVACY.md)
- [Архитектура](docs/ARCHITECTURE.md)

Код распространяется по [MIT](LICENSE), документация и собственная графика по [CC BY 4.0](LICENSES/CC-BY-4.0.txt). [Лицензии зависимостей и права на изображения](docs/LICENSING.md)
