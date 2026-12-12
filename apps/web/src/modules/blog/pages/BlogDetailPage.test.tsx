import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Link, MemoryRouter, Route, Routes } from 'react-router'

import { fetchBlogById } from '../api'
import { BlogDetailPage } from './BlogDetailPage'

vi.mock('../api')
vi.mock('@/shared/markdown', () => ({
  SunMarkdownPreview: ({ content }: { content: string }) => <p>{content}</p>,
}))

it.each(['/blog?id=1', '/blog/1', '/blog/1.html'])(
  'canonicalizes %s and clears the article and metadata when navigation fails',
  async (url) => {
    vi.mocked(fetchBlogById)
      .mockResolvedValueOnce({
        id: 1,
        title: '第一篇',
        abstract: '第一篇摘要',
        content: '第一篇正文',
        author: '作者',
        category: null,
        created_at: '2026-11-01',
        updated_at: '2026-11-01',
        comment_num: 0,
        revision: 0,
        byte_num: 5,
        view_num: 0,
        tag: [],
      })
      .mockRejectedValueOnce({ code: 'BLOG_NOT_FOUND' })
    const script = document.createElement('script')
    script.type = 'application/ld+json'
    script.dataset.ssg = 'true'
    document.head.append(script)
    render(
      <MemoryRouter initialEntries={[url]}>
        <Link to="/blog/2">下一篇</Link>
        <Routes>
          <Route path="/blog/:id?" element={<BlogDetailPage />} />
        </Routes>
      </MemoryRouter>
    )
    expect(await screen.findByText('第一篇正文')).toBeVisible()
    expect(fetchBlogById).toHaveBeenCalledWith('1')
    const canonical = () => document.head.querySelector('link[rel="canonical"]')
    await waitFor(() => {
      expect(canonical()).toHaveAttribute(
        'href',
        'https://blog.sunworld.site/blog/1'
      )
      expect(script.isConnected).toBe(false)
      expect(
        document.head.querySelector('script[data-json-ld]')
      ).toHaveTextContent('第一篇')
    })
    fireEvent.click(screen.getByText('下一篇'))
    expect(await screen.findByRole('alert')).toHaveTextContent('文章未找到')
    expect(screen.queryByText('第一篇正文')).toBeNull()
    await waitFor(() => {
      expect(document.title).not.toContain('第一篇')
      expect(canonical()).toHaveAttribute(
        'href',
        'https://blog.sunworld.site/blog/2'
      )
      expect(
        document.head.querySelector('script[type="application/ld+json"]')
      ).toBeNull()
      expect(
        document.head.querySelector('meta[name="robots"]')
      ).toHaveAttribute('content', 'noindex')
    })
  }
)

it('opens the article feed for an unqualified blog link', async () => {
  render(
    <MemoryRouter initialEntries={['/blog']}>
      <Routes>
        <Route path="/blog" element={<BlogDetailPage />} />
        <Route path="/home" element={<p>文章列表</p>} />
      </Routes>
    </MemoryRouter>
  )
  expect(await screen.findByText('文章列表')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})
