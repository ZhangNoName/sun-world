import { render, screen } from '@testing-library/react'
import { vi } from 'vitest'

import { SunMarkdownPreview } from './SunMarkdownPreview'

describe('SunMarkdownPreview', () => {
  it('does not execute raw html and reports the rendered catalog', () => {
    const onCatalog = vi.fn()
    render(
      <SunMarkdownPreview
        content={'<script>alert(1)</script>\n# Safe'}
        onCatalog={onCatalog}
      />
    )
    expect(document.querySelector('script')).toBeNull()
    expect(screen.getByRole('heading', { name: 'Safe' })).toHaveAttribute(
      'id',
      'safe-1'
    )
    expect(onCatalog).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'safe-1', text: 'Safe' }),
    ])
  })

  it('keeps the catalog targets when the reader re-renders', () => {
    const content = '## 正文\n\n内容\n\n## 正文'
    const { rerender } = render(<SunMarkdownPreview content={content} />)

    rerender(<SunMarkdownPreview content={content} className="reading" />)

    expect(
      screen
        .getAllByRole('heading', { name: '正文' })
        .map((heading) => heading.id)
    ).toEqual(['heading-1', 'heading-2'])
  })

  it('renders explicit heading ids without displaying the declaration', () => {
    const onCatalog = vi.fn()
    const content = '## **引用校验** {#citation-validation}'
    const { rerender } = render(
      <SunMarkdownPreview content={content} onCatalog={onCatalog} />
    )
    rerender(<SunMarkdownPreview content={content} onCatalog={onCatalog} />)

    const heading = screen.getByRole('heading', { name: '引用校验' })
    expect(heading).toHaveAttribute('id', 'citation-validation')
    expect(heading.querySelector('strong')).toHaveTextContent('引用校验')
    expect(heading).not.toHaveTextContent('{#')
    expect(onCatalog).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'citation-validation' }),
    ])
  })

  it('renders both existing and newly uploaded absolute image URLs without rewriting them', () => {
    const previous = 'https://sunworld.site/static/imgs/original.png'
    const current = 'https://api.sunworld.site/static/imgs/upload.png'
    render(
      <SunMarkdownPreview
        content={`![原图](${previous})\n\n![新图](${current})`}
      />
    )
    expect(screen.getByRole('img', { name: '原图' })).toHaveAttribute(
      'src',
      previous
    )
    expect(screen.getByRole('img', { name: '新图' })).toHaveAttribute(
      'src',
      current
    )
  })

  it('wraps tables for scrolling and preserves column alignment', () => {
    render(
      <SunMarkdownPreview
        content={'| 来源 | 数量 |\n| :--- | ---: |\n| 已读文章 | 2 |'}
      />
    )

    const table = screen.getByRole('table')
    expect(table.parentElement).toHaveAttribute('data-slot', 'table-container')
    expect(table.closest('.sun-markdown-table')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '数量' })).toHaveStyle({
      textAlign: 'right',
    })
    expect(screen.getByRole('cell', { name: '2' })).toHaveStyle({
      textAlign: 'right',
    })
  })

  it('highlights JavaScript while preserving source text and escaping HTML', () => {
    const source =
      'const message = "<img src=x onerror=alert(1)>"\nreturn message\n'
    const { container } = render(
      <SunMarkdownPreview content={`\`\`\`js\n${source}\`\`\``} />
    )

    const code = container.querySelector('pre code')
    expect(code).toHaveTextContent('const message')
    expect(code?.textContent).toBe(source)
    expect(code?.querySelector('.token.keyword')).toHaveTextContent('const')
    expect(code?.querySelector('.token.string')).toHaveTextContent('<img')
    expect(container.querySelector('img')).toBeNull()
  })

  it.each([
    ['tsx', 'const label = <span>画布</span>'],
    ['nginx', 'location /canvas { try_files $uri /index.html; }'],
    ['bash', 'echo "$HOME"'],
    ['python', 'def width(): return 230'],
    ['yaml', 'canvas: true'],
  ])(
    'highlights %s code used in articles without altering the source',
    (language, source) => {
      const { container } = render(
        <SunMarkdownPreview
          content={['```' + language, source, '```'].join('\n')}
        />
      )
      const code = container.querySelector('pre code')
      expect(code?.textContent).toBe(source + '\n')
      expect(code?.querySelector('.token')).not.toBeNull()
    }
  )

  it.each(['', 'unknown-language'])(
    'keeps code readable when the language is %s',
    (language) => {
      const source = 'custom <tag> with values\n'
      const { container } = render(
        <SunMarkdownPreview content={`\`\`\`${language}\n${source}\`\`\``} />
      )

      expect(container.querySelector('pre code')?.textContent).toBe(source)
      expect(container.querySelector('tag')).toBeNull()
    }
  )
})
