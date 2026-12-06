import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { DEFAULT_PREFERENCES } from '../../src/shared/ipc/defaults'
import type { DesktopUpdate, DesktopUpdateProgress, Preferences, ProjectNews } from '../../src/shared/ipc/types'

type MockOptions = {
  checks?: (DesktopUpdate | null | string)[]
  installs?: (string | null)[]
  news?: (ProjectNews | string)[]
  windowsNotifications?: boolean
  holdInstall?: boolean
}

type MockState = {
  checked: number
  installed: string[]
  savedNews: boolean[]
  newsRequests: number
  emitOpenUpdates: () => void
  reportProgress: (progress: DesktopUpdateProgress) => void
  finishInstall: () => void
}

declare global {
  interface Window { updatesMock: MockState }
}

async function mockDesktop(page: Page, options: MockOptions = {}) {
  await page.addInitScript(({ preferences, options }) => {
    let activePrefs = { ...preferences, windowsNotifications: options.windowsNotifications ?? true }
    let callbackId = 0
    let listenerId = 0
    let finishInstall = () => {}
    const callbacks = new Map<number, (event: unknown) => void>()
    const listeners = new Map<number, { event: string; handler: number }>()
    const installGate = new Promise<void>(resolve => { finishInstall = resolve })
    function emit(event: string, payload: unknown) {
      for (const [id, listener] of listeners) {
        if (listener.event === event) callbacks.get(listener.handler)?.({ id, event, payload })
      }
    }

    const state: MockState = {
      checked: 0,
      installed: [],
      savedNews: [],
      newsRequests: 0,
      emitOpenUpdates: () => emit('desktop-open-updates', null),
      reportProgress: (progress) => emit('desktop-update-progress', progress),
      finishInstall,
    }

    Object.assign(window, {
      isTauri: true,
      updatesMock: state,
      __TAURI_EVENT_PLUGIN_INTERNALS__: {
        unregisterListener: (_event: string, id: number) => listeners.delete(id),
      },
      __TAURI_INTERNALS__: {
        transformCallback(callback: (event: unknown) => void) {
          callbacks.set(++callbackId, callback)
          return callbackId
        },
        async invoke(command: string, args: {
          preferences: Preferences; expectedVersion: string; handler: number; event: string; eventId: number
          target: { kind: string; label: string }
        }) {
          switch (command) {
            case 'plugin:event|listen':
              if (args.target.kind !== 'WebviewWindow' || args.target.label !== 'settings') {
                throw new Error('Expected the settings WebView target.')
              }
              listeners.set(++listenerId, { event: args.event, handler: args.handler })
              return listenerId
            case 'plugin:event|unlisten':
              listeners.delete(args.eventId)
              return
            case 'desktop_preferences': return activePrefs
            case 'desktop_save_preferences':
              activePrefs = args.preferences
              state.savedNews.push(activePrefs.newsEnabled)
              return activePrefs
            case 'desktop_security_status': return { version: '2.1.0' }
            case 'desktop_check_update': {
              const next = options.checks?.[state.checked++] ?? null
              if (typeof next === 'string') throw next
              return next
            }
            case 'desktop_install_update': {
              const next = options.installs?.[state.installed.length]
              state.installed.push(args.expectedVersion)
              if (options.holdInstall) await installGate
              if (next) throw next
              return
            }
            case 'desktop_project_news': {
              const next = options.news?.[state.newsRequests++] ?? { items: [], stale: false }
              if (typeof next === 'string') throw next
              return next
            }
            default: throw new Error('Unexpected mocked IPC command: ' + command)
          }
        },
      },
    })
  }, { preferences: DEFAULT_PREFERENCES, options })
}

const available = { currentVersion: '2.1.0', version: '2.1.1' }

test('browser preview can open Updates and News and never runs updater or news I/O', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 760 })
  const unexpectedRequests: string[] = []
  await page.route(url => url.origin !== 'http://127.0.0.1:5187', async route => {
    unexpectedRequests.push(new URL(route.request().url()).hostname)
    await route.abort()
  })
  await page.goto('/index.html?section=updates', { waitUntil: 'domcontentloaded' })
  await expect(page.getByRole('heading', { name: 'Обновления и новости' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Проверить обновления' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Обновить новости' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Установить обновление' })).toHaveCount(0)
  await expect(page.getByRole('checkbox', { name: 'Уведомления о новостях' })).toBeChecked()
  const overflow = await page.locator('.settings-content').evaluate(element => element.scrollWidth > element.clientWidth)
  expect(overflow).toBe(false)
  const { violations } = await new AxeBuilder({ page }).include('.settings-page').analyze()
  expect(violations.filter(({ impact }) => impact === 'critical' || impact === 'serious')).toEqual([])
  expect(unexpectedRequests).toEqual([])
})

test('tray event opens the updates pane and Ctrl+K moves focus to the check control', async ({ page }) => {
  await mockDesktop(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Оформление', exact: true })).toBeVisible()
  await expect.poll(async () => page.evaluate(() => {
    window.updatesMock.emitOpenUpdates()
    return document.getElementById('settings-page-title')?.textContent
  })).toBe('Обновления и новости')
  await expect(page.getByRole('heading', { name: 'Обновления и новости' })).toBeFocused()

  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: 'Поиск и команды' })
  await dialog.getByRole('searchbox').fill('проверить обновления')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Проверить обновления' })).toBeFocused()
})

