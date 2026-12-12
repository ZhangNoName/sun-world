import { createRef, useState } from 'react'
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
  AiComposer,
  type AiComposerHandle,
  type AiComposerProps,
} from '../index'

const models = [
  { id: 'vision', label: '图文' },
  { id: 'text', label: '文本' },
  { id: 'none', label: '无附件' },
]
const mode: AiComposerProps['attachmentMode'] = (id) => {
  if (id === 'vision') return 'image'
  return id === 'text' ? 'text' : 'none'
}

function setup(initial = 'text', maxFiles?: number) {
  const ref = createRef<AiComposerHandle>()
  const user = userEvent.setup()
  const send = vi.fn()
  function Composer({ id }: { id: string }) {
    const [value, setValue] = useState('')
    return (
      <AiComposer
        ref={ref}
        value={value}
        onValueChange={setValue}
        models={models}
        modelId={id}
        onModelChange={vi.fn()}
        attachmentMode={mode}
        maxFiles={maxFiles}
        canSubmitWithoutModel={(text, command) =>
          command === 'local' || text.startsWith('/观象')
        }
        commands={[
          { id: 'summary', label: '总结内容' },
          { id: 'local', label: '观象' },
        ]}
        onSubmit={send}
      />
    )
  }
  const { rerender } = render(<Composer id={initial} />)
  return {
    user,
    send,
    ref,
    switchModel: (id: string) => rerender(<Composer id={id} />),
  }
}
const picker = () => screen.getByLabelText('添加附件')
const editor = () => screen.getByRole('textbox')
const submit = () => screen.getByRole('button', { name: '发送消息' })
const remove = (name: string) =>
  screen.getByRole('button', { name: '移除 ' + name })
const paste = (...files: File[]) =>
  fireEvent.paste(editor(), { clipboardData: { files } })
const drop = (...files: File[]) =>
  fireEvent.drop(editor(), { dataTransfer: { files } })
const ready = () => waitFor(() => expect(submit()).toBeEnabled())

beforeEach(() => {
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

it('uses a single validation path for picker, paste and drop without swallowing text pastes', async () => {
  const { user, send } = setup()
  const files = ['说明.TXT', '表.csv', '内容.json'].map(
    (name) => new File(['文字'], name)
  )
  expect(picker()).toHaveAttribute('accept', '.txt,.md,.csv,.json')
  expect(picker()).toHaveAccessibleDescription(/UTF-8.*32 KiB.*3 MiB/)
  expect(paste()).toBe(true)
  expect(
    fireEvent.dragOver(editor(), { dataTransfer: { types: ['Files'] } })
  ).toBe(false)
  await user.upload(picker(), files[0])
  expect(paste(files[1])).toBe(false)
  expect(drop(files[2])).toBe(false)
  const notice = await screen.findByText(/附件随问题发给所选模型/)
  expect(notice).toHaveTextContent('请填写文字问题')
  expect(notice).toHaveTextContent('换模型后仅传历史文字，其中可能含附件内容')
  expect(submit()).toBeDisabled()
  drop(new File(['4'], '多余.md'))
  expect(screen.getByText(/最多添加 3 个/)).toBeVisible()
  paste(files[1])
  expect(screen.getByText(/重复文件/)).toBeVisible()
  await user.type(editor(), '总结一下')
  await ready()
  await user.click(submit())
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ files, markdown: '总结一下', modelId: 'text' })
  )
  expect(screen.queryByRole('list', { name: '附件' })).toBeNull()
})

it('keeps selected images and blocks keyboard submission across incompatible model or command changes', async () => {
  const { user, send, switchModel } = setup('vision')
  const photo = new File(['image'], '示例.jpeg', { type: 'image/jpeg' })
  expect(picker()).toHaveAccessibleDescription(/2 MiB.*2000 万像素/)
  await user.upload(picker(), photo)
  await user.type(editor(), '介绍一下')
  await ready()
  switchModel('text')
  expect(remove(photo.name)).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('移除图片或更换模型')
  expect(submit()).toBeDisabled()
  await user.keyboard('{Enter}')
  switchModel('none')
  expect(screen.queryByLabelText('添加附件')).toBeNull()
  expect(screen.getByRole('alert')).toHaveTextContent('不支持附件')
  fireEvent.submit(editor().closest('form')!)
  expect(send).not.toHaveBeenCalled()
  switchModel('vision')
  fireEvent.change(editor(), { target: { value: '/观象 黄历' } })
  expect(screen.queryByLabelText('添加附件')).toBeNull()
  expect(screen.getByRole('alert')).toHaveTextContent('指令不支持附件')
  expect(submit()).toBeDisabled()
  await user.click(remove(photo.name))
  expect(submit()).toBeEnabled()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')
})

