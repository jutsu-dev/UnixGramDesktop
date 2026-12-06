import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

const runtime = readFileSync(new URL('../../src-tauri/src/webview/desktop-runtime.js', import.meta.url), 'utf8')
const recovery = readFileSync(new URL('../../src-tauri/src/webview/recovery.js', import.meta.url), 'utf8')
const unreadPath = '/api/social/messages/unread-count'
const unread = (unreadChats: number) => ({ success: true, data: { unreadChats } })
type Reply = { json: unknown, status?: number, headers?: Record<string, string> }

async function fixture(page: Page, responses: Reply[] = [{ json: unread(4) }], path = '/dashboard/messages') {
  let requests = 0
  await page.route('https://unixgram.com/**', async route => {
    if (route.request().url().endsWith(unreadPath)) {
      const response = responses[Math.min(requests, responses.length - 1)]
      requests++
      await route.fulfill(response)
    } else await route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><title>UnixGram</title></head><body><textarea aria-label="Сообщение"></textarea><button>Оплатить</button></body></html>' })
  })
  await page.addInitScript(runtime)
  await page.goto(`https://unixgram.com${path}`)
  return () => requests
}

async function pauseClock(page: Page) {
  const start = Date.UTC(2030, 0, 1)
  await page.clock.install({ time: start })
  await page.clock.pauseAt(start + 1000)
}

