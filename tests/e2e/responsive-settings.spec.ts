import { expect, test } from '@playwright/test'

test('additional themes and reading preferences can be selected in preview', async ({ page }) => {
  await page.goto('/')
  await page.getByText('Дополнительные темы', { exact: true }).click()
  await expect(page.getByRole('radio')).toHaveCount(13)
  for (const name of ['Ocean', 'Rose', 'Forest', 'Mexican Pink']) {
    const theme = page.getByRole('radio', { name, exact: true })
    await theme.press('Space')
    await expect(theme).toBeChecked()
    await expect(page.getByRole('radio', { checked: true })).toHaveCount(1)
  }

  const categories = page.getByRole('navigation', { name: 'Разделы настроек' })
  await categories.getByRole('button', { name: 'Чаты', exact: true }).click()
  for (const name of ['Плавная прокрутка', 'Подчёркивать ссылки']) {
    const control = page.getByRole('checkbox', { name, exact: true })
    await control.press('Space')
    await expect(control).toBeChecked()
    await control.press('Space')
    await expect(control).not.toBeChecked()
  }
  await categories.getByRole('button', { name: 'Discord', exact: true }).click()
  const presence = page.getByRole('checkbox', { name: 'Показывать в Discord', exact: true })
  await expect(presence).not.toBeChecked()
  await presence.press('Space')
  await expect(presence).toBeChecked()
})

for (const [width, height] of [[360, 480], [640, 360], [768, 512], [1024, 768], [1920, 1080], [2560, 1440]]) {
  test(`settings remain usable at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    await page.goto('/')
    const app = page.locator('.settings-app')
    const footer = page.locator('footer').getByRole('button', { name: 'Предпросмотр', exact: true })
    const search = page.getByRole('button', { name: /Поиск и команды/ })
    await expect(search).toBeInViewport()
    await expect(footer).toBeInViewport()
    await expect(footer).toBeDisabled()

    const theme = app.getByRole('radio', { name: 'Light', exact: true })
    await theme.press('Space')
    await expect(theme).toBeChecked()

    for (const [viewportWidth, viewportHeight] of [[width, height], [400, 320]]) {
      await page.setViewportSize({ width: viewportWidth, height: viewportHeight })
      const overflow = await app.evaluate(element => ({
        app: element.scrollWidth - element.clientWidth,
        document: document.documentElement.scrollWidth - innerWidth,
      }))
      expect(overflow.app).toBeLessThanOrEqual(1)
      expect(overflow.document).toBeLessThanOrEqual(1)
      await expect(search).toBeInViewport()
      await expect(footer).toBeInViewport()
    }
  })
}

for (const mode of ['normal', 'system', 'client'] as const) {
  test(`settings motion: ${mode}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: mode === 'system' ? 'reduce' : 'no-preference' })
    await page.goto('/')
    if (mode === 'client') {
      const categories = page.getByRole('navigation', { name: 'Разделы настроек' })
      await categories.getByRole('button', { name: 'Чаты', exact: true }).click()
      await page.getByRole('checkbox', { name: 'Меньше анимаций', exact: true }).press('Space')
      await categories.getByRole('button', { name: 'Оформление', exact: true }).click()
    }

    const theme = page.getByRole('radio', { name: 'Light', exact: true })
    await theme.press('Space')
    await expect(theme).toBeChecked()
    const longestTransition = await theme.evaluate(element => {
      const card = element.closest('label')!
      return Math.max(...getComputedStyle(card).transitionDuration.split(',').map(duration => parseFloat(duration)))
    })
    expect(longestTransition).toBeLessThanOrEqual(mode === 'normal' ? 0.25 : 0.001)
    if (mode === 'normal') expect(longestTransition).toBeGreaterThan(0)
  })
}
