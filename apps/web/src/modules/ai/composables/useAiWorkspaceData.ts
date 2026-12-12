import { useCallback, useEffect, useState } from 'react'

import type {
  AiProviderDraft,
  AiUiProvider,
  AiUiProviderProfile,
} from '@sun-world/ai-ui'

import {
  fetchAiProviderProfiles,
  fetchAiProviders,
  saveAiProviderProfile,
  type AiConversationsResponse,
  type AiProviderProfilesResponse,
  type AiProvidersResponse,
} from '../api'

import { useAiHistoryList } from './useAiHistoryList'

export const GUEST_PROVIDER_ID = 'openai-guest'
const GUEST_MODEL = 'gpt-6.1-sol'
const EMPTY_PROVIDERS: AiUiProvider[] = []

export interface WorkspaceLoad {
  status: 'loading' | 'ready' | 'error'
  retry: () => void
}

function useWorkspaceLoad<T>(
  userId: number | null,
  request: (() => Promise<T>) | null,
  receive: (items: NonNullable<T>) => void
): WorkspaceLoad {
  const [status, setStatus] = useState<WorkspaceLoad['status']>(
    request ? 'loading' : 'ready'
  )
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!request) {
      setStatus('ready')
      return
    }
    let active = true
    setStatus('loading')
    void request()
      .then((items) => {
        if (!active) return
        if (items == null) {
          setStatus('error')
          return
        }
        receive(items)
        setStatus('ready')
      })
      .catch(() => {
        if (active) setStatus('error')
      })
    return () => {
      active = false
    }
  }, [attempt, userId, request, receive])

  return { status, retry: () => setAttempt((value) => value + 1) }
}

export function useAiWorkspaceData(
  userId: number | null,
  lifecycle: { workspace: number },
  addHistory: (items: AiConversationsResponse, append?: boolean) => void
) {
  const [catalog, setCatalog] = useState<{
    userId: number | null
    items: AiUiProvider[]
  } | null>(null)
  const [providerProfiles, setProviderProfiles] = useState<
    AiUiProviderProfile[]
  >([])

  useEffect(() => setProviderProfiles([]), [userId])

  const receiveProviders = useCallback(
    (items: NonNullable<AiProvidersResponse>) => {
      setCatalog({
        userId,
        items: items
          .filter(
            (item) =>
              userId !== null ||
              (item.id === GUEST_PROVIDER_ID &&
                item.default_model === GUEST_MODEL)
          )
          .map((item) => ({
            id: item.id,
            name: item.name,
            defaultBaseUrl: item.default_base_url,
            defaultModel: item.default_model,
            isDefault: item.is_default === true,
            supportsImages: item.supports_images,
          })),
      })
    },
    [userId]
  )

  const receiveProfiles = useCallback(
    (items: NonNullable<AiProviderProfilesResponse>) => {
      // A save can finish before the first list request, or while retrying it.
      setProviderProfiles((saved) =>
        mergeProfiles(saved, items.map(mapProviderProfile))
      )
    },
    []
  )

  const providerLoad = useWorkspaceLoad(
    userId,
    fetchAiProviders,
    receiveProviders
  )
  const { historyLoad, historyList } = useAiHistoryList(userId, addHistory)
  const profileLoad = useWorkspaceLoad(
    userId,
    userId ? fetchAiProviderProfiles : null,
    receiveProfiles
  )

  const saveProvider = useCallback(
    async (draft: AiProviderDraft) => {
      if (!userId) throw new Error('登录后可以保存自己的模型和 API Key。')
      const workspace = lifecycle.workspace
      const saved = await saveAiProviderProfile({
        provider: draft.provider,
        name: draft.name,
        base_url: draft.baseUrl,
        model: draft.model,
        api_key: draft.apiKey ?? null,
        is_default: draft.isDefault,
        supports_images: draft.supportsImages === true,
      })
      if (lifecycle.workspace !== workspace) return
      if (!saved) throw new Error('模型配置保存失败，请重试。')
      setProviderProfiles((items) =>
        mergeProfiles([mapProviderProfile(saved)], items)
      )
    },
    [userId, lifecycle]
  )

  return {
    providers: catalog?.userId === userId ? catalog.items : EMPTY_PROVIDERS,
    providerProfiles,
    saveProvider,
    providerLoad,
    historyLoad,
    historyList,
    profileLoad,
  }
}

function mergeProfiles(
  newer: AiUiProviderProfile[],
  older: AiUiProviderProfile[]
) {
  const ids = new Set(newer.map((profile) => profile.id))
  const hasDefault = newer.some((profile) => profile.isDefault)
  return [
    ...newer,
    ...older
      .filter((profile) => !ids.has(profile.id))
      .map((profile) =>
        hasDefault && profile.isDefault
          ? { ...profile, isDefault: false }
          : profile
      ),
  ]
}

function mapProviderProfile(
  value: NonNullable<AiProviderProfilesResponse>[number]
): AiUiProviderProfile {
  return {
    id: value.id,
    provider: value.provider,
    name: value.name,
    baseUrl: value.base_url,
    model: value.model,
    isDefault: value.is_default,
    supportsImages: value.supports_images,
    hasApiKey: value.has_api_key,
    apiKeyHint: value.api_key_hint,
  }
}
