import { expect, test } from '@playwright/test'
import { DEFAULT_PREFERENCES } from '../../src/shared/ipc/defaults'
import type { Preferences } from '../../src/shared/ipc/types'

type SettingsIpcTest = {
  finishLoad: () => void
  finishSave: () => void
  submitted: Preferences[]
}

test('settings open on Appearance with categories on the left', async ({ page }) => {
  await page.goto('/')

  const categories = page.getByRole('navigation', { name: 'Разделы настроек' })
  const appearance = categories.getByRole('button', { name: 'Оформление', exact: true })
  const heading = page.getByRole('heading', { name: 'Оформление', exact: true })
  await expect(appearance).toHaveAttribute('aria-current', 'page')
  await expect(heading).toBeVisible()

  const navigationRight = await categories.evaluate(element => element.getBoundingClientRect().right)
  const headingLeft = await heading.evaluate(element => element.getBoundingClientRect().left)
  expect(navigationRight).toBeLessThan(headingLeft)

  const accounts = categories.getByRole('button', { name: 'Аккаунты', exact: true })
  await accounts.click()
  await expect(accounts).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('#settings-page-title')).toHaveText('Аккаунты')
})

test('Ctrl+K filters commands and supports keyboard navigation', async ({ page }) => {
  await page.goto('/')
  const categories = page.getByRole('navigation', { name: 'Разделы настроек' })
  const accounts = categories.getByRole('button', { name: 'Аккаунты', exact: true })
  const appearance = categories.getByRole('button', { name: 'Оформление', exact: true })
  await accounts.click()
  await expect(accounts).toHaveAttribute('aria-current', 'page')

  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog', { name: 'Поиск и команды' })
  const search = palette.getByRole('searchbox')
  await expect(palette).toBeVisible()
  await expect(search).toBeFocused()
  await expect(palette.getByRole('button', { name: 'Аккаунты', exact: true })).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(palette).not.toBeVisible()
  await expect(categories.getByRole('button', { name: 'Чаты', exact: true })).toHaveAttribute('aria-current', 'page')

  await page.keyboard.press('Control+k')
  await search.fill('оформление')
  await expect(palette.getByRole('button', { name: 'Оформление', exact: true })).toBeVisible()
  await expect(palette.getByRole('button', { name: 'Аккаунты', exact: true })).not.toBeVisible()
  await page.keyboard.press('Enter')
  await expect(palette).not.toBeVisible()
  await expect(appearance).toHaveAttribute('aria-current', 'page')

  await appearance.focus()
  await page.keyboard.press('Control+k')
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(palette).not.toBeVisible()
  await expect(appearance).toBeFocused()
})

test('Light and Black update the preview and Liquid Glass is opt-in', async ({ page }) => {
  await page.goto('/')

  const settings = page.locator('.settings-app')
  const preview = page.getByRole('region', { name: 'Предпросмотр чата', exact: true })
  const light = page.getByRole('radio', { name: /\bLight\b/ })
  const black = page.getByRole('radio', { name: /\bBlack\b/ })
  const glass = page.getByRole('checkbox', { name: 'Liquid Glass', exact: true })
  await expect(preview).toBeVisible()
  await expect(glass).not.toBeChecked()
  await expect(settings).toHaveAttribute('data-glass', 'off')

  await light.press('Space')
  await expect(light).toBeChecked()
  await expect(black).not.toBeChecked()
  await expect(settings).toHaveAttribute('data-theme', 'light')
  await expect(preview).toHaveAttribute('data-theme', 'light')

  await black.press('Space')
  await expect(black).toBeChecked()
  await expect(light).not.toBeChecked()
  await expect(settings).toHaveAttribute('data-theme', 'oled')
  await expect(preview).toHaveAttribute('data-theme', 'oled')

  await glass.press('Space')
  await expect(glass).toBeChecked()
  await expect(settings).not.toHaveAttribute('data-glass', 'off')
  await glass.press('Space')
  await expect(settings).toHaveAttribute('data-glass', 'off')
})

test('additional themes are collapsed and can be selected', async ({ page }) => {
  await page.goto('/')

  const light = page.getByRole('radio', { name: /\bLight\b/ })
  await light.press('Space')
  const ocean = page.getByRole('radio', { name: /Ocean/ })
  await expect(ocean).not.toBeVisible()
  await page.getByText('Дополнительные темы', { exact: true }).click()
  await expect(ocean).toBeVisible()
  await ocean.press('Space')
  await expect(ocean).toBeChecked()
  await expect(page.locator('.settings-app')).toHaveAttribute('data-theme', 'ocean')
})

test('delayed desktop preference IPC preserves stored values and edits made while saving', async ({ page }) => {
  const stored: Preferences = {
    ...DEFAULT_PREFERENCES,
    theme: 'forest',
    discordPresence: false,
    quietHoursEnabled: true,
    quietHoursStart: '23:15',
    quietHoursEnd: '07:45',
    shortcutOverrides: { messages: 'Ctrl+Alt+Y' },
  }

  await page.addInitScript((preferences) => {
    let finishLoad!: () => void
    let finishSave!: () => void
    const loadGate = new Promise<void>(resolve => { finishLoad = resolve })
    const saveGate = new Promise<void>(resolve => { finishSave = resolve })
    const submitted: Preferences[] = []
    const settingsIpcTest: SettingsIpcTest = { finishLoad, finishSave, submitted }

    Object.assign(window, {
      isTauri: true,
      settingsIpcTest,
      __TAURI_INTERNALS__: {
        async invoke(command: string, args: { preferences: Preferences }) {
          if (command === 'desktop_preferences') {
            await loadGate
            return preferences
          }
          if (command === 'desktop_save_preferences') {
            submitted.push(args.preferences)
            await saveGate
            return args.preferences
          }
          if (command === 'desktop_security_status') return null
          throw new Error(`Unexpected IPC command: ${command}`)
        },
      },
    })
  }, stored)

  await page.goto('/')
  const settings = page.locator('.settings-app')
  const apply = page.getByRole('button', { name: 'Применить', exact: true })
  const glass = page.getByRole('checkbox', { name: 'Liquid Glass', exact: true })
  await glass.press('Space')
  await expect(glass).toBeChecked()
  await page.getByRole('button', { name: 'Горячие клавиши', exact: true }).click()
  await page.getByRole('textbox', { name: 'Сочетание: Открыть UnixGram' }).press('Control+Alt+J')
  await page.getByRole('button', { name: 'Оформление', exact: true }).click()
  await expect(apply).toBeDisabled()
  await page.evaluate(() => (window as Window & { settingsIpcTest: SettingsIpcTest }).settingsIpcTest.finishLoad())

  await expect(settings).toHaveAttribute('data-theme', 'forest')
  await expect(glass).toBeChecked()
  await expect(apply).toBeEnabled()
  await apply.click()
  await expect.poll(() => page.evaluate(() =>
    (window as Window & { settingsIpcTest: SettingsIpcTest }).settingsIpcTest.submitted,
  )).toEqual([{ ...stored, liquidGlass: true, shortcutOverrides: { ...stored.shortcutOverrides, focus: 'Ctrl+Alt+J' } }])
  await expect(apply).toBeDisabled()

  await page.getByRole('radio', { name: 'Light', exact: true }).press('Space')
  await page.evaluate(() => (window as Window & { settingsIpcTest: SettingsIpcTest }).settingsIpcTest.finishSave())
  await expect(settings).toHaveAttribute('data-theme', 'light')
  await expect(apply).toBeEnabled()
})
