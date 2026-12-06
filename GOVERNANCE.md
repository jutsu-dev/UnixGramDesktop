# Управление проектом

UnixGram Desktop развивает сообщество UnixGram History. Владелец репозитория [jutsu-dev](https://github.com/jutsu-dev) сопровождает проект, принимает изменения и выпускает версии. [.github/CODEOWNERS](.github/CODEOWNERS)

Участники отправляют запросы на слияние в `main`. Их проверяет [Release quality](.github/workflows/release-quality.yml). Переход зависимости на новую основную версию сначала обсуждается в отдельной задаче. Условия вклада описаны в [CONTRIBUTING.md](CONTRIBUTING.md) и [LICENSE](LICENSE).

## Выпуски

Сопровождающий меняет номер версии, ставит тег `vX.Y.Z` на выпуск из `main` и публикует установщик с `SHA256SUMS.txt`. Исправления выходят для последней опубликованной версии. [Чек-лист выпуска](docs/RELEASE-CHECKLIST.md) · [История изменений](CHANGELOG.md) · [GitHub Releases](https://github.com/jutsu-dev/UnixGramDesktop/releases)

Сопровождающий также разбирает [сообщения об уязвимостях](SECURITY.md) и жалобы по [кодексу поведения](CODE_OF_CONDUCT.md).
