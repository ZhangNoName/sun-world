import { createMemoryRouter, RouterProvider } from 'react-router'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  ElementType,
  LocalCanvasProjects,
  LocalStorageDocumentRepository,
  type EditorDocumentSnapshotV1,
} from '@sun-world/editor'
import { ThemeProvider } from '@/shared/design/theme'
import { EditorCanvasPage } from './EditorCanvasPage'

const artwork: EditorDocumentSnapshotV1 = {
  version: 1,
  children: [
    {
      id: 'poster',
      name: '封面背景',
      type: ElementType.Rect,
      parentId: 'root',
      visible: true,
      locked: false,
      width: 72,
      height: 48,
      transform: { a: 1, b: 0, c: 0, d: 1, e: 3, f: 6 },
      children: [],
    },
  ],
}

function openList() {
  const router = createMemoryRouter(
    [{ path: '/canvas', element: <EditorCanvasPage /> }],
    { initialEntries: ['/canvas?view=projects'] }
  )
  render(
    <ThemeProvider>
      <RouterProvider router={router} />
    </ThemeProvider>
  )
  return router
}

const button = (name: string) => screen.getByRole('button', { name })
const nameField = () => screen.getByRole('textbox', { name: '画布名称' })
const openLink = (name: string) =>
  screen.getByRole('link', { name: '打开 ' + name })

async function manage(project: string, action: string) {
  await userEvent.click(button('管理 ' + project))
  fireEvent.click(await screen.findByRole('menuitem', { name: action }))
  return screen.findByRole('dialog')
}

beforeEach(() => {
  // Router navigation uses the Node Request constructor with a jsdom signal.
  vi.stubGlobal(
    'Request',
    class extends Request {
      constructor(input: RequestInfo | URL, init?: RequestInit) {
        super(input, { ...init, signal: undefined })
      }
    }
  )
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
    translate() {},
    transform() {},
    fillRect() {},
    restore() {},
  } as unknown as CanvasRenderingContext2D)
})

afterEach(() => vi.unstubAllGlobals())

it('rejects invalid names and opens the newly stored canvas on keyboard submission', async () => {
  const user = userEvent.setup()
  const repo = new LocalCanvasProjects()
  const router = openList()
  expect(screen.getByRole('link', { name: '返回工具箱' })).toHaveAttribute(
    'href',
    '/tools'
  )
  expect(openLink('默认画布')).toHaveAttribute('href', '/canvas')
  fireEvent.click(button('新建画布'))
  await screen.findByRole('dialog', { name: '新建画布' })
  for (const value of ['    ', '稿'.repeat(61)]) {
    fireEvent.change(nameField(), { target: { value } })
    fireEvent.click(button('创建并打开'))
    expect(screen.getByRole('alert')).toHaveTextContent('1 到 60 个字符')
    expect(repo.list()).toHaveLength(1)
  }
  await user.clear(nameField())
  await user.type(nameField(), '  展板  {Enter}')
  await screen.findByRole('heading', { name: '展板', level: 1 })
  const [created] = repo.list()
  expect(created).toMatchObject({ name: '展板', layerCount: 0 })
  expect(router.state.location.search).toBe('?doc=' + created.id)
  expect(repo.readRaw('default')).toBeNull()
})

it('renames in place and opens a copy with the same layers under a different id', async () => {
  const repo = new LocalCanvasProjects()
  const original = await repo.create('海报', artwork)
  const router = openList()
  expect(screen.getByText(/1 个图层/)).toBeVisible()
  await manage('海报', '重命名')
  expect(nameField()).toHaveValue('海报')
  fireEvent.change(nameField(), { target: { value: '  夏季海报  ' } })
  fireEvent.click(button('保存名称'))
  const renamed = await screen.findByRole('link', { name: '打开 夏季海报' })
  expect(renamed).toHaveAttribute('href', '/canvas?doc=' + original.id)
  const saved = repo.readRaw(original.id)
  await manage('夏季海报', '另存为副本')
  expect(nameField()).toHaveValue('夏季海报 副本')
  fireEvent.click(button('保存并打开'))
  await screen.findByRole('heading', { name: '夏季海报 副本', level: 1 })
  expect(button('封面背景')).toBeEnabled()
  const copy = repo.list().find((row) => row.name === '夏季海报 副本')!
  expect(copy.id).not.toBe(original.id)
  expect(router.state.location.search).toBe('?doc=' + copy.id)
  expect(await repo.load(copy.id)).toEqual(artwork)
  expect(repo.readRaw(original.id)).toBe(saved)
})

it('searches beyond the first page, resets the limit and protects the default canvas', async () => {
  const repo = new LocalCanvasProjects()
  for (let i = 0; i < 13; ++i) await repo.create('Canvas-' + i + '-草稿')
  const hidden = repo.list()[12].name
  openList()
  const links = () => screen.getAllByRole('link', { name: /^打开 / })
  expect(links()).toHaveLength(12)
  const search = screen.getByRole('searchbox', { name: '查找画布' })
  fireEvent.change(search, {
    target: { value: ' ' + hidden.toUpperCase() + ' ' },
  })
  expect(links()).toEqual([openLink(hidden)])
  fireEvent.change(search, { target: { value: '不存在' } })
  expect(screen.getByText(/没有匹配的画布/)).toBeVisible()
  fireEvent.click(button('Clear input'))
  expect(links()).toHaveLength(12)
  fireEvent.click(button('加载更多画布'))
  expect(links()).toHaveLength(14)
  expect(screen.queryByRole('button', { name: '加载更多画布' })).toBeNull()
  await userEvent.click(button('管理 默认画布'))
  expect(await screen.findByRole('menuitem', { name: '重命名' })).toBeVisible()
  expect(screen.getByRole('menuitem', { name: '另存为副本' })).toBeVisible()
  expect(screen.queryByRole('menuitem', { name: /删除/ })).toBeNull()
})

