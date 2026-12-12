import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BlogComments } from './BlogComments'
import { fetchBlogComments, submitBlogComment } from '../comments-api'

vi.mock('../comments-api', () => ({
  fetchBlogComments: vi.fn(),
  submitBlogComment: vi.fn(),
}))
const auth = vi.hoisted(() => ({ status: 'authenticated' }))
vi.mock('@/store/auth', () => ({
  useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth),
}))

function show() {
  return render(
    <MemoryRouter>
      <BlogComments blogId={1} />
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  auth.status = 'authenticated'
  vi.mocked(fetchBlogComments).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    page_size: 20,
  })
})

describe('BlogComments', () => {
  it('allows guests to read and returns to the article after login', async () => {
    auth.status = 'anonymous'
    show()
    expect(
      await screen.findByText('暂无已公开评论，欢迎分享你的看法。')
    ).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('href')).toBe(
      '/login?return_to=%2Fblog%2F1'
    )
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('submits trimmed text, prevents repeat submission, and explains moderation', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof submitBlogComment>>) => void
    vi.mocked(submitBlogComment).mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    show()
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '  Hello  ' },
    })
    fireEvent.click(screen.getByRole('button', { name: '提交评论' }))
    expect(
      screen.getByRole('button', { name: '提交中…' }).hasAttribute('disabled')
    ).toBe(true)
    expect(submitBlogComment).toHaveBeenCalledWith(1, 'Hello')
    await act(async () =>
      resolve({
        id: 1,
        blog_id: 1,
        author_name: 'Reader',
        content: 'Hello',
        status: 'pending',
        created_at: '2026-09-07T00:00:00Z',
      })
    )
    expect(await screen.findByText('评论已提交，审核通过后公开。')).toBeTruthy()
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('')
    expect(screen.queryByText('Hello')).toBeNull()
  })

  it('retains the draft after failure and supports retrying a failed read', async () => {
    vi.mocked(fetchBlogComments).mockRejectedValueOnce(new Error('offline'))
    vi.mocked(submitBlogComment).mockRejectedValue(new Error('limited'))
    show()
    fireEvent.click(await screen.findByRole('button', { name: '重试' }))
    await screen.findByText('暂无已公开评论，欢迎分享你的看法。')
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Keep this' },
    })
    fireEvent.click(screen.getByRole('button', { name: '提交评论' }))
    await waitFor(() => expect(screen.getByText(/内容已保留/)).toBeTruthy())
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(
      'Keep this'
    )
  })

  it('renders untrusted comments as text', async () => {
    vi.mocked(fetchBlogComments).mockResolvedValue({
      items: [
        {
          id: 1,
          blog_id: 1,
          author_name: 'Reader',
          content: '<script>alert(1)</script>',
          status: 'approved',
          created_at: '2026-09-07T00:00:00Z',
        },
      ],
      total: 1,
      page: 1,
      page_size: 20,
    })
    const { container } = show()
    expect(await screen.findByText('<script>alert(1)</script>')).toBeTruthy()
    expect(container.querySelector('script')).toBeNull()
  })
})
