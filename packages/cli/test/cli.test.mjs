import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { decodeSseJson } from '../src/api-client.mjs'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { run } from '../src/cli.mjs'
import {
  buildAdapterCommand,
  commandPreview,
} from '../src/integrations/adapters.mjs'
import { listIntegrationManifests } from '../src/integrations/manifests.mjs'

test('ships trusted Feishu, metaphysics and Zhihu manifests', () => {
  assert.deepEqual(
    listIntegrationManifests().map((item) => item.adapterId),
    ['feishu', 'metaphysics', 'zhihu']
  )
})

test('builds a fixed Feishu message command and redacts preview values', () => {
  const command = buildAdapterCommand(
    'feishu',
    'message.send',
    { chat_id: 'oc-secret', text: 'hello' },
    { binaryPath: '/opt/lark-cli', dryRun: true }
  )
  assert.deepEqual(command.argumentsList, [
    'im',
    '+messages-send',
    '--chat-id',
    'oc-secret',
    '--text',
    'hello',
    '--dry-run',
    '--format',
    'json',
  ])
  assert.deepEqual(commandPreview(command).argumentNames, [
    'im',
    '+messages-send',
    '--chat-id',
    '<chat-id>',
    '--text',
    '<text>',
    '--dry-run',
    '--format',
    'json',
  ])
})