test('shows check errors, no update, and then a candidate that needs confirmation and a saved draft', async ({ page }) => {
  await mockDesktop(page, { checks: ['Сервер выпуска недоступен.', null, available], holdInstall: true })
  await page.goto('/?section=updates')
  const check = page.getByRole('button', { name: 'Проверить обновления' })
  const status = page.getByRole('status', { name: 'Состояние обновления' })
  const news = page.getByRole('checkbox', { name: 'Уведомления о новостях' })
  const install = page.getByRole('button', { name: 'Установить обновление' })
  await expect(page.getByText('2.1.0', { exact: true })).toBeVisible()

  await check.click()
  await expect(status).toHaveText('Проверка обновлений не удалась.')
  await expect(page.getByText('Сервер выпуска недоступен.')).toBeVisible()
  await check.click()
  await expect(status).toHaveText('Новых версий нет.')
  await check.click()
  await expect(status).toHaveText('Доступна версия 2.1.1.')
  await news.uncheck()
  await expect(install).toBeDisabled()
  await expect(page.getByText('Есть несохранённые изменения')).toBeVisible()
  await page.getByRole('button', { name: 'Применить' }).click()
  await expect.poll(() => page.evaluate(() => window.updatesMock.savedNews)).toEqual([false])

  await install.click()
  const confirm = page.getByRole('dialog', { name: 'Установить версию 2.1.1?' })
  await expect(confirm.getByRole('button', { name: 'Отменить' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirm).not.toBeVisible()
  await expect(install).toBeFocused()
  expect(await page.evaluate(() => window.updatesMock.installed)).toEqual([])

  await install.click()
  await confirm.getByRole('button', { name: 'Подтвердить установку' }).click()
  await expect(confirm.getByRole('status')).toHaveText('Загружаем и проверяем обновление…')
  const progress = confirm.getByRole('progressbar', { name: 'Загрузка обновления' })
  await expect(progress).not.toHaveAttribute('value', /./)
  await page.evaluate(() => window.updatesMock.reportProgress({ downloadedBytes: 2_500_000, totalBytes: null }))
  await expect(progress).toHaveAttribute('aria-valuetext', 'Получено 2,5 МБ')
  await page.evaluate(() => window.updatesMock.reportProgress({ downloadedBytes: 3_000_000, totalBytes: 10_000_000 }))
  await expect(progress).toHaveAttribute('value', '30')
  await page.evaluate(() => window.updatesMock.reportProgress({ downloadedBytes: 1_000_000, totalBytes: null }))
  await expect(progress).toHaveAttribute('value', '30')
  await page.evaluate(() => window.updatesMock.reportProgress({ downloadedBytes: 11_000_000, totalBytes: 10_000_000 }))
  await expect(progress).toHaveAttribute('value', '100')
  await expect(confirm.getByRole('status')).toHaveText('Проверяем подпись обновления…')
  await page.keyboard.press('Escape')
  await expect(confirm).toBeVisible()
  await page.evaluate(() => window.updatesMock.finishInstall())
  await expect(status).toContainText('Установщик запущен.')
  expect(await page.evaluate(() => window.updatesMock.installed)).toEqual(['2.1.1'])
})

test('install failure prompts a new check and keeps update status across sections', async ({ page }) => {
  await mockDesktop(page, {
    checks: [available, { ...available, version: '2.1.2' }],
    installs: ['Версия обновления изменилась.'],
  })
  await page.goto('/?section=updates')
  await page.getByRole('button', { name: 'Проверить обновления' }).click()
  await page.getByRole('button', { name: 'Установить обновление' }).click()
  await page.getByRole('button', { name: 'Подтвердить установку' }).click()
  await expect(page.getByText('Версия обновления изменилась.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Установить обновление' })).toHaveCount(0)
  const sections = page.getByRole('navigation', { name: 'Разделы настроек' })
  await sections.getByRole('button', { name: 'Чаты' }).click()
  await sections.getByRole('button', { name: 'Обновления и новости' }).click()
  await expect(page.getByText('Версия обновления изменилась.')).toBeVisible()
  await page.getByRole('button', { name: 'Проверить обновления' }).click()
  await expect(page.getByText('Доступна версия 2.1.2.')).toBeVisible()
})

test('news refresh is independent of notification preferences and renders cached content as text', async ({ page }) => {
  const items = [{
    id: 'release-2.1',
    publishedAt: '2026-12-06T00:00:00Z',
    title: 'Выпуск 2.1',
    body: '<img src="https://example.invalid/fixture">\nНовые настройки.',
  }]
  await mockDesktop(page, {
    windowsNotifications: false,
    news: ['Источник новостей недоступен.', { items, stale: true }, { items: [], stale: false }],
  })
  await page.goto('/?section=updates')
  const refresh = page.getByRole('button', { name: 'Обновить новости' })
  const status = page.getByRole('status', { name: 'Состояние загрузки новостей' })
  const news = page.getByRole('list', { name: 'Объявления UnixGram Desktop' })
  await expect(page.getByText('Для доставки включите уведомления Windows.')).toBeVisible()
  await page.getByRole('checkbox', { name: 'Уведомления о новостях' }).uncheck()
  await refresh.click()
  await expect(page.getByText('Источник новостей недоступен.')).toBeVisible()
  await refresh.click()
  await expect(status).toHaveText('Свежие новости недоступны. Показана сохранённая копия.')
  await expect(news.getByRole('heading', { name: 'Выпуск 2.1' })).toBeVisible()
  await expect(news.locator('time')).toHaveAttribute('datetime', items[0].publishedAt)
  await expect(news).toContainText('<img src="https://example.invalid/fixture">')
  await expect(news.locator('img')).toHaveCount(0)
  await refresh.click()
  await expect(status).toHaveText('Пока нет объявлений.')
  await expect(news).toHaveCount(0)
  expect(await page.evaluate(() => window.updatesMock.newsRequests)).toBe(3)
})
