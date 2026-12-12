import { render, screen, waitFor } from '@testing-library/react'
import ArticleMetadata from './ArticleMetadata'

it('retains new ids between the publication receipt and the directory refresh', async () => {
  const edit = vi.fn()
  const props = {
    edit,
    categories: [{ id: 1, name: '技术' }],
    tags: [{ id: 1, name: '开发' }],
    disabled: false,
    blogId: 1,
  }
  const pending = {
    title: '初稿',
    abstract: '',
    author: '作者',
    content: '正文',
    category: null,
    tag: [],
    new_category: '随笔',
    new_tags: ['灵感'],
  }
  const document = {
    ...pending,
    category: 2,
    tag: [3],
    new_category: null,
    new_tags: [],
  }
  const page = render(<ArticleMetadata {...props} loaded doc={pending} />)
  page.rerender(<ArticleMetadata {...props} doc={document} loaded={false} />)
  expect(screen.queryByRole('button', { name: /移除失效/ })).toBeNull()
  expect(screen.getByRole('combobox', { name: '文章标签' })).toHaveTextContent(
    '标签 #3'
  )
  page.rerender(
    <ArticleMetadata
      {...props}
      doc={document}
      loaded
      categories={[...props.categories, { id: 2, name: '随笔' }]}
      tags={[...props.tags, { id: 3, name: '灵感' }]}
    />
  )
  expect(screen.getByRole('combobox', { name: '文章标签' })).toHaveTextContent(
    '灵感'
  )
  await waitFor(() => expect(edit).not.toHaveBeenCalled())
})