test('ai ask sends model_id and consumes the versioned SSE stream', async () => {
  let requestBody
  const server = createServer(async (request, response) => {
    requestBody = JSON.parse(await readBody(request))
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    response.end(
      [
        event('run.started', 0, {
          provider: 'qwen-public',
          model: 'qwen38_27b',
        }),
        event('content.delta', 1, { delta: '42' }),
        event('message.completed', 2, { blocks: [] }),
      ].join('')
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const output = []
  try {
    await run(
      [
        'ai',
        'ask',
        '--message',
        'answer the data question',
        '--model-id',
        'qwen-public',
        '--json',
        '--base-url',
        `http://127.0.0.1:${server.address().port}`,
      ],
      {
        stdout: (value) => output.push(value),
        write: (value) => output.push(value),
      }
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
  assert.deepEqual(requestBody, {
    message: 'answer the data question',
    model_id: 'qwen-public',
  })
  assert.equal(JSON.parse(output.join('')).data.text, '42')
})

test('decodes a UTF-8 CRLF stream at every byte boundary', async () => {
  const bytes = Buffer.from('data: {"text":"回答"}\r\n\r\n')
  for (let cut = 0; cut <= bytes.length; cut++) {
    const events = []
    for await (const item of decodeSseJson([
      bytes.subarray(0, cut),
      bytes.subarray(cut),
    ]))
      events.push(item)
    assert.deepEqual(events, [{ text: '回答' }])
  }
})

test('resumes a guest conversation from a second CLI process on the same origin only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sun-world-conversation-'))
  const cookie = 'ai_guest_session=' + 'a'.repeat(43)
  const received = []
  const listen = async () => {
    const server = createServer(async (request, response) => {
      const body = JSON.parse(await readBody(request))
      received.push([body.conversation_id, request.headers.cookie])
      response.writeHead(200, {
        'set-cookie': cookie + '; Max-Age=3600; Path=/ai/v1; HttpOnly',
      })
      response.end(event('message.completed', 0, {}))
    })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    return server
  }
  const first = await listen(),
    second = await listen()
  const ask = (server, ...args) =>
    promisify(execFile)(
      process.execPath,
      [
        fileURLToPath(new URL('../bin/sun-world.mjs', import.meta.url)),
        'ai',
        'ask',
        '--message',
        'hello',
        '--base-url',
        `http://127.0.0.1:${server.address().port}`,
        ...args,
      ],
      { env: { ...process.env, XDG_STATE_HOME: dir } }
    )
  try {
    await ask(first)
    await ask(first, '--conversation-id', 'guest-1')
    await ask(second, '--conversation-id', 'guest-1')
    assert.deepEqual(received, [
      [undefined, undefined],
      ['guest-1', cookie],
      ['guest-1', undefined],
    ])
  } finally {
    await Promise.all(
      [first, second].map(
        (server) => new Promise((resolve) => server.close(resolve))
      )
    )
    await rm(dir, { recursive: true, force: true })
  }
})

test('ai ask preserves the completed answer when the guest session cannot be saved', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'sun-world-cli-session-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const state = join(dir, 'regular-file')
  await writeFile(state, 'fixture')
  let requests = 0
  const server = createServer((_request, response) => {
    requests++
    response.writeHead(200, {
      'set-cookie':
        'ai_guest_session=' +
        'a'.repeat(43) +
        '; Max-Age=3600; Path=/ai/v1; HttpOnly',
    })
    response.end(
      event('content.delta', 0, { delta: '完整回答' }) +
        event('message.completed', 1, {})
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const args = [
    fileURLToPath(new URL('../bin/sun-world.mjs', import.meta.url)),
    'ai',
    'ask',
    '--message',
    'hello',
    '--base-url',
    `http://127.0.0.1:${server.address().port}`,
  ]
  const options = { env: { ...process.env, XDG_STATE_HOME: state } }
  const json = await promisify(execFile)(
    process.execPath,
    [...args, '--json'],
    options
  )
  const result = JSON.parse(json.stdout).data
  assert.equal(result.text, '完整回答')
  assert.equal(result.conversationId, 'guest-1')
  assert.equal(result.messageId, 'message-1')
  assert.match(result.warning, /Could not save the guest session/)
  assert.equal(json.stderr, '')
  const plain = await promisify(execFile)(process.execPath, args, options)
  assert.equal(plain.stdout.trim(), '完整回答')
  assert.equal(plain.stderr.trim(), result.warning)
  assert.equal(requests, 2)
})

test('doctor preserves option parsing and executes the reviewed machine command', async () => {
  const fixtureRoot = await mkdtemp(join(tmpdir(), 'sun-world-cli-doctor-'))
  const executable = join(fixtureRoot, 'fixture.mjs')
  const output = []
  try {
    await writeFile(
      executable,
      `#!/usr/bin/env node
const argv = process.argv.slice(2)
if (JSON.stringify(argv) !== JSON.stringify(['schema', 'im.messages.delete', '--format', 'json'])) process.exit(2)
process.stdout.write(JSON.stringify({ ok: true, argv }))
`,
      { mode: 0o700 }
    )
    await chmod(executable, 0o700)

    await run(
      [
        'integrations',
        'doctor',
        'feishu',
        '--binary',
        executable,
        '--timeout-ms',
        '5000',
      ],
      captureOutput(output)
    )

    const result = JSON.parse(output.join(''))
    assert.equal(result.adapterId, 'feishu')
    assert.equal(result.status, 'succeeded')
    assert.equal(result.data.ok, true)
  } finally {
    await rm(fixtureRoot, { recursive: true, force: true })
  }
})

test('rejects extra positional arguments, unknown options, and duplicates', async () => {
  await assert.rejects(
    run(['inspect', 'extra']),
    /inspect does not accept arguments/
  )
  await assert.rejects(
    run(['integrations', 'list', 'extra']),
    /integrations list does not accept arguments/
  )
  await assert.rejects(
    run(['integrations', 'inspect', 'feishu', 'extra']),
    /requires exactly one adapter ID/
  )
  await assert.rejects(
    run(['ai', 'models', '--modell', 'qwen-public']),
    /Unknown option: --modell/
  )
  await assert.rejects(
    run(['ai', 'ask', '--message', 'first', '--message', 'second']),
    /Option may only be provided once: --message/
  )
})

function event(type, sequence, data) {
  return `data: ${JSON.stringify({
    version: '1',
    event_id: `evt-${sequence}`,
    type,
    conversation_id: 'guest-1',
    message_id: 'message-1',
    sequence,
    created_at: '2026-08-30T00:00:00Z',
    data,
  })}\n\n`
}

async function readBody(request) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  return Buffer.concat(chunks).toString('utf8')
}

function captureOutput(output) {
  return {
    stdout: (value) => output.push(value),
    write: (value) => output.push(value),
  }
}
