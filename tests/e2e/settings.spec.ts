import { expect, test, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

function selectSection(page: Page, name: string) {
  return page.getByRole('navigation', { name: 'Разделы настроек' })
    .getByRole('button', { name, exact: true })
    .click()
}

test('settings categories expose appearance, chat, window and system controls', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Настройки', exact: true })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: 'Liquid Glass', exact: true })).toBeVisible()
  await page.getByText('Дополнительные темы', { exact: true }).click()
  await expect(page.getByRole('radio')).toHaveCount(13)
  for (const name of ['UnixGram', 'Midnight', 'Lucifer', 'by basaltes', 'Soft Honey']) {
    await expect(page.getByRole('radio', { name, exact: true })).toBeVisible()
  }

  await selectSection(page, 'Чаты')
  await expect(page.getByRole('checkbox', { name: 'Компактный текст', exact: true })).toBeVisible()

  await selectSection(page, 'Окно и устройства')
  await expect(page.getByRole('checkbox', { name: 'Полный экран', exact: true })).toBeVisible()
  await expect(page.getByRole('slider', { name: /^Масштаб/ })).toBeVisible()

  await selectSection(page, 'Уведомления')
  for (const name of ['Счётчик в трее', 'Уведомления Windows', 'Переподключаться при обрыве']) {
    await expect(page.getByRole('checkbox', { name, exact: true })).toBeChecked()
  }

  await selectSection(page, 'Горячие клавиши')
  await expect(page.getByRole('checkbox', { name: 'Глобальные сочетания', exact: true })).toBeChecked()
  const shortcuts = page.getByLabel('Сочетания клавиш')
  const focusShortcut = shortcuts.getByRole('textbox', { name: 'Сочетание: Открыть UnixGram', exact: true })
  const resetShortcut = shortcuts.getByRole('button', { name: 'Сбросить сочетание: Открыть UnixGram', exact: true })
  await expect(focusShortcut).toHaveValue('Ctrl+Shift+1')
  await expect(shortcuts.getByRole('textbox', { name: 'Сочетание: UnixPlace', exact: true })).toHaveValue('Ctrl+Shift+3')
  await expect(shortcuts.getByRole('textbox', { name: 'Сочетание: Настройки', exact: true })).toHaveValue('Ctrl+Shift+4')
  await expect(page.getByText(/Ctrl \+ Alt \+ U\/M\/G\/S/)).toBeVisible()
  await focusShortcut.press('Control+Shift+4')
  await expect(page.getByText(/Это сочетание уже назначено/)).toBeVisible()
  await expect(focusShortcut).toHaveValue('Ctrl+Shift+1')
  await focusShortcut.press('Control+Alt+y')
  await expect(focusShortcut).toHaveValue('Ctrl+Alt+Y')
  await resetShortcut.click()
  await expect(focusShortcut).toHaveValue('Ctrl+Shift+1')

  await selectSection(page, 'Приватность')
  await expect(page.getByRole('heading', { name: 'Центр безопасности', exact: true })).toBeVisible()
  await expect(page.getByText('Разрешённые сайты', { exact: true })).toBeVisible()
})

test('account settings expose the primary reset and the creator profile link', async ({ page }) => {
  await page.goto('/')
  await selectSection(page, 'Аккаунты')
  await expect(page.getByText('До трёх аккаунтов', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: 'Сменить основной аккаунт', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Читать @basaltes', exact: true })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Добавить', exact: true })).toBeDisabled()
  await expect(page.getByText('cookie и пароли не записываются', { exact: false })).toHaveCount(1)
})

test('browser preview exposes one save footer with reversible local edits and no serious accessibility violations', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')

  const footer = page.locator('footer')
  const preview = page.getByRole('button', { name: 'Предпросмотр', exact: true })
  const cancel = footer.getByRole('button', { name: 'Отменить', exact: true })
  const status = footer.getByRole('status')
  const glass = page.getByRole('checkbox', { name: 'Liquid Glass', exact: true })
  await expect(preview).toHaveCount(1)
  await expect(footer.getByRole('button', { name: 'Предпросмотр', exact: true })).toBeDisabled()
  await expect(cancel).not.toBeVisible()
  await expect(status).toBeEmpty()

  await glass.press('Space')
  await expect(glass).toBeChecked()
  await expect(status).toContainText('Есть несохранённые изменения')
  await expect(preview).toBeDisabled()

  const result = await new AxeBuilder({ page }).analyze()
  const serious = result.violations.filter(({ impact }) => impact === 'critical' || impact === 'serious')
  expect(serious, `standalone settings: ${serious.map(({ id }) => id).join(', ')}`).toEqual([])

  await cancel.click()
  await expect(glass).not.toBeChecked()
  await expect(cancel).not.toBeVisible()
  await expect(status).toBeEmpty()
  expect(pageErrors).toEqual([])
})

test('settings content scrolls with the keyboard while the footer remains accessible', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 360 })
  await page.goto('/')
  const footer = page.locator('footer').getByRole('button', { name: 'Предпросмотр', exact: true })
  const scroller = page.locator('.settings-content')
  const heading = page.getByRole('heading', { name: 'Оформление', exact: true })
  await expect(footer).toBeInViewport()
  await page.getByText('Дополнительные темы', { exact: true }).click()
  await heading.focus()
  const before = await scroller.evaluate(element => ({
    top: element.scrollTop, scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
  }))
  expect(before.scrollHeight).toBeGreaterThan(before.clientHeight)

  await page.keyboard.press('End')

  await expect.poll(() => scroller.evaluate(element => element.scrollTop)).toBeGreaterThan(before.top)
  await expect(footer).toBeInViewport()
})
