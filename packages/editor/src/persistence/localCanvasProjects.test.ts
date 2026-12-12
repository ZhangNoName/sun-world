import { EditorDocument } from '../document/editorDocument'
import { FillType } from '../elements/element.config'
import { GroupElement } from '../elements/group'
import { RectElement } from '../elements/react'
import * as common from '../utils/common'
import {
  CanvasConflictError,
  isCanvasId,
  LocalCanvasProjects,
} from './localCanvasProjects'
import { LocalStorageDocumentRepository } from './localStorageDocumentRepository'

function drawing(name = '图层') {
  const document = new EditorDocument()
  document.add(
    new GroupElement({ id: 'group', name: '组', width: 8, height: 6 })
  )
  document.add(
    new RectElement({
      id: 'r',
      name,
      width: 8,
      height: 6,
      fill: { type: FillType.Solid, color: '#123456' },
    }),
    'group'
  )
  return document.exportSnapshot()
}

const blank = { version: 1 as const, children: [] }
const legacy = JSON.stringify({
  version: 1,
  updatedAt: 37,
  data: drawing().children,
})
const keys = new LocalStorageDocumentRepository(localStorage)
const defaultKey = keys.keyFor('default')

function quotaFailure() {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('quota', 'QuotaExceededError')
  })
}

