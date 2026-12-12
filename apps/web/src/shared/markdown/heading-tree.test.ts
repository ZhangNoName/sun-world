import {
  buildHeadingTree,
  flattenMarkdownHeadings,
  slugifyHeading,
} from './heading-tree'

describe('heading tree', () => {
  it('creates stable unique ids and nested children', () => {
    expect(slugifyHeading('Hello, React!')).toBe('hello-react')
    expect(buildHeadingTree('# Intro\n## Setup\n## Setup\n### 中文')).toEqual([
      {
        id: 'intro-1',
        text: 'Intro',
        level: 1,
        children: [
          { id: 'setup-1', text: 'Setup', level: 2, children: [] },
          {
            id: 'setup-2',
            text: 'Setup',
            level: 2,
            children: [
              { id: 'heading-1', text: '中文', level: 3, children: [] },
            ],
          },
        ],
      },
    ])
  })

  it('keeps explicit ids when section titles change and hides their declarations', () => {
    expect(
      flattenMarkdownHeadings(
        '## 引用校验 {#citation-validation}\n### 失败分支 {#failure-handling}'
      )
    ).toEqual([
      { id: 'citation-validation', text: '引用校验', level: 2 },
      { id: 'failure-handling', text: '失败分支', level: 3 },
    ])
    expect(
      flattenMarkdownHeadings('## 换一个标题 {#citation-validation}')[0]?.id
    ).toBe('citation-validation')
  })

  it('keeps ids unique and ignores declarations inside code fences', () => {
    const headings = flattenMarkdownHeadings(
      '## One {#same}\n## Two {#same}\n```md\n## Example {#example}\n```'
    )
    expect(headings.map(({ id }) => id)).toEqual(['same', 'same-2'])
  })

  it('reserves explicit ids before generating ids for older headings', () => {
    expect(
      flattenMarkdownHeadings('## Intro\n## Details {#intro-1}').map(
        ({ id }) => id
      )
    ).toEqual(['intro-1-2', 'intro-1'])
  })
})