it('leaves the saved draft untouched on cancellation and deletes only on confirmation', async () => {
  const repo = new LocalCanvasProjects()
  const project = await repo.create('过期草稿', artwork)
  const raw = repo.readRaw(project.id)
  openList()
  expect(await manage('过期草稿', '删除')).toHaveTextContent(
    '「过期草稿」及其图层，删除后无法撤销'
  )
  fireEvent.click(button('取消'))
  expect(openLink('过期草稿')).toBeInTheDocument()
  expect(repo.readRaw(project.id)).toBe(raw)
  await manage('过期草稿', '删除')
  fireEvent.click(button('确认删除'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(repo.readRaw(project.id)).toBeNull()
  expect(screen.queryByRole('link', { name: '打开 过期草稿' })).toBeNull()
  expect(openLink('默认画布')).toBeInTheDocument()
})

it('requires a successful raw backup before clearing a damaged default', async () => {
  const raw = '{"version":1,"data":[{"name":"不完整的草稿"'
  localStorage.setItem('editor-data', raw)
  const create = vi.fn((_blob: Blob | MediaSource) => 'blob:canvas')
  const revoke = vi.fn()
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = create
      static revokeObjectURL = revoke
    }
  )
  const download = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(() => {})
  openList()
  expect(screen.queryByRole('link', { name: '打开 默认画布' })).toBeNull()
  await manage('默认画布', '备份与删除')
  expect(button('确认删除')).toBeDisabled()
  create.mockImplementationOnce(() => {
    throw new Error('download failed')
  })
  fireEvent.click(button('下载原始数据'))
  expect(screen.getByRole('alert')).toHaveTextContent('原始数据读取失败')
  expect(button('确认删除')).toBeDisabled()
  fireEvent.click(button('下载原始数据'))
  expect(download).toHaveBeenCalledTimes(1)
  expect(download.mock.contexts[0]).toMatchObject({
    href: 'blob:canvas',
    download: 'canvas-default.txt',
  })
  expect(revoke).toHaveBeenCalledWith('blob:canvas')
  const backup = create.mock.calls[1][0] as Blob
  const text = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(backup)
  })
  expect(text).toBe(raw)
  expect(localStorage.getItem('editor-data')).toBe(raw)
  expect(button('确认删除')).toBeEnabled()
  fireEvent.click(button('确认删除'))
  await screen.findByRole('link', { name: '打开 默认画布' })
  expect(localStorage.getItem('editor-data')).toBeNull()
})

it.each([
  ['重命名', '保存名称'],
  ['删除', '确认删除'],
])(
  'rejects a stale %s dialog when another tab updates the list',
  async (action, confirm) => {
    const other = new LocalCanvasProjects()
    const project = await other.create('共享底稿', artwork)
    openList()
    await manage('共享底稿', action)
    if (action === '重命名')
      fireEvent.change(nameField(), { target: { value: '过期名称' } })
    await other.rename(project, '另一窗口的修改')
    const key = new LocalStorageDocumentRepository(localStorage).keyFor(
      project.id
    )
    fireEvent(window, new StorageEvent('storage', { key }))
    expect(screen.getByText('另一窗口的修改')).toBeInTheDocument()
    fireEvent.click(button(confirm))
    expect(await screen.findByRole('alert')).toHaveTextContent('其他窗口更改')
    fireEvent.click(button('取消'))
    expect(openLink('另一窗口的修改')).toBeInTheDocument()
    expect(await other.load(project.id)).toEqual(artwork)
  }
)

function denyStorage() {
  return vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('unavailable', 'SecurityError')
  })
}

it('blocks creation while browser storage is inaccessible and retries without losing existing projects', async () => {
  const repo = new LocalCanvasProjects()
  await repo.create('存档', artwork)
  const denied = denyStorage()
  try {
    openList()
    expect(screen.getByRole('alert')).toHaveTextContent('无法读取本机项目')
    expect(button('新建画布')).toBeDisabled()
  } finally {
    denied.mockRestore()
  }
  fireEvent.click(button('重试'))
  expect(openLink('存档')).toBeInTheDocument()
  expect(button('新建画布')).toBeEnabled()
})

it('preserves the entered name after losing storage permission and lets the user retry', async () => {
  const repo = new LocalCanvasProjects()
  const project = await repo.create('插画', artwork)
  const saved = repo.readRaw(project.id)
  openList()
  await manage('插画', '重命名')
  fireEvent.change(nameField(), { target: { value: '插画定稿' } })
  const denied = denyStorage()
  try {
    fireEvent.click(button('保存名称'))
    expect(await screen.findByRole('alert')).toHaveTextContent('存储权限')
  } finally {
    denied.mockRestore()
  }
  expect(repo.readRaw(project.id)).toBe(saved)
  expect(nameField()).toHaveValue('插画定稿')
  fireEvent.click(button('保存名称'))
  await screen.findByRole('link', { name: '打开 插画定稿' })
  expect(await repo.load(project.id)).toEqual(artwork)
})
