import { SwButton as Button } from '@sun-world/ui/sw-button'
import type { useBlogAuthoring } from '../composables/useBlogAuthoring'
import type { BlogCategoryList, BlogTagList } from '../types'

export default function ArticleConflict({
  authoring,
  categoryList,
  tagList,
}: {
  authoring: ReturnType<typeof useBlogAuthoring>
  categoryList: BlogCategoryList
  tagList: BlogTagList
}) {
  const { conflict, resolveConflict } = authoring
  if (!conflict) return null
  const latest = conflict.latest.document
  return (
    <section className="article-comparison" role="alert">
      <h2>
        {conflict.kind === 'draft' ? '另一窗口已修改草稿' : '公开版已有更新'}
      </h2>
      <p>下方编辑器保留你的内容。请核对最新版本，选择如何继续。</p>
      <strong>
        {latest.title} · {latest.author}
      </strong>
      <p>
        分类{' '}
        {categoryList.find((c) => c.id === latest.category)?.name ??
          latest.new_category ??
          latest.category ??
          '未选择'}{' '}
        · 标签{' '}
        {latest.tag
          .map((id) => tagList.find((t) => t.id === id)?.name ?? id)
          .concat(latest.new_tags ?? [])
          .join('、') || '无'}
      </p>
      <p>{latest.abstract}</p>
      <pre>{latest.content}</pre>
      <div className="func-bar">
        <Button variant="outline" onClick={() => resolveConflict(false)}>
          放弃当前修改，载入最新版
        </Button>
        <Button onClick={() => resolveConflict(true)}>
          {conflict.kind === 'draft'
            ? '保留我的内容为新草稿'
            : '保留我的内容，基于最新版继续'}
        </Button>
      </div>
    </section>
  )
}
