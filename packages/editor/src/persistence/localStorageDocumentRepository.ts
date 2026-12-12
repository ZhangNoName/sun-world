import type { EditorDocumentSnapshotV1 } from '../document/editorDocument'
import { parseEditorSnapshot } from '../document/snapshot'
import type { DocumentRepository } from './documentRepository'

const DEFAULT_PREFIX = 'sun-world:editor:v1:'
const LEGACY_KEY = 'editor-data'

export class LocalStorageDocumentRepository implements DocumentRepository {
  constructor(
    private readonly storage: Storage = localStorage,
    private readonly keyPrefix = DEFAULT_PREFIX
  ) {}

  keyFor(documentId: string): string {
    return `${this.keyPrefix}${encodeURIComponent(documentId)}`
  }

  async load(documentId: string): Promise<EditorDocumentSnapshotV1 | null> {
    const raw = this.storage.getItem(this.keyFor(documentId))
    if (raw !== null) return this.parse(raw)
    if (documentId !== 'default') return null
    return this.migrateLegacy()
  }

  async save(
    documentId: string,
    snapshot: EditorDocumentSnapshotV1
  ): Promise<void> {
    if (!parseEditorSnapshot(snapshot)) {
      throw new TypeError('Invalid editor document snapshot')
    }
    this.storage.setItem(this.keyFor(documentId), JSON.stringify(snapshot))
  }

  private parse(raw: string): EditorDocumentSnapshotV1 | null {
    try {
      const value: unknown = JSON.parse(raw)
      return parseEditorSnapshot(value)
    } catch {
      return null
    }
  }

  private async migrateLegacy(): Promise<EditorDocumentSnapshotV1 | null> {
    const raw = this.storage.getItem(LEGACY_KEY)
    if (raw === null) return null
    try {
      const legacy: unknown = JSON.parse(raw)
      const snapshot = parseEditorSnapshot(legacy)
      if (!snapshot) return null
      await this.save('default', snapshot)
      this.storage.removeItem(LEGACY_KEY)
      return snapshot
    } catch {
      return null
    }
  }
}
