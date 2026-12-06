import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const script = readFileSync(
  new URL('../../src-tauri/src/webview/telegram-login.js', import.meta.url),
  'utf8',
)
const origin = 'https://unixgram.com'
const telegramLink = 'https://t.me/unixgrampay_bot?start=login_fixture-123'

async function openFixture(page: Page, path = '/auth/login') {
  await page.addInitScript({
    content: `
      window.open = function () {
        const root = document.documentElement;
        root.dataset.ordinaryPopups = String(Number(root.dataset.ordinaryPopups || 0) + 1);
        return null;
      };
      ${script}
    `,
  })
  await page.route('https://unixgram.com/**', (route) => route.fulfill({
    contentType: 'text/html',
    body: `
      <button id="telegram">Sign in with Telegram</button>
      <button id="email">Sign in by email</button>
      <p role="status"></p>
      <script>
        window.fixtureLink = ${JSON.stringify(telegramLink)};
        window.openLoginPopup = () => {
          const link = window.open(window.fixtureLink, '_blank');
          if (link) link.opener = null;
          document.querySelector('[role=status]').textContent = link ? 'polling' : 'blocked';
        };
        for (const button of document.querySelectorAll('button')) {
          button.addEventListener('click', () => setTimeout(window.openLoginPopup, 0));
        }
      </script>
    `,
  }))
  const handoffs: string[] = []
  await page.route('https://t.me/**', (route) => {
    handoffs.push(route.request().url())
    return route.abort('aborted')
  })
  await page.goto(origin + path)
  return handoffs
}

test('Telegram login hands off through native navigation and allows the website to poll once', async ({ page }) => {
  const handoffs = await openFixture(page)
  await page.getByRole('button', { name: 'Sign in with Telegram' }).click()
  await expect(page.getByRole('status')).toHaveText('polling')
  await expect.poll(() => handoffs).toEqual([telegramLink])
  await expect(page).toHaveURL(origin + '/auth/login')

  await page.evaluate(() => document.getElementById('telegram')?.click())
  await expect(page.getByRole('status')).toHaveText('blocked')
  expect(handoffs).toEqual([telegramLink])
})

test('Telegram login requires a trusted click on the Telegram button', async ({ page }) => {
  const handoffs = await openFixture(page)
  await page.evaluate(() => document.getElementById('telegram')?.click())
  await expect(page.getByRole('status')).toHaveText('blocked')
  await page.getByRole('button', { name: 'Sign in by email' }).click()
  await expect(page.getByRole('status')).toHaveText('blocked')
  expect(handoffs).toEqual([])
  await expect(page.locator('html')).not.toHaveAttribute('data-ordinary-popups')
})

test('other bot links, lookalikes and non-login routes keep the normal popup policy', async ({ page }) => {
  const handoffs = await openFixture(page)
  const otherLinks = [
    'https://t.me/other_bot?start=login_fixture',
    'https://t.me.evil.invalid/unixgrampay_bot?start=login_fixture',
    'http://t.me/unixgrampay_bot?start=login_fixture',
    'https://t.me:444/unixgrampay_bot?start=login_fixture',
    'https://user@t.me/unixgrampay_bot?start=login_fixture',
    'https://t.me/unixgrampay_bot?start=other_fixture',
    'https://t.me/unixgrampay_bot?start=login_fixture&other=1',
    'https://t.me/unixgrampay_bot?start=login_fixture#other',
  ]
  for (const [index, link] of otherLinks.entries()) {
    await page.evaluate((value) => Reflect.set(window, 'fixtureLink', value), link)
    await page.getByRole('button', { name: 'Sign in with Telegram' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-ordinary-popups', String(index + 1))
  }
  await expect(page.getByRole('status')).toHaveText('blocked')
  expect(handoffs).toEqual([])

  await page.goto(origin + '/dashboard')
  await page.getByRole('button', { name: 'Sign in with Telegram' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-ordinary-popups', '1')
  expect(handoffs).toEqual([])
})
