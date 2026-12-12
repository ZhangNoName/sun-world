import { FillType } from './element.config'
import { ElementManager } from './elementManager'
import { GroupElement } from './group'
import { RectElement } from './react'
import { MemoryDocumentRepository } from '../persistence/memoryDocumentRepository'
import type { DocumentRepository } from '../persistence/documentRepository'

function rect(id: string, locked = false) {
  return new RectElement({
    id,
    name: id,
    width: 100,
    height: 80,
    locked,
    fill: { type: FillType.Solid, color: '#ff0000' },
  })
}

function group(id: string) {
  return new GroupElement({ id, name: id, width: 0, height: 0 })
}

describe('ElementManager model delegation', () => {
  beforeEach(() => localStorage.clear())

  it('removes selection for an entire deleted subtree', () => {
    const manager = new ElementManager()
    manager.add(group('group'))
    manager.add(rect('child'), 'group')
    manager.setSelectedElement('child')

    manager.remove('group')

    expect(manager.selectedIds).toEqual([])
    expect(manager.getById('child')).toBeUndefined()
  })

  it('excludes locked elements from canvas selection', () => {
    const manager = new ElementManager()
    manager.add(rect('locked', true))

    manager.setSelectedElement('locked')

    expect(manager.selectedIds).toEqual([])
  })

  it('drops only invalid selections on undo, delete and redo', () => {
    const manager = new ElementManager()
    manager.add(rect('one'))
    manager.add(rect('two'))
    manager.replaceSelection(['one', 'two'])
    const selection = vi.fn()
    manager.onSelectionChange(selection)
    manager.undo()
    expect(selection).toHaveBeenLastCalledWith(['one'])
    manager.redo()
    expect(manager.selectedIds).toEqual(['one'])
    manager.deleteSelectedElements()
    expect(selection).toHaveBeenLastCalledWith([])
    manager.undo()
    manager.replaceSelection(['one', 'two'])
    manager.redo()
    expect(manager.selectedIds).toEqual(['two'])
    expect(selection).toHaveBeenLastCalledWith(['two'])
  })

  it('refreshes tree names and clears the selection when the layer becomes locked', () => {
    const manager = new ElementManager()
    manager.add(rect('one'))
    manager.replaceSelection(['one'])
    const tree = vi.fn()
    manager.onHierarchyChange(tree)
    manager.updateElement('one', { name: 'Renamed' })
    expect(tree).toHaveBeenLastCalledWith([
      expect.objectContaining({ name: 'Renamed' }),
    ])
    manager.updateElement('one', { locked: true })
    expect(manager.selectedIds).toEqual([])
    manager.undo()
    manager.replaceSelection(['one'])
    expect(manager.selectedIds).toEqual(['one'])
    manager.redo()
    expect(manager.selectedIds).toEqual([])
  })

  it('rejects reparenting a node into its own descendant', () => {
    const manager = new ElementManager()
    manager.add(group('group'))
    manager.add(group('child'), 'group')

    manager.moveNode('group', 'child')

    expect(manager.getById('group')?.parentId).toBe('root')
    expect(manager.getById('child')?.parentId).toBe('group')
    expect(manager.tree[0]?.id).toBe('group')
  })

  it('moves contiguous and separated selections in paint order as one history entry', () => {
    const manager = new ElementManager()
    for (const id of 'abcdef') manager.add(rect(id))
    const order = () => manager.tree.map((item) => item.id).join('')
    manager.replaceSelection(['e', 'b', 'a'])
    expect(manager.moveSelection('forward')).toBe(true)
    expect(order()).toBe('cabdfe')
    expect(manager.selectedIds).toEqual(['e', 'b', 'a'])
    manager.undo()
    expect(order()).toBe('abcdef')
    manager.redo()
    expect(order()).toBe('cabdfe')
    expect(manager.moveSelection('backward')).toBe(true)
    expect(order()).toBe('abcdef')
    manager.undo()
    expect(order()).toBe('cabdfe')
  })

  it('preserves locked and hidden siblings, excludes their descendants and skips empty history entries', () => {
    const manager = new ElementManager()
    manager.add(rect('a'))
    manager.add(rect('locked', true))
    manager.add(rect('child'), 'locked')
    manager.add(rect('b'))
    manager.add(rect('hidden'))
    manager.updateElement('hidden', { visible: false })
    manager.add(rect('temp'))
    manager.undo()
    manager.replaceSelection(['child', 'b', 'hidden', 'a'])
    expect(manager.selectedIds).toEqual(['b', 'a'])
    expect(manager.canMoveSelection('forward')).toBe(false)
    expect(manager.moveSelection('forward')).toBe(false)
    expect(manager.moveSelection('backward')).toBe(false)
    expect(manager.canRedo).toBe(true)
    expect(manager.tree.map((node) => node.id)).toEqual([
      'a',
      'locked',
      'b',
      'hidden',
    ])
  })

  it('moves siblings in separate groups without reparenting and never moves a selected child twice', () => {
    const manager = new ElementManager()
    for (const id of ['g', 'h']) {
      manager.add(group(id))
      manager.add(rect(id + '1'), id)
      manager.add(rect(id + '2'), id)
    }
    const order = () =>
      manager.tree.map((node) => node.children.map((child) => child.id))
    manager.replaceSelection(['g1', 'h1'])
    manager.moveSelection('forward')
    expect(order()).toEqual([
      ['g2', 'g1'],
      ['h2', 'h1'],
    ])
    manager.undo()
    expect(order()).toEqual([
      ['g1', 'g2'],
      ['h1', 'h2'],
    ])
    manager.replaceSelection(['g1', 'g'])
    manager.moveSelection('forward')
    expect(order()).toEqual([
      ['h1', 'h2'],
      ['g1', 'g2'],
    ])
  })

  it('replaces a document atomically, preserving editing history on either side of the import', () => {
    const manager = new ElementManager()
    manager.add(rect('original'))
    manager.updateElement('original', { width: 170 })
    manager.replaceSelection(['original'])
    const incoming = new ElementManager()
    incoming.add(group('group'))
    incoming.add(rect('child'), 'group')
    incoming.updateElement('group', { x: 35, y: 40, rotation: 0.5 })
    const snapshot = incoming.exportSnapshot()
    const child = snapshot.children[0].children[0]
    child.opacity = 0.65
    for (const invalid of [
      { ...snapshot, version: 2 },
      { ...snapshot, children: [snapshot.children[0], snapshot.children[0]] },
      {
        ...snapshot,
        children: [{ ...child, parentId: 'root', width: Infinity }],
      },
      {
        ...snapshot,
        children: [{ ...child, parentId: 'root', fill: { type: 'invalid' } }],
      },
      {
        ...snapshot,
        children: [{ ...child, parentId: 'root', transform: {} }],
      },
      { ...snapshot, children: [child] },
    ]) {
      expect(manager.importSnapshot(invalid)).toBe(false)
      expect(manager.selectedIds).toEqual(['original'])
      expect(manager.getById('original')?.width).toBe(170)
    }
    expect(
      manager.importSnapshot({ version: 1, data: snapshot.children })
    ).toBe(true)
    expect(manager.selectedIds).toEqual([])
    expect(manager.exportSnapshot()).toEqual(snapshot)
    expect(manager.getById('child')?.worldMatrix).toEqual(
      incoming.getById('child')?.worldMatrix
    )
    manager.updateElement('child', { width: 45 })
    manager.undo()
    manager.undo()
    expect(manager.getById('original')?.width).toBe(170)
    manager.undo()
    expect(manager.getById('original')?.width).toBe(100)
    manager.redo()
    manager.redo()
    manager.redo()
    expect(manager.getById('child')?.width).toBe(45)
  })

  it('routes document mutations through undo and redo history', () => {
    const manager = new ElementManager()
    manager.add(rect('one'))
    expect(manager.canUndo).toBe(true)

    expect(manager.undo()).toBe(true)
    expect(manager.getById('one')).toBeUndefined()
    expect(manager.redo()).toBe(true)
    expect(manager.getById('one')).toBeDefined()

    manager.updateElement('one', { name: 'Renamed', width: 240 })
    expect(manager.getById('one')?.name).toBe('Renamed')
    manager.undo()
    expect(manager.getById('one')?.name).toBe('one')

    manager.setSelectedElement('one')
    expect(manager.deleteSelectedElements()).toBe(true)
    expect(manager.getById('one')).toBeUndefined()
    manager.undo()
    expect(manager.getById('one')).toBeDefined()
  })

  it('commits a continuous drag preview as one history entry', () => {
    const manager = new ElementManager()
    manager.add(rect('one'))
    manager.setSelectedElement('one')
    const before = manager.captureSelectedTransforms()

    manager.moveSelectedElement(10, 5)
    manager.moveSelectedElement(15, 20)
    expect(manager.commitSelectedTransforms(before)).toBe(true)
    expect(manager.getById('one')?.getPanelAttrs()).toMatchObject({
      x: 25,
      y: 25,
    })

    manager.undo()
    expect(manager.getById('one')?.getPanelAttrs()).toMatchObject({
      x: 0,
      y: 0,
    })
  })

  it('loads and saves through an injected document repository', async () => {
    const repository = new MemoryDocumentRepository()
    const source = new ElementManager()
    source.add(rect('persisted'))
    await source.saveDocument(repository, 'workspace-a')

    const restored = new ElementManager()
    expect(await restored.loadDocument(repository, 'workspace-a')).toBe(true)
    expect(restored.getAll().map((element) => element.id)).toEqual([
      'persisted',
    ])
    expect(restored.canUndo).toBe(false)
  })

  it('preserves in-memory state when repository loading fails', async () => {
    const repository: DocumentRepository = {
      load: async () => {
        throw new Error('load failed')
      },
      save: async () => undefined,
    }
    const manager = new ElementManager()
    manager.add(rect('local'))

    await expect(
      manager.loadDocument(repository, 'workspace-a')
    ).rejects.toThrow('load failed')
    expect(manager.getById('local')).toBeDefined()
  })

  it('notifies selection subscribers and releases them on unsubscribe', () => {
    const manager = new ElementManager()
    manager.add(rect('one'))
    manager.add(rect('two'))
    const listener = vi.fn()
    const unsubscribe = manager.onSelectionChange(listener)

    manager.replaceSelection(['one', 'two'])
    unsubscribe()
    manager.clearSelectedElement()

    expect(listener).toHaveBeenNthCalledWith(1, [])
    expect(listener).toHaveBeenNthCalledWith(2, ['one', 'two'])
    expect(listener).toHaveBeenCalledTimes(2)
  })
})
