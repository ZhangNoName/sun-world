#!/usr/bin/env node
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  buildApiUrl,
  buildArticleCanonicalPath,
  extractApiData,
  readPublicArticleList,
  renderArticlePageHtml,
  renderHomePageHtml,
  renderPrivacyPolicyPageHtml,
  renderSitemapXml,
  routeToSsgOutputPath,
  toSitemapEntries,
} from './web-ssg-utils.mjs'

assert.equal(
  buildApiUrl('https://example.test/proxy/api/', '/blogs/42').href,
  'https://example.test/proxy/api/blogs/42'
)

assert.equal(
  buildApiUrl('https://example.test/@tenant/team+beta/中文/', '/blogs/42').href,
  'https://example.test/@tenant/team+beta/%E4%B8%AD%E6%96%87/blogs/42'
)
assert.throws(() =>
  buildApiUrl('https://example.test/tenant?invalid=1', '/blogs/42')
)

const baseIndexHtml = `<!DOCTYPE html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="description" content="old description" />
    <meta property="og:title" content="old title" />
    <meta property="og:description" content="old og description" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://blog.sunworld.site/" />
    <link rel="canonical" href="https://blog.sunworld.site/" />
    <title>Old title</title>
  </head>
  <body>
    <div id="app"></div>
    <script type="module" src="/assets/index.js"></script>
  </body>
</html>`

const article = {
  id: 42,
  title: 'Static <Article>',
  abstract: 'A useful "summary" for crawlers.',
  author: 'Sun & World',
  content: '# Heading\n\nBody with <script>alert(1)</script> and **markdown**.',
  created_at: '2026-06-20T10:00:00+08:00',
  updated_at: '2026-06-21T11:00:00+08:00',
  byte_num: 128,
  comment_num: 3,
}

assert.equal(buildArticleCanonicalPath(42), '/blog/42')
assert.equal(buildArticleCanonicalPath('abc'), '/blog/abc')
assert.equal(routeToSsgOutputPath('/home'), 'home.html')
assert.equal(routeToSsgOutputPath('/blog/42'), 'blog/42.html')
assert.equal(routeToSsgOutputPath('/privacy'), 'privacy.html')

assert.deepEqual(extractApiData({ code: 1, data: { ok: true }, msg: 'ok' }), {
  ok: true,
})
assert.deepEqual(extractApiData({ code: '1', data: [1, 2] }), [1, 2])
assert.deepEqual(extractApiData([1, 2, 3]), [1, 2, 3])

const articleHtml = renderArticlePageHtml(baseIndexHtml, article)
assert.match(articleHtml, /<title>Static &lt;Article&gt; - Sun World<\/title>/)
assert.match(
  articleHtml,
  /<meta name="description" content="A useful &quot;summary&quot; for crawlers\." \/>/
)
assert.match(
  articleHtml,
  /<link rel="canonical" href="https:\/\/blog\.sunworld\.site\/blog\/42" \/>/
)
assert.match(articleHtml, /"@type":"BlogPosting"/)
assert.match(articleHtml, /<article class="ssg-article"/)
assert.match(articleHtml, /Static &lt;Article&gt;/)
assert.match(articleHtml, /Body with &lt;script&gt;alert\(1\)&lt;\/script&gt;/)
assert.doesNotMatch(articleHtml, /<script>alert\(1\)<\/script>/)

const sqlHtml = renderArticlePageHtml(baseIndexHtml, {
  ...article,
  title: 'PostgreSQL 的 $$ 引号',
  content: 'SELECT $$text$$',
})
assert.ok(sqlHtml.includes('<title>PostgreSQL 的 $$ 引号 - Sun World</title>'))
assert.ok(sqlHtml.includes('"headline":"PostgreSQL 的 $$ 引号"'))
assert.ok(sqlHtml.includes('SELECT $$text$$'))

const homeHtml = renderHomePageHtml(baseIndexHtml)
assert.match(homeHtml, /<a href="\/privacy">隐私政策<\/a>/)
assert.doesNotMatch(homeHtml, /Google 登录仅使用/)

