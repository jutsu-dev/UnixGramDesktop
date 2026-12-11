import { createPrivateKey, createPublicKey, randomUUID, sign, verify } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'

const feedPath = fileURLToPath(new URL('../news/announcements.json', import.meta.url))
const maxItems = 16
const maxBytes = 16 * 1024
const idPattern = /^[a-z0-9][a-z0-9-]{0,47}$/
const datePattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
const forbiddenText = /[\p{Cc}<>\u202a-\u202e\u2066-\u2069]|:\/\/|www\.|mailto:/iu

function validText(value, maxLength) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value
    && [...value].length <= maxLength && !forbiddenText.test(value)
}

function validateFeed(feed, bytes) {
  if (bytes > maxBytes || feed?.version !== 1 || Object.keys(feed).length !== 2
    || !Array.isArray(feed.announcements) || feed.announcements.length > maxItems) {
    throw new Error('Invalid announcement feed size or schema.')
  }
  const ids = new Set()
  for (const item of feed.announcements) {
    const date = new Date(item?.publishedAt)
    if (!item || Object.keys(item).length !== 4 || typeof item.id !== 'string'
      || !idPattern.test(item.id) || ids.has(item.id)
      || typeof item.publishedAt !== 'string' || !datePattern.test(item.publishedAt)
      || !Number.isFinite(date.getTime()) || date.toISOString() !== item.publishedAt
      || !validText(item.title, 80) || !validText(item.body, 240)) {
      throw new Error('Invalid announcement ID, timestamp, title, or body.')
    }
    ids.add(item.id)
  }
}

const { values } = parseArgs({
  options: {
    check: { type: 'boolean' },
    id: { type: 'string' },
    title: { type: 'string' },
    body: { type: 'string' },
    'published-at': { type: 'string' },
  },
})
const source = readFileSync(feedPath)
const publicKey = createPublicKey({
  key: Buffer.from('302a300506032b6570032100' + readFileSync(new URL('../src-tauri/news-public.hex', import.meta.url), 'utf8').trim(), 'hex'),
  format: 'der', type: 'spki',
})
const { signature, ...feed } = JSON.parse(source)
validateFeed(feed, source.length)
function payload({ version, announcements }) {
  // Match the Rust struct field order independently of source formatting.
  return Buffer.from(JSON.stringify({ version, announcements: announcements.map(
    ({ id, publishedAt, title, body }) => ({ id, publishedAt, title, body }),
  ) }))
}
function verifyFeed(value, hex) {
  if (typeof hex !== 'string' || !/^[0-9a-f]{128}$/.test(hex)
    || !verify(null, payload(value), publicKey, Buffer.from(hex, 'hex'))) {
    throw new Error('Invalid news signature.')
  }
}
verifyFeed(feed, signature)

if (values.check) {
  if (Object.keys(values).length !== 1) throw new Error('Use --check by itself.')
  console.log(`Announcement feed OK (${feed.announcements.length} items).`)
} else {
  const { id, title, body } = values
  const publishedAt = values['published-at'] ?? new Date().toISOString()
  validateFeed({ version: 1, announcements: [{ id, publishedAt, title, body }] }, 0)
  if (feed.announcements.some((item) => item.id === id)) {
    throw new Error('The announcement ID already exists.')
  }
  const announcements = [...feed.announcements, { id, publishedAt, title, body }]
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt) || a.id.localeCompare(b.id))
    .slice(0, maxItems)
  if (!announcements.some((item) => item.id === id)) {
    throw new Error('The announcement is older than every item in the feed.')
  }
  const update = { version: 1, announcements }
  if (process.stdin.isTTY) throw new Error('Use scripts/prepare-announcement.ps1 to sign news.')
  const privateKey = createPrivateKey({
    key: Buffer.from(readFileSync(0, 'utf8').trim(), 'base64'), format: 'der', type: 'pkcs8',
  })
  const signed = sign(null, payload(update), privateKey).toString('hex')
  verifyFeed(update, signed)
  const content = JSON.stringify({ ...update, signature: signed }, null, 2) + '\n'
  validateFeed(update, Buffer.byteLength(content))
  const temporary = `${feedPath}.${randomUUID()}.tmp`
  try {
    writeFileSync(temporary, content, { flag: 'wx' })
    renameSync(temporary, feedPath)
  } finally {
    rmSync(temporary, { force: true })
  }
  console.log(`Prepared ${id} in news/announcements.json.`)
}
