import { validate as isUuid } from 'uuid'
import type { EditorDocumentSnapshotV1 } from '../document/editorDocument'
import { parseEditorSnapshot } from '../document/snapshot'
import { getUUID } from '../utils/common'
import type { DocumentRepository } from './documentRepository'
import { LocalStorageDocumentRepository } from './localStorageDocumentRepository'

export interface CanvasProject {
  id: string
  name: string
  updatedAt: number
  layerCount: number
  damaged?: boolean
}

export class CanvasConflictError extends Error {
  name = 'CanvasConflictError'
}

export function isCanvasId(id: string): boolean {
  return id === 'default' || isUuid(id)
}

const LEGACY_KEY = 'editor-data'
type Source = { raw: string | null; legacy: boolean }
type Revision = Source & Pick<CanvasProject, 'name' | 'updatedAt'>
// A confirmation belongs to its original list row, even if a later list()
// sees a different version. Previews are retained only while the row is live.
const listed = new WeakMap<CanvasProject, ReturnType<typeof decode>>()

function empty(): EditorDocumentSnapshotV1 {
  return { version: 1, children: [] }
}

function layers(nodes: EditorDocumentSnapshotV1['children']): number {
  return nodes.reduce((sum, node) => sum + 1 + layers(node.children), 0)
}

function projectName(value: unknown) {
  const name = typeof value === 'string' ? value.trim() : ''
  return name.length <= 120 && [...name].length <= 60 ? name : ''
}

function matches(
  expected: Revision | undefined,
  source: Source
): expected is Revision {
  return expected?.raw === source.raw && expected.legacy === source.legacy
}

function describe(id: string, entry: ReturnType<typeof decode>): CanvasProject {
  const { revision, snapshot } = entry
  const project = Object.freeze({
    id,
    name: revision.name,
    updatedAt: revision.updatedAt,
    layerCount: snapshot ? layers(snapshot.children) : 0,
    ...(!snapshot && { damaged: true }),
  })
  listed.set(project, entry)
  return project
}

function decode(id: string, source: Source) {
  let value
  try {
    value = source.raw === null ? empty() : JSON.parse(source.raw)
  } catch {
    value = null
  }
  const revision: Revision = {
    ...source,
    name:
      projectName(value?.name) ||
      (id === 'default' ? '默认画布' : '未命名画布'),
    updatedAt:
      Number.isSafeInteger(value?.updatedAt) &&
      value.updatedAt > 0 &&
      value.updatedAt < 8640000000000000
        ? value.updatedAt
        : 0,
  }
  return { revision, snapshot: parseEditorSnapshot(value) }
}

export class LocalCanvasProjects implements DocumentRepository {
  private readonly loaded = new Map<string, Revision>()

  constructor(private readonly storage?: Storage) {}

  private get store() {
    return this.storage ?? localStorage
  }

  private key(id: string) {
    if (!isCanvasId(id)) throw new TypeError('画布编号无效')
    return new LocalStorageDocumentRepository(this.store).keyFor(id)
  }

  private source(id: string): Source {
    const raw = this.store.getItem(this.key(id))
    const loaded = this.loaded.get(id)
    if (raw !== null && loaded?.raw === raw && !loaded.legacy) return loaded
    if (raw === null && id === 'default') {
      const old = this.store.getItem(LEGACY_KEY)
      if (old !== null) return { raw: old, legacy: true }
    }
    return { raw, legacy: false }
  }

  readRaw(id: string) {
    return this.source(id).raw
  }

  loadedName(id: string) {
    return this.loaded.get(id)?.name
  }

  preview(project: CanvasProject) {
    return listed.get(project)?.snapshot ?? null
  }

  list(): CanvasProject[] {
    const prefix = new LocalStorageDocumentRepository(this.store).keyFor('')
    const ids = ['default']
    for (let i = 0; i < this.store.length; ++i) {
      const key = this.store.key(i)
      if (!key?.startsWith(prefix)) continue
      const id = key.slice(prefix.length)
      if (isUuid(id)) ids.push(id)
    }
    const projects: CanvasProject[] = []
    for (const id of ids) {
      const source = this.source(id)
      if (source.raw === null && id !== 'default') continue
      projects.push(describe(id, decode(id, source)))
    }
    return projects.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  // Keep the comparison and mutation synchronous even without Web Locks.
  private async locked<T>(id: string, work: () => T): Promise<T> {
    const key = this.key(id)
    const locks = globalThis.navigator?.locks
    return locks ? locks.request(key, work) : work()
  }

  private check(id: string, expected?: Revision) {
    if (!matches(expected, this.source(id))) throw new CanvasConflictError()
    return expected
  }

  private write(
    id: string,
    name: string,
    value: EditorDocumentSnapshotV1 | null,
    previous?: Revision,
    updatedAt = Math.max(Date.now(), (previous?.updatedAt ?? 0) + 1)
  ) {
    name = projectName(name)
    if (!name) throw new TypeError('画布名称须为 1 至 60 个字符')
    const snapshot = parseEditorSnapshot(value)
    if (!snapshot) throw new TypeError('画布数据损坏')
    const raw = JSON.stringify({ ...snapshot, name, updatedAt })
    this.store.setItem(this.key(id), raw)
    const revision = { raw, legacy: false, name, updatedAt }
    if (!previous || matches(this.loaded.get(id), previous))
      this.loaded.set(id, revision)
    if (previous?.legacy && this.store.getItem(LEGACY_KEY) === previous.raw)
      this.store.removeItem(LEGACY_KEY)
    return { revision, snapshot }
  }

  load(id: string) {
    return this.locked(id, () => {
      const source = this.source(id)
      if (source.raw === null && id !== 'default')
        throw new CanvasConflictError()
      const { revision, snapshot } = decode(id, source)
      if (!snapshot) throw new TypeError('画布数据损坏')
      this.loaded.set(id, revision)
      if (source.legacy) {
        try {
          this.write(id, revision.name, snapshot, revision, revision.updatedAt)
        } catch {
          // Quota can prevent storing both keys at once. Keep the readable
          // original as our baseline and retry migration on the next save.
        }
      }
      return snapshot
    })
  }

  save(id: string, snapshot: EditorDocumentSnapshotV1) {
    return this.locked(id, () => {
      const base = this.check(id, this.loaded.get(id))
      this.write(id, base.name, snapshot, base)
    })
  }

  async create(name: string, snapshot = empty()): Promise<CanvasProject> {
    const id = getUUID()
    return this.locked(id, () => {
      if (this.readRaw(id) !== null) throw new CanvasConflictError()
      return describe(id, this.write(id, name, snapshot))
    })
  }

  rename(project: CanvasProject, name: string) {
    const { id } = project
    return this.locked(id, () => {
      const base = this.check(id, listed.get(project)?.revision)
      this.write(id, name, decode(id, base).snapshot, base)
    })
  }

  remove(project: CanvasProject) {
    const { id } = project
    return this.locked(id, () => {
      const base = this.check(id, listed.get(project)?.revision)
      if (id === 'default' && !project.damaged)
        throw new TypeError('不能删除默认画布')
      this.store.removeItem(base.legacy ? LEGACY_KEY : this.key(id))
      this.loaded.delete(id)
    })
  }
}