const privacyHtml = renderPrivacyPolicyPageHtml(baseIndexHtml)
assert.match(privacyHtml, /<title>隐私政策 - Sun World<\/title>/)
assert.match(privacyHtml, /datetime="2026-08-30"/)
assert.match(
  privacyHtml,
  /<link rel="canonical" href="https:\/\/blog\.sunworld\.site\/privacy" \/>/
)
assert.match(privacyHtml, /姓名、邮箱地址、头像/)
assert.match(privacyHtml, /账号唯一标识符（sub）/)
assert.match(privacyHtml, /此前已连接该 Google 身份的 Sun World 账号/)
assert.match(privacyHtml, /OAuth 授权码、Google access token 和 ID token/)
assert.match(privacyHtml, /不将这些授权码或 token 写入数据库/)
assert.match(privacyHtml, /<h2>共享、转移与披露<\/h2>/)
assert.match(privacyHtml, /不会向其他第三方转移或披露这些资料/)
assert.match(privacyHtml, /<h2>保护措施<\/h2>/)
assert.match(privacyHtml, /HttpOnly 且 Secure 的会话 Cookie/)
assert.match(privacyHtml, /<h2>保留期限<\/h2>/)
assert.match(privacyHtml, /仅在对应身份关联或 Sun World 账号仍存在/)
assert.match(privacyHtml, /不会用于恢复已删除的登录资料/)
assert.match(
  privacyHtml,
  /https:\/\/github\.com\/ZhangNoName\/sun-world\/issues\/new/
)
assert.match(privacyHtml, /https:\/\/policies\.google\.com\/privacy/)

const sitemap = renderSitemapXml([
  { loc: 'https://blog.sunworld.site/' },
  {
    loc: 'https://blog.sunworld.site/blog/42',
    lastmod: '2026-06-21T11:00:00+08:00',
  },
])
assert.match(sitemap, /<loc>https:\/\/blog\.sunworld\.site\/<\/loc>/)
assert.match(sitemap, /<loc>https:\/\/blog\.sunworld\.site\/blog\/42<\/loc>/)
assert.match(sitemap, /<lastmod>2026-06-21<\/lastmod>/)
assert.doesNotMatch(sitemap, /\/manage/)
assert.doesNotMatch(sitemap, /\/new_article/)

const publicSitemap = renderSitemapXml(toSitemapEntries([]))
assert.match(
  publicSitemap,
  /<loc>https:\/\/blog\.sunworld\.site\/privacy<\/loc>/
)

const catalog = Array.from({ length: 105 }, (_, index) => ({ id: index + 1 }))
const pages = []
const paginated = await readPublicArticleList(
  'http://localhost',
  async (url) => {
    const page = Number(url.searchParams.get('page'))
    const size = Number(url.searchParams.get('pageSize'))
    pages.push([page, size])
    return {
      code: 1,
      data: {
        page,
        total: catalog.length,
        list: catalog.slice((page - 1) * size, page * size),
      },
    }
  },
  '200'
)
assert.deepEqual(paginated, catalog)
assert.deepEqual(pages, [
  [1, 100],
  [2, 100],
])
assert.deepEqual(
  await readPublicArticleList('http://localhost', async () => ({
    code: 1,
    data: { list: [], total: 0 },
  })),
  []
)
await assert.rejects(
  readPublicArticleList('http://localhost', async () => ({
    code: 'UNAVAILABLE',
    data: null,
  })),
  /Invalid article list/
)
assert.deepEqual(
  await readPublicArticleList('http://localhost', async (url) => ({
    list: url.searchParams.get('page') === '2' ? [{ id: 102 }] : [],
    total: 202,
  })),
  [{ id: 102 }]
)

// Execute the same entrypoint as Vite against an isolated output tree.
// Neither a production browser base nor an unavailable runtime API should trigger a snapshot.
const fixture = await mkdtemp(join(tmpdir(), 'sun-world-ssg-'))
try {
  const dist = join(fixture, 'apps/web/dist')
  await mkdir(dist, { recursive: true })
  for (const file of [
    'scripts/prerender-public-pages.mjs',
    'scripts/web-ssg-utils.mjs',
    'apps/web/src/shared/config/public-site.json',
    'deploy/frontend/blog-api-base.pattern',
  ]) {
    await mkdir(dirname(join(fixture, file)), { recursive: true })
    await copyFile(join(import.meta.dirname, '..', file), join(fixture, file))
  }
  const run = async (snapshotBase = '') => {
    await writeFile(
      join(dist, 'index.html'),
      baseIndexHtml.replace(
        '</head>',
        '<script type="module" src="/app.js"></script></head>'
      )
    )
    return spawnSync(process.execPath, ['scripts/prerender-public-pages.mjs'], {
      cwd: fixture,
      encoding: 'utf8',
      timeout: 5000,
      env: {
        VITE_BASE_URL: 'http://127.0.0.1:1',
        SUN_WORLD_SSG_API_BASE_URL: snapshotBase,
      },
    })
  }
  const offline = await run()
  assert.equal(offline.status, 0, offline.stderr)
  for (const page of [
    'index.html',
    'home.html',
    'privacy.html',
    'spa.html',
    '_article-app-head.html',
    'sitemap-pages.xml',
  ]) {
    assert.ok((await readFile(join(dist, page), 'utf8')).length)
  }
  const failed = await run('http://127.0.0.1:1')
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /Failed to generate public pages/)
} finally {
  await rm(fixture, { recursive: true, force: true })
}

console.log('Web SSG contract check passed.')
