import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

const tokenPattern = /^[A-Za-z0-9_-]{32,128}$/

function sessionPath(origin, conversationId) {
  const hash = createHash('sha256')
    .update(JSON.stringify([origin, conversationId]))
    .digest('hex')
  const state = process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state')
  return join(state, 'sun-world', 'guest-sessions', hash)
}

export async function readGuestCookie(url, conversationId) {
  if (!conversationId) return
  const file = sessionPath(url.origin, conversationId)
  let content
  try {
    content = await readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  const { token, expires } = JSON.parse(content)
  if (expires > Date.now() && tokenPattern.test(token))
    return `ai_guest_session=${token}`
}

export async function saveGuestCookie(url, conversationId, headers) {
  if (!conversationId) return
  for (const cookie of headers.getSetCookie()) {
    const [pair, ...attributes] = cookie.split(';').map((value) => value.trim())
    if (!pair.startsWith('ai_guest_session=')) continue
    const token = pair.slice('ai_guest_session='.length)
    const secure = attributes.some((value) => /^secure$/i.test(value))
    if (secure && url.protocol !== 'https:') continue
    const maxAge = attributes
      .find((value) => /^max-age=/i.test(value))
      ?.split('=')[1]
    if (!/^-?\d+$/.test(maxAge || '')) continue
    const file = sessionPath(url.origin, conversationId)
    if (Number(maxAge) <= 0) {
      await rm(file, { force: true })
      continue
    }
    if (!tokenPattern.test(token)) continue
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    const temp = `${file}.${randomUUID()}`
    try {
      await writeFile(
        temp,
        JSON.stringify({ token, expires: Date.now() + Number(maxAge) * 1000 }),
        { mode: 0o600, flag: 'wx' }
      )
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true })
    }
  }
}
