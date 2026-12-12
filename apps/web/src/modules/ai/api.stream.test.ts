import { streamAiRun } from './api'

afterEach(() => vi.unstubAllGlobals())

it('uses the older edit contract only when validation explicitly rejects the receipt field', async () => {
  const replyId = 'msg_' + 'a'.repeat(32)
  const payload = {
    conversation_id: 'chat',
    message: 'edited',
    parent_message_id: 'parent',
    client_reply_id: replyId,
  }
  const rejected = (field: string) =>
    new Response(
      JSON.stringify({
        data: [{ loc: ['body', field], msg: 'Extra inputs are not permitted' }],
      }),
      { status: 422 }
    )
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(rejected('client_reply_id'))
    .mockResolvedValueOnce(new Response(''))
    .mockResolvedValueOnce(rejected('other'))
  vi.stubGlobal('fetch', fetchMock)
  const options = { onEvent: vi.fn(), onLegacyEdit: vi.fn() }
  await streamAiRun(payload, options)
  expect(options.onLegacyEdit).toHaveBeenCalledTimes(1)
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(payload)
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({
    conversation_id: 'chat',
    message: 'edited',
    parent_message_id: 'parent',
  })
  await expect(streamAiRun(payload, options)).rejects.toThrow()
  expect(fetchMock).toHaveBeenCalledTimes(3)
})
