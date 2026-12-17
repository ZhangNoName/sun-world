import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  deleteArticleMedia,
  listArticleMedia,
  uploadArticleMedia,
  type ArticleMedia,
} from '../media-api'
import ArticleMediaDialog from './ArticleMediaDialog'

vi.mock('../media-api', () => ({
  mediaSource: (id: string) => '/blog-media/' + id,
  previewSource: (src: string) =>
    src.startsWith('/') ? '/preview' + src : src,
  deleteArticleMedia: vi.fn(),
  listArticleMedia: vi.fn(),
  uploadArticleMedia: vi.fn(),
}))

const image: ArticleMedia = {
  media_id: 'a'.repeat(32),
  filename: '树林.png',
  size: 123,
  media_type: 'image/png',
  created_at: '2026-12-11T12:34:56Z',
  in_use: false,
  published: false,
}
const src = '/blog-media/' + image.media_id
const file = new File(['forest'], image.filename, { type: image.media_type })
const link = 'https://images.example.org/photo(1).png?size=large'
const upload = vi.mocked(uploadArticleMedia)
const list = vi.mocked(listArticleMedia)
const remove = vi.mocked(deleteArticleMedia)

function openDialog(selection = '', initialFile?: File) {
  const onClose = vi.fn()
  const onInsert = vi.fn()
  const { unmount } = render(
    <ArticleMediaDialog {...{ selection, initialFile, onInsert, onClose }} />
  )
  return { onInsert, onClose, unmount }
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const click = (name: string | RegExp) => fireEvent.click(button(name))
const preview = () => screen.getByRole('img', { name: '图片预览' })
const alt = () => screen.getByRole('textbox', { name: '替代文字' })
const external = () => screen.getByRole('textbox', { name: 'HTTPS 图片地址' })

beforeEach(() => {
  upload.mockReset().mockResolvedValue(image)
  list.mockReset().mockResolvedValue([image])
  remove.mockReset().mockResolvedValue(null)
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL = vi.fn(() => 'blob:preview')
      static revokeObjectURL = vi.fn()
    }
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('validates local images before allocating a preview or sending a request', () => {
  const { onInsert } = openDialog()
  const choose = (selected: File) =>
    fireEvent.change(screen.getByLabelText(/选择图片/), {
      target: { files: [selected] },
    })
  choose(new File(['text'], 'photo.png', { type: 'text/plain' }))
  expect(screen.getByRole('alert')).toHaveTextContent('PNG、JPEG、WebP 或 GIF')
  choose(new File([], 'empty.gif', { type: 'image/gif' }))
  expect(screen.getByRole('alert')).toHaveTextContent('不能为空')
  const large = new File(['123'], 'large.webp', { type: 'image/webp' })
  Object.defineProperty(large, 'size', { value: 10 * 1024 * 1024 + 1 })
  choose(large)
  expect(screen.getByRole('alert')).toHaveTextContent('10 MiB')
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  expect(button('插入图片')).toBeDisabled()
  choose(file)
  expect(screen.queryByRole('alert')).toBeNull()
  expect(preview()).toHaveAttribute('src', 'blob:preview')
  expect(upload).not.toHaveBeenCalled()
  expect(onInsert).not.toHaveBeenCalled()
})

it('checks the pixel limit and prompts for a valid replacement on HTTP 422', async () => {
  upload.mockRejectedValueOnce({ status: 422 })
  openDialog('说明', file)
  const large = preview()
  Object.defineProperties(large, {
    naturalWidth: { value: 5001 },
    naturalHeight: { value: 4000 },
  })
  fireEvent.load(large)
  expect(screen.getByRole('alert')).toHaveTextContent('2000 万像素')
  expect(button('上传到我的图片')).toBeDisabled()
  const next = new File(['invalid'], 'photo.jpg', { type: 'image/jpeg' })
  fireEvent.change(screen.getByLabelText(/选择图片/), {
    target: { files: [next] },
  })
  const allowed = preview()
  Object.defineProperties(allowed, {
    naturalWidth: { value: 5000 },
    naturalHeight: { value: 4000 },
  })
  fireEvent.load(allowed)
  click('上传到我的图片')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '重新选择有效的图片'
  )
  expect(button('插入图片')).toBeDisabled()
  expect(alt()).toHaveValue('说明')
  expect(screen.queryByText('重试上传')).toBeNull()
  expect(upload).toHaveBeenCalledTimes(1)
})

it('keeps the file and description through retries and inserts the uploaded stable path only after successful preview', async () => {
  upload.mockRejectedValueOnce(new Error('internal reason'))
  const { onInsert } = openDialog('树叶上的阳光', file)
  expect(alt()).toHaveValue('树叶上的阳光')
  expect(button('上传到我的图片')).toBeDisabled()
  fireEvent.load(preview())
  click('上传到我的图片')
  expect(await screen.findByRole('alert')).toHaveTextContent('未能确认上传结果')
  expect(screen.queryByText(/internal reason/)).toBeNull()
  expect(alt()).toHaveValue('树叶上的阳光')
  click('重试上传')
  await screen.findByText('已上传到「我的图片」。')
  expect(upload).toHaveBeenLastCalledWith(file, expect.any(AbortSignal))
  await waitFor(() =>
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  )
  expect(preview()).toHaveAttribute('src', '/preview' + src)
  expect(button('插入图片')).toBeDisabled()
  fireEvent.error(preview())
  click('重试预览')
  fireEvent.load(preview())
  click('我的图片')
  await screen.findByText(image.filename)
  click('本地上传')
  fireEvent.load(preview())
  fireEvent.change(alt(), { target: { value: '树上的叶子' } })
  expect(onInsert).not.toHaveBeenCalled()
  click('插入图片')
  expect(onInsert).toHaveBeenCalledWith(src, '树上的叶子')
  expect(upload).toHaveBeenCalledTimes(2)
})

it('warns when an identical file is already public and reuses the stored reference', async () => {
  upload.mockResolvedValueOnce({ ...image, published: true, in_use: true })
  const { onInsert } = openDialog('![旧描述](' + link + ')', file)
  expect(alt()).toHaveValue('旧描述')
  fireEvent.load(preview())
  click('上传到我的图片')
  await screen.findByText(/相同图片，当前已公开/)
  fireEvent.load(preview())
  click('替换图片')
  expect(onInsert).toHaveBeenCalledWith(src, '旧描述')
})

it('cancels in-flight uploads, ignores late results and aborts again on unmount', async () => {
  const delayed = Promise.withResolvers<ArticleMedia>()
  upload
    .mockReturnValueOnce(delayed.promise)
    .mockReturnValueOnce(new Promise(() => {}))
  const { onInsert, unmount } = openDialog('', file)
  fireEvent.load(preview())
  click('上传到我的图片')
  expect(button('我的图片')).toBeDisabled()
  expect(screen.getByText('正在上传图片…')).toBeInTheDocument()
  click('取消上传')
  expect(upload.mock.calls[0][1].aborted).toBe(true)
  click('上传到我的图片')
  await act(async () => delayed.resolve(image))
  expect(button('插入图片')).toBeDisabled()
  expect(preview()).toHaveAttribute('src', 'blob:preview')
  unmount()
  expect(upload.mock.calls[1][1].aborted).toBe(true)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
  expect(onInsert).not.toHaveBeenCalled()
})

it('confirms each HTTPS preview before requesting an external image or enabling replacement', () => {
  const { onInsert } = openDialog('![森林\\[夏天\\]](<' + link + '>)')
  expect(alt()).toHaveValue('森林[夏天]')
  expect(external()).toHaveValue(link)
  expect(screen.queryByRole('img')).toBeNull()
  expect(button('替换图片')).toBeDisabled()
  click('确认预览外链')
  expect(preview()).toHaveAttribute('src', link)
  expect(preview()).toHaveAttribute('referrerpolicy', 'no-referrer')
  expect(button('替换图片')).toBeDisabled()
  fireEvent.load(preview())
  expect(button('替换图片')).toBeEnabled()
  for (const value of [
    'http://images.example.org',
    'https://bad address',
    'https://id:pw@images.example.org/a.png',
    '//images.example.org/img',
    'data:image/png;base64,YQ==',
  ]) {
    fireEvent.change(external(), { target: { value } })
    expect(button('确认预览外链')).toBeDisabled()
    expect(button('替换图片')).toBeDisabled()
  }
  const replacement = link + '&v=2'
  fireEvent.change(external(), { target: { value: replacement } })
  expect(screen.queryByRole('img')).toBeNull()
  click('确认预览外链')
  fireEvent.load(preview())
  click('替换图片')
  expect(onInsert).toHaveBeenCalledWith(replacement, '森林[夏天]')
  expect(list).not.toHaveBeenCalled()
})

it('retains the currently selected private image even when it is not on page one', async () => {
  list.mockResolvedValue([])
  const { onInsert } = openDialog('![旧描述](' + src + ')')
  await screen.findByText(/暂无图片/)
  expect(preview()).toHaveAttribute('src', '/preview' + src)
  fireEvent.load(preview())
  fireEvent.change(alt(), { target: { value: '新描述' } })
  click('替换图片')
  expect(onInsert).toHaveBeenCalledWith(src, '新描述')
})

it('paginates through images, indicates publication and references, and retries a failed page', async () => {
  const first = Array.from({ length: 12 }, (_, index) => ({
    ...image,
    media_id: index.toString(16).padStart(32, '0'),
    filename: '图片' + index + '.png',
    in_use: true,
    published: index === 0,
  }))
  list
    .mockResolvedValueOnce(first)
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce([image])
    .mockResolvedValueOnce(first)
  const { onInsert } = openDialog('秋景')
  click('我的图片')
  await screen.findByText('图片0.png')
  expect(list).toHaveBeenCalledWith(0, expect.any(AbortSignal))
  click(/图片0.png.*已公开.*已引用/)
  expect(screen.queryByText('删除所选图片')).toBeNull()
  click(/图片1.png.*私有.*已引用/)
  expect(screen.queryByText('删除所选图片')).toBeNull()
  click('下一页')
  await screen.findByText('读取图片失败。')
  click('重试')
  await screen.findByText(image.filename)
  expect(button('下一页')).toBeDisabled()
  click(/树林.png.*私有.*未引用/)
  expect(button(/树林.png/)).toHaveAttribute('aria-pressed', 'true')
  fireEvent.load(preview())
  click('上一页')
  await screen.findByText('图片0.png')
  expect(list.mock.calls.map(([offset]) => offset)).toEqual([0, 12, 12, 0])
  click('插入图片')
  expect(onInsert).toHaveBeenCalledWith(src, '秋景')
})

it('deletes only after confirmation and invalidates the selected image and any prior upload', async () => {
  const pending = Promise.withResolvers<null>()
  remove.mockReturnValueOnce(pending.promise)
  list.mockResolvedValueOnce([image]).mockResolvedValueOnce([])
  const { onInsert } = openDialog('', file)
  fireEvent.load(preview())
  click('上传到我的图片')
  await screen.findByText('已上传到「我的图片」。')
  click('我的图片')
  await screen.findByText(image.filename)
  click(/树林.png/)
  fireEvent.load(preview())
  click('删除所选图片')
  expect(screen.getByText(/删除后无法恢复/)).toHaveTextContent(image.filename)
  click('取消删除')
  expect(remove).not.toHaveBeenCalled()
  click('删除所选图片')
  click('确认删除')
  expect(button('正在删除…')).toBeDisabled()
  expect(remove).toHaveBeenCalledTimes(1)
  expect(remove).toHaveBeenCalledWith(image.media_id)
  await act(async () => pending.resolve(null))
  await screen.findByText(/暂无图片/)
  expect(button('插入图片')).toBeDisabled()
  expect(screen.queryByRole('img')).toBeNull()
  click('本地上传')
  expect(button('插入图片')).toBeDisabled()
  expect(preview()).toHaveAttribute('src', 'blob:preview')
  expect(onInsert).not.toHaveBeenCalled()
})

it('refreshes after a delete conflict instead of retrying stale confirmation', async () => {
  list
    .mockResolvedValueOnce([image])
    .mockResolvedValueOnce([{ ...image, in_use: true }])
  remove.mockRejectedValueOnce(new Error('internal'))
  openDialog()
  click('我的图片')
  await screen.findByText(image.filename)
  click(/树林.png/)
  click('删除所选图片')
  click('确认删除')
  expect(await screen.findByRole('alert')).toHaveTextContent('可能已被引用')
  expect(screen.queryByText('确认删除')).toBeNull()
  click('刷新列表')
  await screen.findByRole('button', { name: /树林.png.*已引用/ })
  expect(screen.queryByText('删除所选图片')).toBeNull()
})

it('aborts stale pages when changing source, and supports keyboard dismissal without inserting', async () => {
  const delayed = Promise.withResolvers<ArticleMedia[]>()
  list.mockReturnValueOnce(delayed.promise)
  const { onClose, onInsert } = openDialog('秋景')
  const user = userEvent.setup()
  const gallery = button('我的图片')
  gallery.focus()
  await user.keyboard('{Enter}')
  await screen.findByText('正在读取我的图片…')
  click('外部链接')
  expect(list.mock.calls[0][1].aborted).toBe(true)
  await act(async () => delayed.resolve([image]))
  expect(screen.queryByRole('img')).toBeNull()
  external().focus()
  await user.keyboard('{Escape}')
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
  expect(onInsert).not.toHaveBeenCalled()
})
