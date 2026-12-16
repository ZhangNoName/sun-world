import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const harness = vi.hoisted(() => ({
  requestUse: vi.fn(),
  responseUse: vi.fn(),
  serviceRequest: vi.fn(),
  post: vi.fn(),
  refreshSession: vi.fn(),
  hasUser: true,
  status: 'authenticated' as
    | 'authenticated'
    | 'anonymous'
    | 'restoring'
    | 'unknown',
}))

vi.mock('axios', async (importOriginal) => ({
  default: {
    ...(await importOriginal<typeof import('axios')>()).default,
    create: vi.fn(() => ({
      interceptors: {
        request: { use: harness.requestUse },
        response: { use: harness.responseUse },
      },
      request: harness.serviceRequest,
      get: vi.fn(),
      post: harness.post,
      put: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    })),
  },
}))

vi.mock('@sun-world/ui/toast', () => ({
  toast: {
    warning: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}))

describe('HTTP auth recovery', () => {
  let rejectResponse: (error: unknown) => Promise<unknown>

  beforeEach(async () => {
    harness.requestUse.mockClear()
    harness.responseUse.mockClear()
    harness.serviceRequest.mockReset()
    harness.refreshSession.mockReset()
    harness.hasUser = true
    harness.status = 'authenticated'
    const { createSessionPort, installSessionPort } =
      await import('@/shared/api/sessionPort')
    installSessionPort(
      createSessionPort({
        snapshot: () => ({
          hasUser: harness.hasUser,
          status: harness.status,
        }),
        preflight: async () => undefined,
        refresh: harness.refreshSession,
        sync: () => undefined,
      })
    )
    await import('./http')
    rejectResponse = harness.responseUse.mock.calls[0][1]
  })

  afterEach(() => {
    vi.resetModules()
  })

  it('preserves the file object and delegates the multipart boundary to the browser', async () => {
    const { request } = await import('./http')
    const form = new FormData()
    form.append('file', new File(['sample'], 'note.png', { type: 'image/png' }))
    const config = await harness.requestUse.mock.calls[0][0]({
      url: '/test',
      headers: { 'Content-Type': 'application/json' },
      data: form,
    })
    expect(config.headers['Content-Type']).toBeUndefined()
    harness.post.mockResolvedValueOnce({
      data: 'ok',
      status: 201,
      headers: {},
      config,
    })
    await expect(request.post('/test', form)).resolves.toBe('ok')
    expect(harness.post.mock.calls[0][1]).toBe(form)
  })

  it('preserves a canceled request without displaying an error toast', async () => {
    const axios = (await import('axios')).default
    const { toast } = await import('@sun-world/ui/toast')
    vi.mocked(toast.error).mockClear()
    vi.mocked(toast.warning).mockClear()
    const { request } = await import('./http')
    const canceled = new axios.CanceledError('canceled')
    await expect(rejectResponse(canceled)).rejects.toBe(canceled)
    harness.post.mockRejectedValueOnce(canceled)
    await expect(request.post('/test')).rejects.toBe(canceled)
    expect(toast.warning).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('refreshes once and replays an unauthorized request', async () => {
    harness.refreshSession.mockResolvedValue(undefined)
    harness.serviceRequest.mockResolvedValue({ status: 200, data: 'ok' })

    const result = await rejectResponse({
      response: {
        status: 401,
        data: { code: 401, msg: 'expired' },
        headers: {},
      },
      config: { url: '/content', method: 'get' },
    })

    expect(harness.refreshSession).toHaveBeenCalledOnce()
    expect(harness.serviceRequest).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/content', _authRetry: true })
    )
    expect(result).toEqual({ status: 200, data: 'ok' })
  })

  it('never retries a single-use password recovery code', async () => {
    await expect(
      rejectResponse({
        response: {
          status: 401,
          data: { detail: { code: 'AUTH_VERIFICATION_INVALID' } },
          headers: {},
        },
        config: {
          url: '/auth/reset_password',
          method: 'post',
          suppressErrorToast: true,
        },
      })
    ).rejects.toMatchObject({ status: 401, code: 'AUTH_VERIFICATION_INVALID' })
    expect(harness.refreshSession).not.toHaveBeenCalled()
    expect(harness.serviceRequest).not.toHaveBeenCalled()
  })

  it('does not replay an already retried request', async () => {
    harness.refreshSession.mockResolvedValue(undefined)

    await expect(
      rejectResponse({
        response: { status: 401, data: {}, headers: {} },
        config: { url: '/content', method: 'get', _authRetry: true },
      })
    ).rejects.toMatchObject({ status: 401 })

    expect(harness.refreshSession).not.toHaveBeenCalled()
    expect(harness.serviceRequest).not.toHaveBeenCalled()
  })

  it('does not refresh a public request when there is no session', async () => {
    harness.hasUser = false
    harness.status = 'anonymous'

    await expect(
      rejectResponse({
        response: { status: 401, data: {}, headers: {} },
        config: { url: '/public', method: 'get' },
      })
    ).rejects.toMatchObject({ status: 401 })

    expect(harness.refreshSession).not.toHaveBeenCalled()
  })

  it('does not refresh an explicit unauthenticated response', async () => {
    await expect(
      rejectResponse({
        response: {
          status: 401,
          data: {
            detail: { code: 'AUTH_UNAUTHORIZED', message: 'please login' },
          },
          headers: {},
        },
        config: { url: '/user/me', method: 'get' },
      })
    ).rejects.toMatchObject({
      code: 'AUTH_UNAUTHORIZED',
      status: 401,
    })

    expect(harness.refreshSession).not.toHaveBeenCalled()
  })

  it('does not refresh or replay a write requiring a new primary login', async () => {
    await expect(
      rejectResponse({
        response: {
          status: 403,
          data: {
            code: 'AUTH_STEP_UP_REQUIRED',
            msg: '此安全操作需要近期登录，请退出后重新登录再试。',
          },
          headers: {},
        },
        config: { url: '/role/', method: 'post' },
      })
    ).rejects.toMatchObject({
      code: 'AUTH_STEP_UP_REQUIRED',
      status: 403,
    })

    expect(harness.refreshSession).not.toHaveBeenCalled()
    expect(harness.serviceRequest).not.toHaveBeenCalled()
  })

  it('refreshes and replays a business envelope token-expired response', async () => {
    harness.refreshSession.mockResolvedValue(undefined)
    harness.serviceRequest.mockResolvedValue({ status: 200, data: 'ok' })

    const result = await rejectResponse({
      response: {
        status: 200,
        data: { code: 'AUTH_TOKEN_EXPIRED', msg: 'expired' },
        headers: {},
      },
      config: { url: '/content', method: 'get' },
    })

    expect(harness.refreshSession).toHaveBeenCalledOnce()
    expect(harness.serviceRequest).toHaveBeenCalledWith(
      expect.objectContaining({ url: '/content', _authRetry: true })
    )
    expect(result).toEqual({ status: 200, data: 'ok' })
  })
})
