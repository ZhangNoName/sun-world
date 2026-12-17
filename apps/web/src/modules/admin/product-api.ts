import { API_ROUTES, type components } from '@sun-world/contracts'
import { apiGet, apiPut } from '@/shared/api'

export function fetchAdminComments(
  page: number,
  pageSize: number,
  status: 'pending' | 'approved' | 'rejected',
  signal?: AbortSignal
) {
  return apiGet(API_ROUTES.admin.comments, {
    query: { page, pageSize, status },
    config: { signal, suppressErrorToast: true },
  })
}

export function reviewAdminComment(
  commentId: number,
  status: 'approved' | 'rejected',
  reviewVersion: number
) {
  return apiPut(
    API_ROUTES.admin.comment,
    { status, expected_review_version: reviewVersion },
    { path: { comment_id: commentId }, config: { suppressErrorToast: true } }
  )
}

export function fetchPendingComments(signal: AbortSignal) {
  return apiGet(API_ROUTES.admin.pendingComments, {
    config: { signal, suppressErrorToast: true },
  })
}

export function fetchRecentPublications(signal: AbortSignal, cursor?: string) {
  return apiGet(API_ROUTES.admin.recentPublications, {
    query: { cursor },
    config: { signal, suppressErrorToast: true },
  })
}

export function fetchAiRunMetrics(signal?: AbortSignal) {
  return apiGet(API_ROUTES.admin.aiMetrics, {
    config: { signal, suppressErrorToast: true },
  })
}

export type AiRunOutcomes = components['schemas']['AiRunOutcomes']

export function fetchAiRunOutcomes(
  query: { limit: number; cursor?: string },
  signal: AbortSignal
): Promise<AiRunOutcomes> {
  return apiGet(API_ROUTES.admin.aiOutcomes, {
    query,
    config: { signal, suppressErrorToast: true },
  })
}

export type AlertAction = components['schemas']['AlertAction']

export function updateAdminAlert(command: AlertAction, signal: AbortSignal) {
  return apiPut(API_ROUTES.admin.alertActions, command, {
    config: { signal, suppressErrorToast: true },
  })
}