describe('LocalCanvasProjects', () => {
  beforeEach(() => localStorage.clear())

  it('defers storage access and exposes a blank default without writing a key', async () => {
    const access = vi.spyOn(window, 'localStorage', 'get')
    const repo = new LocalCanvasProjects()
    expect(access).not.toHaveBeenCalled()
    expect(repo.loadedName('default')).toBeUndefined()
    const [project] = repo.list()
    expect(project).toEqual({
      id: 'default',
      name: '默认画布',
      updatedAt: 0,
      layerCount: 0,
    })
    expect(repo.preview(project)).toEqual(blank)
    await expect(repo.load('default')).resolves.toEqual(blank)
    expect(repo.loadedName('default')).toBe('默认画布')
    await expect(repo.remove(project)).rejects.toThrow(TypeError)
    expect(localStorage.length).toBe(0)
    await repo.rename(project, '  我的画布  ')
    expect(repo.loadedName('default')).toBe('我的画布')
    await repo.save('default', drawing())
    expect(localStorage.length).toBe(1)
    expect(JSON.parse(localStorage.getItem(defaultKey)!)).toEqual({
      ...drawing(),
      name: '我的画布',
      updatedAt: expect.any(Number),
    })
    await expect(keys.load('default')).resolves.toEqual(drawing())
  })

  it('migrates editor-data exactly once on double load and prioritizes existing v1 keys', async () => {
    localStorage.setItem('editor-data', legacy)
    const repo = new LocalCanvasProjects(localStorage)
    expect(repo.readRaw('default')).toBe(legacy)
    expect(repo.list()[0]).toMatchObject({ layerCount: 2, updatedAt: 37 })
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const load = () => repo.load('default')
    expect(await Promise.all([load(), load()])).toEqual([drawing(), drawing()])
    expect(write).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('editor-data')).toBeNull()
    expect(JSON.parse(repo.readRaw('default')!)).toEqual({
      ...drawing(),
      name: '默认画布',
      updatedAt: 37,
    })
    await keys.save('default', drawing('旧版 v1'))
    localStorage.setItem('editor-data', legacy)
    expect(await load()).toEqual(drawing('旧版 v1'))
    expect(localStorage.getItem('editor-data')).toBe(legacy)
  })

  it('survives full storage during migration and retry without losing either draft', async () => {
    localStorage.setItem('editor-data', legacy)
    const repo = new LocalCanvasProjects()
    quotaFailure()
    expect(await repo.load('default')).toEqual(drawing())
    expect(localStorage.getItem('editor-data')).toBe(legacy)
    expect(localStorage.getItem(defaultKey)).toBeNull()
    await repo.save('default', drawing('新稿'))
    expect(localStorage.getItem('editor-data')).toBeNull()
    const saved = repo.readRaw('default')
    quotaFailure()
    await expect(repo.save('default', blank)).rejects.toMatchObject({
      name: 'QuotaExceededError',
    })
    expect(repo.readRaw('default')).toBe(saved)
    await repo.save('default', blank)
    await expect(repo.load('default')).resolves.toEqual(blank)
  })

  it('creates independent copies, sorts by update time and reuses list snapshots for previews', async () => {
    const repo = new LocalCanvasProjects()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(100)
    const first = await repo.create('  插图 ', drawing())
    clock.mockReturnValue(200)
    const other = await repo.create('另一幅')
    expect(isCanvasId(first.id)).toBe(true)
    expect(repo.list()).toEqual([
      other,
      first,
      expect.objectContaining({ id: 'default' }),
    ])
    const [_, row] = repo.list()
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const preview = repo.preview(row)
    expect(preview).toEqual(drawing())
    expect(repo.preview(row)).toBe(preview)
    expect(read).not.toHaveBeenCalled()
    clock.mockReturnValue(300)
    const copy = await repo.create('副本', preview!)
    expect(copy.id).not.toBe(first.id)
    clock.mockReturnValue(400)
    await repo.rename(row, '插图原件')
    await repo.save(first.id, blank)
    expect(repo.list().map((p) => p.id)).toEqual([
      first.id,
      copy.id,
      other.id,
      'default',
    ])
    expect(await repo.load(copy.id)).toEqual(drawing())
    await repo.remove(copy)
    await expect(repo.load(copy.id)).rejects.toThrow(CanvasConflictError)
    expect(localStorage.length).toBe(2)
  })

  it('checks the original bytes even after refreshing the list and with an unchanged timestamp', async () => {
    const repo = new LocalCanvasProjects()
    const project = await repo.create('插图', drawing())
    const { id } = project
    await repo.load(id)
    const [row] = repo.list()
    const replacement = JSON.stringify({
      ...drawing('异地编辑'),
      name: project.name,
      updatedAt: project.updatedAt,
    })
    localStorage.setItem(keys.keyFor(id), replacement)
    const [latest] = repo.list()
    expect(latest).toEqual(row)
    await expect(repo.rename(row, '覆盖')).rejects.toThrow(CanvasConflictError)
    await expect(repo.remove(row)).rejects.toThrow(CanvasConflictError)
    await expect(repo.save(id, blank)).rejects.toThrow(CanvasConflictError)
    expect(repo.readRaw(id)).toBe(replacement)
    await repo.rename(latest, '外部新稿')
    await expect(repo.save(id, blank)).rejects.toThrow(CanvasConflictError)
    expect(await repo.load(id)).toEqual(drawing('异地编辑'))
    expect(repo.loadedName(id)).toBe('外部新稿')
  })

  it('does not recreate deleted projects or overwrite a newly occupied default', async () => {
    const first = new LocalCanvasProjects()
    const other = new LocalCanvasProjects()
    await Promise.all([first.load('default'), other.load('default')])
    await first.save('default', drawing())
    await expect(other.save('default', blank)).rejects.toThrow(
      CanvasConflictError
    )
    const project = await first.create('待删除')
    await other.load(project.id)
    await first.remove(project)
    await expect(other.save(project.id, drawing())).rejects.toThrow(
      CanvasConflictError
    )
    await expect(first.save(project.id, drawing())).rejects.toThrow(
      CanvasConflictError
    )
    expect(first.readRaw(project.id)).toBeNull()
  })

  it('rechecks storage inside the per-document lock after a competing writer', async () => {
    const repo = new LocalCanvasProjects()
    const { id } = await repo.create('插图')
    const request = vi.fn(async (_key: string, work: () => void) => {
      await keys.save(id, drawing('已替换'))
      work()
    })
    vi.stubGlobal('navigator', { locks: { request } })
    try {
      await expect(repo.save(id, blank)).rejects.toThrow(CanvasConflictError)
      expect(request).toHaveBeenCalledWith(
        keys.keyFor(id),
        expect.any(Function)
      )
      expect(await keys.load(id)).toEqual(drawing('已替换'))
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('falls back to safe metadata without losing an otherwise valid drawing', async () => {
    const repo = new LocalCanvasProjects()
    localStorage.setItem(
      defaultKey,
      JSON.stringify({
        ...drawing(),
        name: '多'.repeat(61),
        updatedAt: Number.MAX_SAFE_INTEGER,
      })
    )
    expect(repo.list()[0]).toEqual({
      id: 'default',
      name: '默认画布',
      updatedAt: 0,
      layerCount: 2,
    })
    expect(await repo.load('default')).toEqual(drawing())
    await repo.save('default', drawing('调整'))
    expect(repo.loadedName('default')).toBe('默认画布')
  })

  it.each(['editor-data', defaultKey])(
    'preserves damaged raw data at %s',
    async (key) => {
      localStorage.setItem(key, '{')
      const repo = new LocalCanvasProjects()
      const [row] = repo.list()
      expect(row.damaged).toBe(true)
      expect(repo.preview(row)).toBeNull()
      await expect(repo.load('default')).rejects.toThrow(TypeError)
      await expect(repo.save('default', blank)).rejects.toThrow(
        CanvasConflictError
      )
      await expect(repo.rename(row, '改名')).rejects.toThrow(TypeError)
      expect(repo.readRaw('default')).toBe('{')
      expect(localStorage.length).toBe(1)
      await repo.remove(row)
      expect(repo.readRaw('default')).toBeNull()
      await expect(repo.load('default')).resolves.toEqual(blank)
    }
  )

  it('clears only the confirmed damaged source and can recover a valid legacy fallback', async () => {
    const repo = new LocalCanvasProjects()
    localStorage.setItem('editor-data', legacy)
    localStorage.setItem(defaultKey, 'broken')
    const [row] = repo.list()
    localStorage.setItem(defaultKey, 'different')
    await expect(repo.remove(row)).rejects.toThrow(CanvasConflictError)
    await repo.remove(repo.list()[0])
    expect(localStorage.getItem(defaultKey)).toBeNull()
    expect(localStorage.getItem('editor-data')).toBe(legacy)
    await expect(repo.load('default')).resolves.toEqual(drawing())
    await expect(repo.remove(repo.list()[0])).rejects.toThrow(TypeError)
  })

  it('allows deleting only the exact damaged bytes the user reviewed', async () => {
    const repo = new LocalCanvasProjects()
    const { id } = await repo.create('插图')
    const key = keys.keyFor(id)
    localStorage.setItem(
      key,
      JSON.stringify({ version: 1, children: [{ id: 'incomplete' }] })
    )
    const damaged = repo.list().find((row) => row.id === id)!
    expect(damaged.damaged).toBe(true)
    localStorage.setItem(key, '')
    await expect(repo.remove(damaged)).rejects.toThrow(CanvasConflictError)
    await repo.remove(repo.list().find((row) => row.id === id)!)
    expect(repo.readRaw(id)).toBeNull()
  })

  it('ignores unrelated keys and rejects invalid names, ids, collisions and snapshots', async () => {
    const repo = new LocalCanvasProjects()
    const foreign = 'document-a'
    await keys.save(foreign, drawing())
    localStorage.setItem(crypto.randomUUID(), 'other')
    expect(isCanvasId('default')).toBe(true)
    expect(isCanvasId(foreign)).toBe(false)
    expect(repo.list()).toHaveLength(1)
    await expect(repo.load(foreign)).rejects.toThrow(TypeError)
    await expect(repo.save(foreign, blank)).rejects.toThrow(TypeError)
    expect(() => repo.readRaw(foreign)).toThrow(TypeError)
    await expect(repo.create(' ')).rejects.toThrow(TypeError)
    const project = await repo.create('画'.repeat(60))
    await expect(repo.rename(project, '画'.repeat(61))).rejects.toThrow(
      TypeError
    )
    const invalid = drawing()
    invalid.children[0].parentId = 'unknown'
    await expect(repo.create('坏稿', invalid)).rejects.toThrow(TypeError)
    await expect(repo.save(project.id, invalid)).rejects.toThrow(TypeError)
    vi.spyOn(common, 'getUUID').mockReturnValue(project.id)
    await expect(repo.create('重复')).rejects.toThrow(CanvasConflictError)
    expect(repo.list()).toHaveLength(2)
    expect(await keys.load(foreign)).toEqual(drawing())
  })
})
