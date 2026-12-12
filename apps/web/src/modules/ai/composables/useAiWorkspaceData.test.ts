import { act, renderHook } from '@testing-library/react'

import * as api from '../api'
import { useAiWorkspaceData } from './useAiWorkspaceData'

vi.mock('../api')

const history = [
  { id: 'history', title: '聊天记录', created_at: '', updated_at: '' },
]
const profile = {
  id: 'profile',
  name: '个人模型',
  provider: 'deepseek',
  base_url: 'https://example.test',
  model: 'model-1',
  is_default: true,
  has_api_key: true,
}
const draft = {
  name: '新模型',
  provider: profile.provider,
  baseUrl: profile.base_url,
  model: 'model-2',
  isDefault: true,
}

const loadHistory = vi.mocked(api.fetchAiConversations)
const loadProfiles = vi.mocked(api.fetchAiProviderProfiles)
const loadProviders = vi.mocked(api.fetchAiProviders)
const saveProfile = vi.mocked(api.saveAiProviderProfile)
const addHistory = vi.fn()
const lifecycle = { workspace: 0 }

function setup() {
  return renderHook(
    (userId: number) => useAiWorkspaceData(userId, lifecycle, addHistory),
    { initialProps: 7 }
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  loadHistory.mockResolvedValue(history)
  loadProfiles.mockResolvedValue([profile])
  loadProviders.mockResolvedValue([])
})

it('appends history while profiles are still loading and retries only the failed profiles', async () => {
  const pending = Promise.withResolvers<api.AiProviderProfilesResponse>()
  loadProfiles.mockReturnValueOnce(pending.promise)
  const { result } = setup()
  await act(async () => undefined)
  expect(addHistory).toHaveBeenCalledWith(history)
  expect(result.current.profileLoad.status).toBe('loading')
  await act(async () => pending.reject(new Error('offline')))
  expect(result.current.historyLoad.status).toBe('ready')
  expect(result.current.profileLoad.status).toBe('error')
  await act(async () => result.current.profileLoad.retry())
  expect(result.current.profileLoad.status).toBe('ready')
  expect(result.current.providerProfiles[0].id).toBe(profile.id)
  expect(loadHistory).toHaveBeenCalledOnce()
  expect(loadProviders).toHaveBeenCalledOnce()
})

it('shows profiles despite a history error and retries just history', async () => {
  loadHistory.mockRejectedValueOnce(new Error('offline'))
  const { result } = setup()
  await act(async () => undefined)
  expect(result.current.providerProfiles[0].id).toBe(profile.id)
  expect(result.current.historyLoad.status).toBe('error')
  expect(addHistory).not.toHaveBeenCalled()
  await act(async () => result.current.historyLoad.retry())
  expect(addHistory).toHaveBeenCalledWith(history)
  expect(result.current.historyLoad.status).toBe('ready')
  expect(loadProfiles).toHaveBeenCalledOnce()
})

it('recovers the public catalog separately and keeps the saved models', async () => {
  loadProviders
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce([
      { id: 'qwen', name: 'Qwen', is_default: true, default_model: 'qwen3.5' },
    ])
  const { result } = setup()
  await act(async () => undefined)
  expect(result.current.providerLoad.status).toBe('error')
  await act(async () => result.current.providerLoad.retry())
  expect(result.current.providers[0].id).toBe('qwen')
  expect(result.current.providerProfiles[0].id).toBe(profile.id)
  expect(loadHistory).toHaveBeenCalledOnce()
  expect(loadProfiles).toHaveBeenCalledOnce()
})

it.each(['before', 'after'])(
  'keeps just the saved default when a list arrives %s the save',
  async (order) => {
    const pending = Promise.withResolvers<api.AiProviderProfilesResponse>()
    loadProfiles.mockReturnValueOnce(pending.promise)
    saveProfile.mockResolvedValueOnce({ ...profile, id: 'new' })
    const { result } = setup()
    if (order === 'before') await act(async () => pending.resolve([profile]))
    await act(() => result.current.saveProvider(draft))
    if (order === 'after') await act(async () => pending.resolve([profile]))
    expect(result.current.providerProfiles).toMatchObject([
      { id: 'new', isDefault: true },
      { id: profile.id, isDefault: false },
    ])
  }
)

it('honors a non-default save response without clearing the existing default', async () => {
  saveProfile.mockResolvedValueOnce({
    ...profile,
    id: 'new',
    is_default: false,
  })
  const { result } = setup()
  await act(async () => undefined)
  await act(() => result.current.saveProvider(draft))
  expect(result.current.providerProfiles).toMatchObject([
    { id: 'new', isDefault: false },
    { id: profile.id, isDefault: true },
  ])
})

it('ignores stale account errors and results after a user switch', async () => {
  const previousHistory = Promise.withResolvers<api.AiConversationsResponse>()
  const previousProfiles =
    Promise.withResolvers<api.AiProviderProfilesResponse>()
  loadHistory.mockReturnValueOnce(previousHistory.promise)
  loadProfiles.mockReturnValueOnce(previousProfiles.promise)
  const { result, rerender } = setup()
  rerender(8)
  await act(async () => {
    previousHistory.reject(new Error('old failure'))
    previousProfiles.resolve([{ ...profile, id: 'old-account' }])
  })
  expect(result.current.providerProfiles.map(({ id }) => id)).toEqual([
    profile.id,
  ])
  expect(result.current.historyLoad.status).toBe('ready')
  expect(addHistory).toHaveBeenCalledOnce()
})
