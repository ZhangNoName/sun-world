import axios, {
  AxiosRequestConfig,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios'
import { API_BASE_URL } from '@/shared/config'
import { getSessionPort } from '@/shared/api/sessionPort'
import {
  AUTH_TOKEN_EXPIRED,
  AUTH_UNAUTHORIZED,
  getErrorSeverity,
  isErrorCodeInNamespace,
  resolveErrorMessage,
} from '@/shared/errors/error-codes'
import {
  createRequestId,
  getRequestIdHeaderName,
  readRequestIdFromHeaders,
} from '@/shared/observability/request-id'
import type { RequestTracingMeta } from '@/shared/observability/request-id'
import { trackApiError, trackApiTiming } from '@/shared/telemetry'
import { toast } from '@sun-world/ui/toast'

declare module 'axios' {
  interface AxiosRequestConfig {
    suppressErrorToast?: boolean
    _authRetry?: boolean
    skipAuthPreflight?: boolean
  }

  interface InternalAxiosRequestConfig {
    suppressErrorToast?: boolean
    _authRetry?: boolean
    skipAuthPreflight?: boolean
  }
}
//基础URL，axios将会自动拼接在url前
//process.env.NODE_ENV 判断是否为开发环境 根据不同环境使用不同的baseURL 方便调试
// console.log('当前环境下的变量', import.meta.env)

const baseURL = API_BASE_URL
//默认请求超时时间
const timeout = 30000

type TracedAxiosRequestConfig = InternalAxiosRequestConfig & {
  metadata?: RequestTracingMeta
  _authRetry?: boolean
}

type TracedAxiosConfig = AxiosRequestConfig & {
  metadata?: RequestTracingMeta
  _authRetry?: boolean
}

type AxiosErrorLike = {
  config?: TracedAxiosConfig
  response?: AxiosResponse
  message?: string
}

type MessageKind = 'warning' | 'error' | 'success'

function showMessage(kind: MessageKind, message: string) {
  toast[kind](message)
}

//创建axios实例
const service = axios.create({
  timeout,
  baseURL,
  //如需要携带cookie 该值需设为true
  withCredentials: true,
})

const AUTH_ROUTES = [
  '/auth/login',
  '/auth/reset_password',
  '/auth/register',
  '/auth/logout',
  '/auth/refresh_token',
]

function isAuthRoute(url?: string) {
  return AUTH_ROUTES.some((route) => url?.includes(route))
}

function isUnauthorized(error: ApiError) {
  if (error.code === AUTH_UNAUTHORIZED) return false
  return (
    error.code === 401 ||
    error.code === '401' ||
    error.status === 401 ||
    error.code === AUTH_TOKEN_EXPIRED
  )
}

function getStructuredErrorPayload(
  data: unknown
): { code: number | string; msg?: string; message?: string } | null {
  if (!data || typeof data !== 'object') return null
  const record = data as Record<string, unknown>
  if ('code' in record) return record as never
  const detail = record.detail
  if (detail && typeof detail === 'object' && 'code' in detail) {
    return detail as never
  }
  return null
}

//统一请求拦截 可配置自定义headers 例如 language、token等
service.interceptors.request.use(
  async (config: InternalAxiosRequestConfig) => {
    const tracedConfig = config as TracedAxiosRequestConfig
    const requestId =
      readRequestIdFromHeaders(config.headers as Record<string, unknown>) ??
      createRequestId()

    const session = getSessionPort()
    if (
      !config.skipAuthPreflight &&
      !isAuthRoute(config.url) &&
      session.snapshot().hasUser
    ) {
      await session.preflight()
    }

    //配置自定义请求头（不包含 token，token 从 cookie 自动带过去）
    config.headers = {
      'Content-Type': 'application/json',
      ...config.headers,
      ...(config.data instanceof FormData ? { 'Content-Type': undefined } : {}),
      [getRequestIdHeaderName()]: requestId,
    } as any
    tracedConfig.metadata = {
      ...(tracedConfig.metadata ?? {}),
      requestId,
    }
    return config
  },
  (error) => {
    console.log(error)
    return Promise.reject(error)
  }
)

//统一响应拦截 可以格式化返回的数据，针对返回code做出统一处理
service.interceptors.response.use(
  function (response) {
    // token 在 cookie 中，不需要手动处理
    getSessionPort().sync()

    const body = response.data
    // 检测是否为统一 envelope 响应（包含 code 字段）
    if (body && typeof body === 'object' && 'code' in body) {
      const isSuccess = body.code === 1 || body.code === '1'
      if (isSuccess) {
        // 业务成功：解包 data 字段，替换 response.data 为业务数据
        response.data = body.data
        return response
      }
      // 业务失败：构造 ApiError 并拒绝
      const msg = body.msg || body.message || '请求失败'
      const apiError = new ApiError(
        body.code,
        msg,
        response.status,
        body,
        getResponseRequestId(response)
      )
      notifyApiError(apiError, response.config)
      return Promise.reject(apiError)
    }
    // 非 envelope 响应（如 SSE、文件流）原样返回
    return response
  },
  async (error) => {
    if (axios.isCancel(error)) return Promise.reject(error)
    // 对响应错误做点什么
    if (error && error.response) {
      const data = error.response.data
      // 如果后端已返回 envelope 格式的错误响应，使用它
      const structuredError = getStructuredErrorPayload(data)
      if (structuredError) {
        const msg = structuredError.msg || structuredError.message || '请求失败'
        const apiError = new ApiError(
          structuredError.code,
          msg,
          error.response.status,
          structuredError,
          getAxiosErrorRequestId(error)
        )
        const retried = await retryUnauthorizedRequest(apiError, error.config)
        if (retried) return retried
        notifyApiError(apiError, error.config)
        return Promise.reject(apiError)
      }
      // HTTP 状态码错误转换为 ApiError
      const apiError = new ApiError(
        error.response.status,
        getHttpStatusMessage(error.response.status),
        error.response.status,
        data,
        getAxiosErrorRequestId(error)
      )
      const retried = await retryUnauthorizedRequest(apiError, error.config)
      if (retried) return retried
      notifyApiError(apiError, error.config)
      return Promise.reject(apiError)
    }
    // 网络错误（无响应）
    if (error && error.message) {
      const apiError = new ApiError(
        -1,
        error.message,
        undefined,
        null,
        getAxiosErrorRequestId(error)
      )
      notifyApiError(apiError, error.config)
      return Promise.reject(apiError)
    }
    const apiError = new ApiError(-1, '网络发生错误，请检查', undefined, null)
    notifyApiError(apiError)
    return Promise.reject(apiError)
  }
)
// 后台响应 envelope 格式
// 用于表示后端统一返回的 { code, data, msg } 结构
//
// code can be a number (legacy contracts) or a string (new error-code map).
// Both are valid at runtime; the interceptor normalises success checks.
export interface ApiEnvelope<T = unknown> {
  code: number | string
  data: T | null
  msg: string
  message?: string // 临时兼容旧版 message 字段
}

// ApiError: 统一业务/网络错误类型
export class ApiError extends Error {
  code: number | string
  msg: string
  status?: number
  payload: unknown
  requestId?: string

  constructor(
    code: number | string,
    msg: string,
    status?: number,
    payload?: unknown,
    requestId?: string
  ) {
    super(msg)
    this.name = 'ApiError'
    this.code = code
    this.msg = msg
    this.status = status
    this.payload = payload
    this.requestId = requestId
  }
}

function notifyApiError(error: ApiError, config?: AxiosRequestConfig) {
  if (config?.suppressErrorToast) return
  const message = resolveErrorMessage(error, {
    fallback: '请求失败',
    preferBackendMessage: true,
  })

  const isAuthError =
    error.code === 401 ||
    error.code === '401' ||
    error.status === 401 ||
    isErrorCodeInNamespace(error.code, 'AUTH')

  if (isAuthError) {
    showMessage('warning', message || '您的账号已登出或超时，即将登出...')
    return
  }

  if (getErrorSeverity(error.code) === 'warning') {
    showMessage('warning', message)
    return
  }

  showMessage('error', message)
}

async function retryUnauthorizedRequest(
  error: ApiError,
  config?: AxiosRequestConfig
) {
  const tracedConfig = config as TracedAxiosConfig | undefined
  const session = getSessionPort()
  const snapshot = session.snapshot()
  if (
    !tracedConfig ||
    !isUnauthorized(error) ||
    isAuthRoute(tracedConfig.url) ||
    tracedConfig._authRetry ||
    (!snapshot.hasUser && snapshot.status !== 'restoring')
  ) {
    return null
  }

  try {
    await session.refresh()
    return service.request({
      ...tracedConfig,
      _authRetry: true,
    })
  } catch {
    return null
  }
}

// HTTP 状态码默认文案
function getHttpStatusMessage(status: number): string {
  const map: Record<number, string> = {
    307: '307 临时重定向',
    400: '错误请求',
    401: '未授权，请重新登录',
    403: '拒绝访问',
    404: '请求错误，未找到资源',
    405: '请求方法未允许',
    408: '请求超时',
    500: '服务端出错',
    501: '网络未实现',
    502: '网络错误',
    503: '服务不可用',
    504: '网络超时',
    505: 'HTTP 版本不支持该请求',
  }
  return map[status] || `连接错误 ${status}`
}

function getResponseRequestId(response: AxiosResponse): string | undefined {
  return (
    readRequestIdFromHeaders(response.headers as Record<string, unknown>) ??
    (response.config as TracedAxiosConfig).metadata?.requestId
  )
}

function getAxiosErrorRequestId(error: unknown): string | undefined {
  const axiosError = error as AxiosErrorLike
  return (
    readRequestIdFromHeaders(
      axiosError.response?.headers as Record<string, unknown> | undefined
    ) ?? axiosError.config?.metadata?.requestId
  )
}

// 兼容旧版 ResponseType（保留 message 字段以适配可能未更新的调用处）
export interface ResponseType<T = any> {
  code: number
  message: string
  msg: string
  data: T
}

// 核心处理代码 — interceptor 已完成 envelope 解包与 ApiError 转换
const requestHandler = <T>(
  method: 'get' | 'post' | 'put' | 'patch' | 'delete',
  url: string,
  params: object = {},
  config: AxiosRequestConfig = {}
): Promise<T> => {
  const startedAt = performance.now()
  let response: Promise<AxiosResponse<T>>
  switch (method) {
    case 'get':
      response = service.get(url, { params: { ...params }, ...config })
      break
    case 'post':
      response = service.post(
        url,
        params instanceof FormData ? params : { ...params },
        { ...config }
      )
      break
    case 'put':
      response = service.put(url, { ...params }, { ...config })
      break
    case 'patch':
      response = service.patch(url, { ...params }, { ...config })
      break
    case 'delete':
      response = service.delete(url, { params: { ...params }, ...config })
      break
    default:
      throw new Error('Invalid method')
  }

  return new Promise<T>((resolve, reject) => {
    response
      .then((res) => {
        trackApiTiming({
          method,
          url,
          duration: performance.now() - startedAt,
          status: res.status,
          requestId: getResponseRequestId(res),
        })
        // interceptor 已将 envelope.data 解包到 res.data
        resolve(res.data as T)
      })
      .catch((error) => {
        if (axios.isCancel(error)) return reject(error)
        trackApiError(error, {
          method,
          url,
          duration: performance.now() - startedAt,
          status: error instanceof ApiError ? error.status : undefined,
          code: error instanceof ApiError ? error.code : undefined,
          requestId:
            error instanceof ApiError
              ? error.requestId
              : getAxiosErrorRequestId(error),
        })
        // interceptor 已将错误转换为 ApiError
        // 仅在非 ApiError 时补充兜底消息
        if (!(error instanceof ApiError)) {
          console.error('网络错误：', error)
          showMessage('warning', '网络发生错误，请检查')
        }
        reject(error)
      })
  })
}

// 使用 request 统一调用，包括封装的get、post、put、delete等方法
const request = {
  get: <T>(url: string, params?: object, config?: AxiosRequestConfig) =>
    requestHandler<T>('get', url, params, config),
  post: <T>(url: string, params?: object, config?: AxiosRequestConfig) =>
    requestHandler<T>('post', url, params, config),
  put: <T>(url: string, params?: object, config?: AxiosRequestConfig) =>
    requestHandler<T>('put', url, params, config),
  patch: <T>(url: string, params?: object, config?: AxiosRequestConfig) =>
    requestHandler<T>('patch', url, params, config),
  delete: <T>(url: string, params?: object, config?: AxiosRequestConfig) =>
    requestHandler<T>('delete', url, params, config),
}

// 导出至外层，方便统一使用
export { request }
