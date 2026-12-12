#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  buildApiUrl,
  extractApiData,
  readPublicArticleList,
  renderArticlePageHtml,
  renderHomePageHtml,
  renderPrivacyPolicyPageHtml,
  renderSitemapXml,
  routeToSsgOutputPath,
  safeArticleId,
  toSitemapEntries,
} from './web-ssg-utils.mjs'

const repoRoot = resolve(import.meta.dirname, '..')
const distDir = join(repoRoot, 'apps/web/dist')
const distIndexPath = join(distDir, 'index.html')
const distSpaPath = join(distDir, 'spa.html')
// Production serves current article documents and the article sitemap from the API.
// Only explicit snapshot builds need network access.
const apiBaseUrl = process.env.SUN_WORLD_SSG_API_BASE_URL?.trim()

async function main() {
  const indexHtml = await readFile(distIndexPath, 'utf8')

  await writeSpaShell(indexHtml)
  await writeArticleAppHead(indexHtml)
  await writeHomepage(indexHtml)
  await writePrivacyPolicy(indexHtml)
  await writeSitemap()
  const articles = apiBaseUrl ? await loadPublicArticles() : []
  await writeArticlePages(indexHtml, articles)

  console.log(
    `[ssg] Generated public pages: home, /home, /privacy, ${articles.length} article page(s), spa.html, sitemap-pages.xml`
  )
}

async function writeSpaShell(indexHtml) {
  await writeFile(distSpaPath, indexHtml)
}

// Keep the theme bootstrap, Vite entry, preloads and CSS bound to the running
// frontend image. The API supplies the document-specific metadata and content.
async function writeArticleAppHead(indexHtml) {
  const head = indexHtml.match(/<head>([\s\S]*?)<\/head>/i)?.[1] ?? ''
  const tags =
    head.match(/<script\b[^>]*>[\s\S]*?<\/script>|<link\b[^>]*>/gi) ?? []
  if (!tags.some((tag) => /<script\b[^>]*type="module"/i.test(tag))) {
    throw new Error('Article document is missing its built application entry')
  }
  await writeFile(
    join(distDir, '_article-app-head.html'),
    tags.filter((tag) => !/rel="canonical"/i.test(tag)).join('\n')
  )
}

async function writeHomepage(indexHtml) {
  const homeHtml = renderHomePageHtml(indexHtml)
  await writeFile(distIndexPath, homeHtml)
  await writeNestedFile(join(distDir, routeToSsgOutputPath('/home')), homeHtml)
}

async function writePrivacyPolicy(indexHtml) {
  await writeNestedFile(
    join(distDir, routeToSsgOutputPath('/privacy')),
    renderPrivacyPolicyPageHtml(indexHtml)
  )
}

async function writeArticlePages(indexHtml, articles) {
  for (const article of articles) {
    const id = safeArticleId(article)
    if (!id) continue

    const html = renderArticlePageHtml(indexHtml, article)
    await writeNestedFile(
      join(distDir, routeToSsgOutputPath(`/blog/${id}`)),
      html
    )
  }
}

async function writeSitemap() {
  await writeFile(
    join(distDir, 'sitemap-pages.xml'),
    renderSitemapXml(toSitemapEntries([]))
  )
}

async function loadPublicArticles() {
  const list = await readPublicArticleList(
    apiBaseUrl,
    fetchJson,
    process.env.SUN_WORLD_SSG_PAGE_SIZE
  )
  const articles = []
  for (let start = 0; start < list.length; start += 12) {
    articles.push(...(await loadArticleDetails(list.slice(start, start + 12))))
  }
  return articles
}

async function loadArticleDetails(list) {
  const detailResults = await Promise.allSettled(
    list.map(async (item) => {
      const id = safeArticleId(item)
      if (!id) return null

      const detailUrl = buildApiUrl(
        apiBaseUrl,
        `/blogs/${encodeURIComponent(id)}`
      )
      const payload = await fetchJson(detailUrl, { allowMissing: true })
      // The blog API also reports a withdrawn article in a successful HTTP envelope.
      if (payload === null || payload?.code === 'BLOG_NOT_FOUND') return null
      const detail = extractApiData(payload)
      return {
        ...item,
        ...detail,
        id,
      }
    })
  )

  return detailResults
    .map((result, index) => {
      if (result.status === 'fulfilled') return result.value

      const fallback = list[index]
      const id = safeArticleId(fallback)
      console.warn(
        `[ssg] Skipping article detail ${id || index}: ${formatError(result.reason)}`
      )
      return id ? fallback : null
    })
    .filter(Boolean)
}

async function fetchJson(url, { allowMissing = false } = {}) {
  const response = await fetch(url, {
    headers: {
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  })

  if (allowMissing && (response.status === 404 || response.status === 410)) {
    return null
  }
  if (!response.ok) {
    throw new Error(
      `GET ${url.pathname}${url.search} returned ${response.status}`
    )
  }

  return response.json()
}

async function writeNestedFile(path, contents) {
  await mkdir(resolve(path, '..'), { recursive: true })
  await writeFile(path, contents)
}

function formatError(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

main().catch((error) => {
  console.error(`[ssg] Failed to generate public pages: ${formatError(error)}`)
  process.exit(1)
})