it('blocks local commands while ordinary instruction templates can include files', async () => {
  const { user, send } = setup()
  const note = new File(['文档'], '笔记.md')
  await user.upload(picker(), note)
  await user.type(editor(), '/')
  await user.click(screen.getByRole('option', { name: /观象/ }))
  await user.type(editor(), '说明')
  expect(submit()).toBeDisabled()
  expect(screen.getByRole('alert')).toHaveTextContent('指令不支持附件')
  await user.click(screen.getByRole('button', { name: '移除命令 观象' }))
  await user.clear(editor())
  await user.type(editor(), '/')
  await user.click(screen.getByRole('option', { name: /总结内容/ }))
  await user.type(editor(), '总结')
  await ready()
  await user.click(submit())
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ commandId: 'summary', files: [note] })
  )
})

it('rejects invalid UTF-8 or binary text and cannot bypass checks through submit overrides', async () => {
  const { user, send, ref } = setup()
  const invalid = new File([new Uint8Array([0xc3, 0x28])], '编码.txt')
  await user.type(editor(), '读取')
  paste(invalid)
  expect(await screen.findByRole('alert')).toHaveTextContent(/编码.txt.*UTF-8/)
  expect(submit()).toBeDisabled()
  await user.click(remove(invalid.name))
  await act(async () => {
    expect(
      await ref.current?.submit({ files: [new File(['a\0b'], '空字符.md')] })
    ).toBe(false)
    expect(
      await ref.current?.submit({ files: [new File(['x'], '图.png')] })
    ).toBe(false)
    expect(
      await ref.current?.submit({
        files: [new File(['x'], '文.txt')],
        modelId: 'none',
      })
    ).toBe(false)
  })
  expect(send).not.toHaveBeenCalled()
})

it('enforces individual and combined byte limits with inclusive boundaries', async () => {
  const { user } = setup('vision')
  const sized = (name: string, size: number) =>
    new File([new Uint8Array(size)], name)
  const mib = 1024 * 1024
  drop(sized('空.txt', 0))
  expect(screen.getByText(/空文件/)).toBeVisible()
  drop(sized('文件.pdf', 1))
  expect(screen.getByText(/不支持此文件格式/)).toBeVisible()
  drop(sized('树'.repeat(157) + '.txt', 1))
  expect(screen.getByText(/160 个字符/)).toBeVisible()
  drop(sized('文本.txt', 32 * 1024 + 1))
  expect(screen.getByText(/文本不能超过 32 KiB/)).toBeVisible()
  drop(sized('长图.png', 2 * mib + 1))
  expect(screen.getByText(/图片不能超过 2 MiB/)).toBeVisible()
  drop(sized('照片.jpg', 2 * mib), sized('图片.webp', mib))
  await user.type(editor(), '描述图片')
  await ready()
  drop(sized('追加.png', 1))
  expect(screen.getByText(/合计不能超过 3 MiB/)).toBeVisible()
  expect(screen.queryByText('追加.png')).toBeNull()
  await user.click(remove('图片.webp'))
  paste(new File(['a'.repeat(32 * 1024)], '边界.md'))
  await ready()
  expect(remove('边界.md')).toBeVisible()
})

it('continues to honor maxFiles zero with an attachment policy', () => {
  setup('vision', 0)
  expect(screen.queryByLabelText('添加附件')).toBeNull()
  drop(new File(['test'], '附件.txt'))
  expect(screen.queryByRole('list', { name: '附件' })).toBeNull()
  expect(screen.getByRole('status')).toHaveTextContent(/仅支持文本/)
})
