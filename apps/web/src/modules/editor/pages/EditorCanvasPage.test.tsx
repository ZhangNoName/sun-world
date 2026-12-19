import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'

import {
  ElementType,
  LocalCanvasProjects,
  LocalStorageDocumentRepository,
  type EditorDocumentNodeSnapshot,
} from '@sun-world/editor'
import { downloadUrl } from '@/util/function'

import { createMemoryRouter, RouterProvider } from 'react-router'
import { ThemeProvider } from '@/shared/design/theme'

import { EditorCanvasPage } from './EditorCanvasPage'

vi.mock('@/util/function', () => ({ downloadUrl: vi.fn() }))

const repository = new LocalStorageDocumentRepository(localStorage)

function rectangle(id: string): EditorDocumentNodeSnapshot {
  return {
    id,
    name: id,
    type: ElementType.Rect,
    visible: true,
    locked: false,
    parentId: 'root',
    width: 100,
    height: 80,
    transform: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    children: [],
  }
}

async function savedWidths() {
  const document = await repository.load('default')
  return document?.children.map(({ width }) => width)
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const width = () => screen.getByRole('spinbutton', { name: '宽度' })

function setWidth(value: string) {
  const field = width()
  fireEvent.change(field, { target: { value } })
  fireEvent.blur(field)
}

function renderCanvas(route = '/canvas') {
  const router = createMemoryRouter(
    [{ path: '/canvas', element: <EditorCanvasPage /> }],
    { initialEntries: ['/canvas?view=projects', route], initialIndex: 1 }
  )
  render(
    <ThemeProvider>
      <RouterProvider router={router} />
    </ThemeProvider>
  )
  return router
}

beforeEach(async () => {
  vi.stubGlobal(
    'Request',
    class extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, { ...init, signal: undefined })
      }
    }
  )
  // Keep the real editor, history and browser storage. Only skip drawing in jsdom.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    transform() {},
    fillRect() {},
  } as unknown as CanvasRenderingContext2D)
  await repository.save('default', {
    version: 1,
    children: [rectangle('A'), rectangle('B')],
  })
})

afterEach(() => vi.unstubAllGlobals())

it('shows frontmost layers first, retains multiple selections and persists a reordered stack', async () => {
  await repository.save('default', {
    version: 1,
    children: ['A', 'B', 'C', 'D'].map((id) => ({
      ...rectangle(id),
      locked: id === 'D',
    })),
  })
  renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'B' }))
  fireEvent.click(button('A'), { shiftKey: true })
  const tree = () =>
    screen.getAllByRole('treeitem').map((item) => item.textContent)
  expect(tree()).toEqual(['D（已锁定）', 'C', 'B', 'A'])
  expect(button('D（已锁定）')).toBeDisabled()
  expect(button('后移一层')).toBeDisabled()
  fireEvent.click(button('前移一层'))
  expect(tree()).toEqual(['D（已锁定）', 'B', 'A', 'C'])
  expect(button('前移一层')).toBeDisabled()
  expect(screen.getAllByRole('treeitem', { selected: true })).toHaveLength(2)
  fireEvent.click(button(/撤销/))
  expect(tree()).toEqual(['D（已锁定）', 'C', 'B', 'A'])
  fireEvent.click(button(/重做/))
  fireEvent.click(button('保存'))
  await screen.findByText('已保存')
  expect(
    (await repository.load('default'))?.children.map((item) => item.id)
  ).toEqual(['C', 'A', 'B', 'D'])
  fireEvent.click(button('后移一层'))
  expect(tree()).toEqual(['D（已锁定）', 'C', 'B', 'A'])
})

it('validates a file, requires explicit confirmation and lets an import be undone before saving', async () => {
  renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  setWidth('205')
  fireEvent.click(button('文件'))
  const upload = (text: string) => {
    const file = Object.assign(new File([text], 'new.json'), {
      text: async () => text,
    })
    fireEvent.change(screen.getByLabelText('导入画布 JSON'), {
      target: { files: [file] },
    })
  }
  await screen.findByLabelText('导入画布 JSON')
  upload('{')
  expect(await screen.findByRole('alert')).toHaveTextContent('无法读取文件')
  upload('{"version":1,"children":[{}]}')
  await screen.findByText(/图层数据无效/)
  expect(screen.queryByText('确认覆盖')).toBeNull()
  const json = JSON.stringify({ version: 1, children: [rectangle('C')] })
  upload(json)
  fireEvent.click(await screen.findByRole('button', { name: '取消' }))
  expect(screen.getByText('A')).toBeInTheDocument()
  upload(json)
  const confirm = await screen.findByRole('button', { name: '确认覆盖' })
  fireEvent.keyDown(confirm, { key: 'Delete' })
  expect(screen.getByText('A')).toBeInTheDocument()
  fireEvent.click(confirm)
  fireEvent.click(await screen.findByRole('button', { name: 'C' }))
  expect(width()).toHaveValue(100)
  expect(screen.getByText('未保存')).toBeInTheDocument()
  expect(await savedWidths()).toEqual([100, 100])
  fireEvent.click(button(/撤销/))
  fireEvent.click(button('A'))
  expect(width()).toHaveValue(205)
  fireEvent.click(button(/重做/))
  fireEvent.click(button('C'))
  setWidth('230')
  fireEvent.click(button('保存'))
  await screen.findByText('已保存')
  expect(await savedWidths()).toEqual([230])
})

