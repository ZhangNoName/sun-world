import { render, screen } from '@testing-library/react'
import { SunMarkdownPreview } from '@/shared/markdown/SunMarkdownPreview'
import { API_BASE_URL } from '@/shared/config'
import { mediaSource, previewSource, publishedSource } from './media-source'

const key = 'ab'.repeat(16)
const src = mediaSource(key)
const api = API_BASE_URL.replace(/\/$/, '')

it('uses the private route only for the author and authorizes public images by article', () => {
  const text =
    '![庭院](' +
    src +
    ')\n\n![旧图](https://static.example.org/a.png)\n\n`![示例](' +
    src +
    ')`'
  const { rerender } = render(
    <SunMarkdownPreview imageSource={previewSource} content={text} />
  )
  expect(screen.getByAltText('庭院')).toHaveAttribute(
    'src',
    api + '/blogs/media/' + key + '/preview'
  )
  expect(screen.getByAltText('旧图')).toHaveAttribute(
    'src',
    'https://static.example.org/a.png'
  )
  expect(screen.queryByAltText('示例')).toBeNull()
  rerender(
    <SunMarkdownPreview
      imageSource={(url) => publishedSource(url, 7)}
      content={text}
    />
  )
  expect(screen.getByAltText('庭院')).toHaveAttribute(
    'src',
    api + '/blogs/7/media/' + key
  )
  expect(screen.getByAltText('庭院')).toHaveAttribute('loading', 'lazy')
  expect(screen.getByAltText('旧图')).toHaveAttribute(
    'referrerpolicy',
    'no-referrer'
  )
})

it('handles reference definitions and escaped paths without rewriting external or legacy URLs', () => {
  const text = '![图][ref]\n\n[ref]: /blog\\-media/' + key
  render(
    <SunMarkdownPreview
      content={text}
      imageSource={(url) => publishedSource(url, 8)}
    />
  )
  expect(screen.getByAltText('图')).toHaveAttribute(
    'src',
    api + '/blogs/8/media/' + key
  )
  for (const other of [
    'https://cdn.example.org' + src,
    '/static/imgs/a.png',
    src + 'x',
  ]) {
    expect(previewSource(other)).toBe(other)
    expect(publishedSource(other, 8)).toBe(other)
  }
})