test('server unread count follows title changes without losing section', async ({ page }) => {
  await fixture(page)
  await expect(page).toHaveTitle('(4) UnixGram')
  await page.evaluate(() => { document.title = 'Подарки' })
  await expect(page).toHaveTitle('(4) Подарки')
})
test('profile navigation keeps the server unread badge', async ({ page }) => {
  await pauseClock(page)
  await fixture(page)
  await expect(page).toHaveTitle('(4) UnixGram')
  await expect(page.locator('html')).toHaveAttribute('data-ugd-page', 'messages')
  await page.evaluate(() => { history.pushState({}, '', '/u/example'); document.title = 'Профиль' })
  await expect(page).toHaveTitle('(4) Профиль')
  await expect(page.locator('html')).toHaveAttribute('data-ugd-page', 'default')
  await page.evaluate(() => { history.back() })
  await expect(page.locator('html')).toHaveAttribute('data-ugd-page', 'messages')
})
for (const payload of [{ success: true, data: {} }, { success: false, data: { unreadChats: 4 } }, { success: true, data: { unreadChats: -1 } }, { success: true, data: { unreadChats: '8' } }]) {
  test(`unknown count preserves website fallback ${JSON.stringify(payload)}`, async ({ page }) => {
    const requests = await fixture(page, [{ json: payload }])
    await expect.poll(requests).toBe(1)
    await expect(page).toHaveTitle('UnixGram')
  })
}
test('200 → 429 → 200 honors Retry-After even when recovery events arrive', async ({ page }) => {
  await pauseClock(page)
  const requests = await fixture(page, [
    { json: unread(4) },
    { json: {}, status: 429, headers: { 'Retry-After': '120' } },
    { json: unread(7) },
  ])
  await expect(page).toHaveTitle('(4) UnixGram')
  const limited = page.waitForResponse(response => response.url().endsWith(unreadPath) && response.status() === 429)
  await page.clock.runFor(30000)
  await (await limited).finished()
  await page.evaluate(() => { for (let i = 0; i < 5; i++) window.dispatchEvent(new Event('online')) })
  await page.clock.runFor(119999)
  await expect(page).toHaveTitle('(4) UnixGram')
  expect(requests()).toBe(2)
  await page.clock.runFor(1)
  await expect(page).toHaveTitle('(7) UnixGram')
  expect(requests()).toBe(3)
})
test('401 removes the runtime prefix and restores the exact website title', async ({ page }) => {
  await pauseClock(page)
  const requests = await fixture(page, [{ json: unread(4) }, { json: {}, status: 401 }])
  await expect(page).toHaveTitle('(4) UnixGram')
  await page.evaluate(() => { document.title = '(19) Профиль' })
  await expect(page).toHaveTitle('(4) Профиль')
  await page.clock.runFor(30000)
  await expect(page).toHaveTitle('(19) Профиль')
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await page.clock.runFor(119999)
  expect(requests()).toBe(2)
  await page.evaluate(() => { document.title = 'Вход · UnixGram' })
  await expect(page).toHaveTitle('Вход · UnixGram')
})
test('malformed or unavailable responses retain a previously confirmed count', async ({ page }) => {
  await pauseClock(page)
  await fixture(page, [{ json: unread(4) }, { json: { success: true, data: {} } }, { json: {}, status: 503 }])
  await expect(page).toHaveTitle('(4) UnixGram')
  for (const status of [200, 503]) {
    const response = page.waitForResponse(result => result.url().endsWith(unreadPath) && result.status() === status)
    await page.clock.runFor(30000)
    await (await response).finished()
    await expect(page).toHaveTitle('(4) UnixGram')
  }
})
test('recovery never reloads draft or activates invoice', async ({ page }) => {
  const requests = await fixture(page)
  await expect(page).toHaveTitle('(4) UnixGram')
  await page.getByRole('textbox').fill('Несохранённый текст')
  await page.evaluate(() => {
    document.querySelector('button')!.onclick = () => { document.title = 'PAID' }
    window.dispatchEvent(new Event('online'))
  })
  await expect(page.getByRole('textbox')).toHaveValue('Несохранённый текст')
  await expect(page.getByRole('status')).toContainText('Связь восстановлена')
  await expect(page.getByRole('status')).toHaveCount(1)
  page.once('dialog', dialog => dialog.dismiss())
  await page.getByRole('button', { name: 'Обновить', exact: true }).click()
  await expect(page.getByRole('textbox')).toHaveValue('Несохранённый текст')
  await expect(page).not.toHaveTitle(/PAID/)
  expect(requests()).toBe(1)
})
test('market recovery keeps a draft and creates one fallback notice', async ({ page }) => {
  await page.route('https://place.unixgram.com/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<title>UnixPlace</title><textarea aria-label="Черновик"></textarea>',
  }))
  await page.goto('https://place.unixgram.com/')
  await page.getByRole('textbox').fill('Черновик ставки')
  await page.evaluate(recovery)
  await page.evaluate(recovery)
  await expect(page.getByRole('status')).toHaveCount(1)
  await expect(page.getByRole('status')).toContainText('Текст остался')
  await expect(page.getByRole('textbox')).toHaveValue('Черновик ставки')
})
test('runtime stays out of external miniapps and has no native IPC', async ({ page }) => {
  await page.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>Miniapp</title>' }))
  await page.addInitScript(runtime)
  await page.goto('https://example.com/')
  expect(await page.evaluate(() => '__ugdRuntime' in window)).toBe(false)
  expect(runtime).not.toContain('__TAURI')
  expect(runtime).not.toContain('localStorage')
})
test('reinjection is single instance', async ({ page }) => {
  const requests = await fixture(page)
  await expect(page).toHaveTitle('(4) UnixGram')
  await page.evaluate(runtime)
  expect(requests()).toBe(1)
})
test('no authenticated polling on login page', async ({ page }) => {
  await pauseClock(page)
  const requests = await fixture(page, [{ json: unread(4) }], '/auth/login')
  await expect(page).toHaveTitle('UnixGram')
  await page.clock.runFor(120000)
  expect(requests()).toBe(0)
})
test('only relevant login DOM changes trigger a QR button scan', async ({ page }) => {
  await pauseClock(page)
  await page.addInitScript(() => {
    let scans = 0
    const querySelectorAll = document.querySelectorAll.bind(document)
    document.querySelectorAll = ((selector: string) => {
      if (selector === 'button') scans++
      return querySelectorAll(selector)
    }) as typeof document.querySelectorAll
    Object.defineProperty(window, 'ugdQrScans', { get: () => scans })
    document.addEventListener('DOMContentLoaded', () => {
      let updates = 0
      new MutationObserver(records => { updates += records.length })
        .observe(document.documentElement, { attributeFilter: ['data-ugd-page'] })
      Object.defineProperty(window, 'ugdPageUpdates', { get: () => updates })
    }, { once: true })
  })
  await fixture(page, [{ json: unread(4) }], '/auth/login')
  const metrics = () => page.evaluate(() => ({
    scans: Reflect.get(window, 'ugdQrScans') as number,
    updates: Reflect.get(window, 'ugdPageUpdates') as number,
  }))
  const initial = await metrics()
  await page.evaluate(() => {
    for (let index = 0; index < 30; index++) document.body.append(document.createElement('span'))
  })
  await page.clock.runFor(250)
  expect(await metrics()).toEqual(initial)
  await page.evaluate(() => {
    const button = document.createElement('button')
    button.textContent = 'QR-код истёк, обновить'
    button.addEventListener('click', () => { document.body.dataset.qrRefresh = '1' })
    document.body.append(button)
  })
  await page.clock.runFor(250)
  await expect(page.locator('body')).toHaveAttribute('data-qr-refresh', '1')
  await page.clock.runFor(10000)
  expect(await metrics()).toEqual({ scans: initial.scans + 1, updates: initial.updates })
})