it('exports unsaved JSON and releases the download URL without changing storage', async () => {
  const download = vi.fn(() => 'blob:canvas')
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = download
      static revokeObjectURL = vi.fn()
    }
  )
  renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  setWidth('225')
  fireEvent.click(button('文件'))
  fireEvent.click(await screen.findByRole('button', { name: '导出 JSON' }))
  expect(downloadUrl).toHaveBeenCalledWith('blob:canvas', 'canvas.json')
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:canvas')
  const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob
  const json = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsText(blob)
  })
  expect(JSON.parse(json)).toMatchObject({
    version: 1,
    children: [
      { id: 'A', width: 225 },
      { id: 'B', width: 100 },
    ],
  })
  expect(await savedWidths()).toEqual([100, 100])
})

it('offers editable JSON after a PNG encoding failure and retries PNG export', async () => {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:png')
      static revokeObjectURL = vi.fn()
    }
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform() {},
    save() {},
    translate() {},
    transform() {},
    fillRect() {},
    restore() {},
  } as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementationOnce((complete) => complete(null))
    .mockImplementationOnce((complete) =>
      complete(new Blob([], { type: 'image/png' }))
    )
  renderCanvas()
  await screen.findByRole('button', { name: 'A' })
  fireEvent.click(button('文件'))
  fireEvent.click(await screen.findByRole('button', { name: '导出 PNG' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('导出失败')
  expect(button('导出 JSON')).toBeEnabled()
  fireEvent.click(button('导出 PNG'))
  await waitFor(() =>
    expect(downloadUrl).toHaveBeenCalledWith('blob:png', 'canvas.png')
  )
  expect(screen.queryByRole('alert')).toBeNull()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:png')
})

it('writes to the actual single selection after a toggle and keeps undo and redo in sync', async () => {
  renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  fireEvent.click(button('B'), { shiftKey: true })
  expect(screen.getByText('已选择 2 个图层')).toBeVisible()
  expect(screen.getAllByRole('treeitem', { selected: true })).toHaveLength(2)
  expect(screen.queryByRole('spinbutton', { name: '宽度' })).toBeNull()
  fireEvent.click(button('B'), { ctrlKey: true })
  expect(screen.getByRole('treeitem', { selected: true })).toHaveTextContent(
    'A'
  )
  expect(screen.getByRole('textbox', { name: '名称' })).toHaveValue('A')
  setWidth('240')
  expect(width()).toHaveValue(240)
  fireEvent.click(button(/撤销/))
  expect(width()).toHaveValue(100)
  fireEvent.click(button(/重做/))
  expect(width()).toHaveValue(240)
  fireEvent.click(button('保存'))
  await waitFor(() => expect(screen.getByText('已保存')).toBeVisible())
  expect(await savedWidths()).toEqual([240, 100])
  fireEvent.click(button('A'), { metaKey: true })
  expect(screen.queryByRole('treeitem', { selected: true })).toBeNull()
  expect(screen.queryByRole('spinbutton', { name: '宽度' })).toBeNull()
  expect(screen.getByText('选择图层后可编辑几何属性。')).toBeVisible()
})

it.each(['toolbar', 'keyboard'])(
  'keeps changes and retries a failed %s save after storage fills up',
  async (source) => {
    renderCanvas()
    fireEvent.click(await screen.findByRole('button', { name: 'A' }))
    setWidth('240')
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new DOMException('storage full', 'QuotaExceededError')
    })
    if (source === 'toolbar') fireEvent.click(button('保存'))
    else fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(await screen.findByRole('alert')).toHaveTextContent('未保存')
    expect(width()).toHaveValue(240)
    expect(await savedWidths()).toEqual([100, 100])
    setWidth('260')
    fireEvent.click(button('重试保存'))
    expect(await screen.findByText('已保存')).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(await savedWidths()).toEqual([260, 100])
    fireEvent.click(button(/撤销/))
    expect(screen.queryByText('已保存')).toBeNull()
  }
)

const backToProjects = () =>
  fireEvent.click(screen.getByRole('link', { name: '返回画布项目' }))
const canUnload = () =>
  window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

