import type { SunMarkdownHeading } from './types'

export const headingIdSuffix = /\s+\{#([a-z][a-z0-9-]*)\}\s*$/

export function slugifyHeading(value: string) {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/(^-|-$)/g, '')
}

export function indexMarkdownHeadings(content: string) {
  const headings = new Map<number, SunMarkdownHeading>()
  let fenced = false
  content.split(/\r?\n/).forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      fenced = !fenced
      return
    }
    if (fenced) return
    const match = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (!match) return
    const label = match[2]?.trim() ?? ''
    const explicitId = label.match(headingIdSuffix)?.[1]
    const text = label.replace(headingIdSuffix, '')
    headings.set(index + 1, {
      id: explicitId ?? '',
      text,
      level: match[1]!.length,
    })
  })
  const reservedIds = new Set(
    [...headings.values()].map(({ id }) => id).filter(Boolean)
  )
  const counts = new Map<string, number>()
  const usedIds = new Set<string>()
  for (const heading of headings.values()) {
    const explicitId = heading.id
    const slug = slugifyHeading(heading.text) || 'heading'
    const count = (counts.get(slug) ?? 0) + 1
    counts.set(slug, count)
    const baseId = explicitId || `${slug}-${count}`
    let id = baseId
    let duplicate = 1
    while (usedIds.has(id) || (!explicitId && reservedIds.has(id))) {
      id = `${baseId}-${++duplicate}`
    }
    usedIds.add(id)
    heading.id = id
  }
  return headings
}

export function flattenMarkdownHeadings(content: string): SunMarkdownHeading[] {
  return [...indexMarkdownHeadings(content).values()]
}

export function buildHeadingTree(content: string): SunMarkdownHeading[] {
  const roots: SunMarkdownHeading[] = []
  const stack: SunMarkdownHeading[] = []
  for (const heading of flattenMarkdownHeadings(content)) {
    const node = { ...heading, children: [] }
    while (stack.length && stack.at(-1)!.level >= node.level) stack.pop()
    const parent = stack.at(-1)
    if (parent) parent.children!.push(node)
    else roots.push(node)
    stack.push(node)
  }
  return roots
}
