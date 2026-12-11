<p align="center"><img src="src-tauri/icons/128x128.png" width="72" alt=""></p>
<h1 align="center">UnixGram Desktop</h1>
<p align="center">Неофициальный клиент UnixGram для Windows от сообщества UnixGram History.</p>
<p align="center">
  <a href="https://github.com/jutsu-dev/UnixGramDesktop/releases/latest"><strong>Скачать для Windows x64</strong></a> ·
  <a href="#темы">Темы</a> ·
  <a href="#аккаунты">Аккаунты</a> ·
  <a href="https://github.com/jutsu-dev/UnixGramDesktop/releases">Все версии</a>
</p>

**[Попробовать 2.1](https://github.com/jutsu-dev/UnixGramDesktop/releases/tag/v2.1.0)** · Откройте в трее «Обновления и новости», чтобы прочитать объявления команды и установить следующую версию.

[![Окно настроек с Liquid Glass и открытым поиском команд](docs/images/settings-glass-2.0.0.png)](docs/images/settings-glass-2.0.0.png)

## Настройки и поиск

Откройте настройки и нажмите `Ctrl+K`, чтобы найти нужный раздел. Тему можно примерить на примере чата и сохранить, когда она понравится.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/settings-black-2.0.0.png">
  <img src="docs/images/showcase/themes-demo.gif" alt="Переключение тем и поиск команд в настройках UnixGram Desktop 2.0">
</picture>

## Темы

Light и Black всегда наверху списка. В дополнительных темах есть ещё 11 вариантов. Liquid Glass добавляет прозрачность панелям и меню. Его можно выключить в любой теме.

<table>
  <tr><th>Light</th><th>Black</th></tr>
  <tr>
    <td><a href="docs/images/settings-light-2.0.0.png"><img src="docs/images/settings-light-2.0.0.png" width="460" alt="Настройки и предпросмотр чата в теме Light"></a></td>
    <td><a href="docs/images/settings-black-2.0.0.png"><img src="docs/images/settings-black-2.0.0.png" width="460" alt="Настройки и предпросмотр чата в теме Black"></a></td>
  </tr>
</table>

## Аккаунты

Можно добавить до трёх аккаунтов. У каждого свой профиль и своя сессия. При переключении окна предыдущего аккаунта скрываются. UnixPlace открывается отдельно и использует профиль выбранного аккаунта.

[![Раздел управления аккаунтами](docs/images/showcase/accounts.png)](docs/images/showcase/accounts.png)

## Горячие клавиши и уведомления

Поменяйте сочетания для открытия чатов, UnixPlace и настроек. Счётчик непрочитанных остаётся в трее. Тихие часы отключают всплывающие уведомления в выбранное время. Статус Discord можно включить в настройках.

<table>
  <tr><th>Горячие клавиши</th><th>Уведомления</th></tr>
  <tr>
    <td><a href="docs/images/showcase/hotkeys.png"><img src="docs/images/showcase/hotkeys.png" width="460" alt="Назначения горячих клавиш"></a></td>
    <td><a href="docs/images/showcase/notifications.png"><img src="docs/images/showcase/notifications.png" width="460" alt="Настройки уведомлений и тихих часов"></a></td>
  </tr>
</table>

## Установка

Нужны Windows 10 или 11 x64 и WebView2 Runtime. Скачайте установщик со [страницы последнего выпуска](https://github.com/jutsu-dev/UnixGramDesktop/releases/latest). При обновлении сначала выйдите из старой версии через трей. [Установка и помощь со входом](docs/INSTALL-WINDOWS.md)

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

[UnixGram History](https://t.me/unixgramhistory) · [Сообщить об ошибке](https://github.com/jutsu-dev/UnixGramDesktop/issues/new/choose) · [История версий](CHANGELOG.md) · [Архитектура](docs/ARCHITECTURE.md) · [MIT](LICENSE)