it('protects unblurred input on reload, shortcut save and browser back', async () => {
  const router = renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  width().focus()
  fireEvent.change(width(), { target: { value: '217' } })
  expect(canUnload()).toBe(false)
  fireEvent.keyDown(width(), { key: 's', ctrlKey: true })
  await screen.findByText('已保存')
  expect(await savedWidths()).toEqual([217, 100])
  // The saved label commits before the effect removes the unload listener.
  await waitFor(() => expect(canUnload()).toBe(true))
  width().focus()
  fireEvent.change(width(), { target: { value: '230' } })
  await act(async () => {
    await router.navigate(-1)
  })
  fireEvent.click(await screen.findByRole('button', { name: '保存并离开' }))
  await screen.findByRole('heading', { name: '画布项目' })
  expect(await savedWidths()).toEqual([230, 100])
  expect(canUnload()).toBe(true)
})

it('guards unsaved edits when returning directly to the toolbox', async () => {
  renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  setWidth('172')
  const back = screen.getByRole('link', { name: '返回工具箱' })
  expect(back).toHaveAttribute('href', '/tools')
  fireEvent.click(back)
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(width()).toHaveValue(172)
})

it('stays on the document after failed save on departure and permits retry', async () => {
  renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  setWidth('172')
  backToProjects()
  fireEvent.click(await screen.findByRole('button', { name: '继续编辑' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(width()).toHaveValue(172)
  backToProjects()
  const leave = await screen.findByRole('button', { name: '保存并离开' })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  fireEvent.click(leave)
  await waitFor(() =>
    expect(screen.getByRole('dialog')).toHaveTextContent('剩余空间')
  )
  expect(await savedWidths()).toEqual([100, 100])
  fireEvent.click(button('继续编辑'))
  fireEvent.click(await screen.findByRole('button', { name: '重试保存' }))
  await screen.findByText('已保存')
  expect(await savedWidths()).toEqual([172, 100])
})

it('discards only the outgoing changes and opens each document with a fresh selection and history', async () => {
  const other = await new LocalCanvasProjects().create('海报', {
    version: 1,
    children: [rectangle('独立')],
  })
  const router = renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  setWidth('161')
  backToProjects()
  fireEvent.click(await screen.findByRole('button', { name: '放弃修改' }))
  fireEvent.click(await screen.findByRole('link', { name: '打开 海报' }))
  const select = await screen.findByRole('button', { name: '独立' })
  expect(screen.queryByRole('treeitem', { selected: true })).toBeNull()
  expect(button(/撤销/)).toBeDisabled()
  expect(await savedWidths()).toEqual([100, 100])
  fireEvent.click(select)
  setWidth('222')
  fireEvent.click(button('另存为副本'))
  fireEvent.click(await screen.findByRole('button', { name: '保存并打开' }))
  await screen.findByRole('heading', { name: '海报 副本' })
  expect(screen.queryByText('离开这份画布？')).toBeNull()
  const id = new URLSearchParams(router.state.location.search).get('doc')!
  expect(id).not.toBe(other.id)
  expect((await repository.load(id))?.children[0].width).toBe(222)
  expect((await repository.load(other.id))?.children[0].width).toBe(100)
  expect(button(/撤销/)).toBeDisabled()
})

it('keeps a competing save intact and can rescue the unsaved version as a copy', async () => {
  const router = renderCanvas()
  fireEvent.click(await screen.findByRole('button', { name: 'A' }))
  setWidth('231')
  await repository.save('default', {
    version: 1,
    children: [rectangle('外部')],
  })
  fireEvent.click(button('保存'))
  expect(await screen.findByRole('alert')).toHaveTextContent('其他窗口已更改')
  expect(button('保存')).toBeDisabled()
  expect(canUnload()).toBe(false)
  fireEvent.click(button('另存为副本'))
  fireEvent.click(await screen.findByRole('button', { name: '保存并打开' }))
  await screen.findByRole('heading', { name: '默认画布 副本' })
  const id = new URLSearchParams(router.state.location.search).get('doc')!
  expect((await repository.load(id))?.children[0].width).toBe(231)
  expect((await repository.load('default'))?.children[0].id).toBe('外部')
  expect(canUnload()).toBe(true)
})

it.each([
  '?doc=invalid',
  '?doc=default&doc=default',
  '?doc=029e5da2-1d06-49bf-a581-ba5a6a5551ba',
  '',
])(
  'never overwrites a missing or damaged project at /canvas%s',
  async (search) => {
    const key = repository.keyFor('default')
    localStorage.setItem(key, '{')
    renderCanvas('/canvas' + search)
    await screen.findByRole('heading', { name: '无法打开画布' })
    expect(screen.queryByRole('button', { name: '保存' })).toBeNull()
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    expect(localStorage.getItem(key)).toBe('{')
    if (!search) {
      await repository.save('default', {
        version: 1,
        children: [rectangle('恢复')],
      })
      fireEvent.click(button('重新读取'))
      await screen.findByRole('button', { name: '恢复' })
    }
  }
)
