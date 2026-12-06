import { expect, test } from '@playwright/test'

const primary = ['Light', 'Black']
const additional = ['UnixGram', 'Midnight', 'Graphite', 'Aurora', 'Lucifer', 'by basaltes', 'Soft Honey', 'Ocean', 'Rose', 'Forest', 'Mexican Pink']

for (const name of [...primary, ...additional]) {
  test(`settings controls stay readable: ${name}`, async ({ page }) => {
    await page.goto('/')
    if (additional.includes(name)) await page.getByText('Дополнительные темы', { exact: true }).click()
    const radio = page.getByRole('radio', { name, exact: true })
    await radio.press('Space')
    await expect(radio).toBeChecked()
    await expect(radio).toBeFocused()
    if (name === 'Mexican Pink') await expect(page.getByText('в честь @cekc', { exact: true })).toBeVisible()

    await page.getByRole('navigation', { name: 'Разделы настроек' })
      .getByRole('button', { name: 'Аккаунты', exact: true })
      .click()
    const avatar = page.locator('.account-avatar')
    const contrast = await avatar.evaluate(element => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 1
      const context = canvas.getContext('2d')!
      const luminance = (color: string) => {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = color
        context.fillRect(0, 0, 1, 1)
        const [red, green, blue] = Array.from(context.getImageData(0, 0, 1, 1).data).map(channel => {
          const value = channel / 255
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
        })
        return red * 0.2126 + green * 0.7152 + blue * 0.0722
      }
      const style = getComputedStyle(element)
      const foreground = luminance(style.color)
      const background = luminance(style.backgroundColor)
      return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05)
    })
    expect(contrast).toBeGreaterThanOrEqual(4.5)
  })
}
