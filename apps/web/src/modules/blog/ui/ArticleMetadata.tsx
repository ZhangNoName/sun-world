import { lazy, Suspense, useState } from 'react'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import { SwSelect } from '@sun-world/ui/sw-select'
import { DialogPanel } from '@sun-world/ui/compound-controls'
import type { BlogCategoryList, BlogTagList, DraftDocument } from '../types'

const ArticleHistory = lazy(() => import('./ArticleHistory'))

export default function ArticleMetadata({
  blogId,
  disabled,
  doc,
  edit,
  categories,
  tags,
  loaded,
}: {
  blogId: number | null
  disabled: boolean
  doc: DraftDocument
  edit: (patch: Partial<DraftDocument>) => void
  categories: BlogCategoryList
  tags: BlogTagList
  loaded: boolean
}) {
  const [history, setHistory] = useState(false)
  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState('')
  const [tag, setTag] = useState('')
  const pending = doc.new_tags ?? []
  // Base UI prunes selected values that disappear from the options. Keep the
  // ids returned by publish while the new directory is still being fetched.
  const missing = doc.tag.filter((id) => !tags.some((t) => t.id === id))
  const unknownCategory =
    doc.category && !categories.some((c) => c.id === doc.category)
  function add() {
    const name = tag.trim()
    const group = category.trim()
    const existing = tags.find((t) => t.name === name)
    const id = categories.find((c) => c.name === group)?.id
    edit({
      ...(group && { category: id ?? null, new_category: id ? null : group }),
      ...(name &&
        (existing
          ? { tag: [...new Set([...doc.tag, existing.id])] }
          : { new_tags: [...new Set([...pending, name])] })),
    })
    setOpen(false)
  }

  return (
    <>
      <SwSelect
        label="文章分类"
        value={doc.new_category ? 'new' : String(doc.category ?? '')}
        onValueChange={(value) => {
          if (value !== 'new')
            edit({ category: value ? Number(value) : null, new_category: null })
        }}
        options={[
          { value: '', label: '请选择文章分类' },
          ...(doc.new_category
            ? [{ value: 'new', label: doc.new_category + '（新）' }]
            : []),
          ...(unknownCategory
            ? [
                {
                  value: String(doc.category),
                  label: loaded
                    ? '分类已失效，请重新选择'
                    : '分类 #' + doc.category,
                },
              ]
            : []),
          ...categories.map((item) => ({
            value: String(item.id),
            label: item.name,
          })),
        ]}
      />
      <SwSelect
        multiple
        label="文章标签"
        placeholder="请选择文章标签"
        value={[...doc.tag.map(String), ...pending.map((name) => '+' + name)]}
        onValueChange={(value) => {
          if (value.length <= 100)
            edit({
              tag: value.filter((v) => !v.startsWith('+')).map(Number),
              new_tags: value
                .filter((v) => v.startsWith('+'))
                .map((v) => v.slice(1)),
            })
        }}
        options={[
          ...tags.map((t) => ({ value: String(t.id), label: t.name })),
          ...missing.map((id) => ({
            value: String(id),
            label: (loaded ? '已失效 #' : '标签 #') + id,
          })),
          ...pending.map((name) => ({
            value: '+' + name,
            label: name + '（新）',
          })),
        ]}
      />
      <div className="blog-meta">
        {blogId && (
          <DialogPanel
            title="历史版本"
            open={history}
            onOpenChange={setHistory}
            trigger={
              <Button variant="outline" size="sm">
                历史版本
              </Button>
            }
          >
            {history && (
              <Suspense fallback={<p role="status">正在载入…</p>}>
                <ArticleHistory
                  key={blogId}
                  blogId={blogId}
                  categories={categories}
                  tags={tags}
                  disabled={disabled}
                />
              </Suspense>
            )}
          </DialogPanel>
        )}
        <DialogPanel
          title="新建分类或标签"
          open={open}
          onOpenChange={(next) => {
            setOpen(next)
            if (next) {
              setTag('')
              setCategory('')
            }
          }}
          trigger={
            <Button size="sm" variant="outline">
              新建分类或标签
            </Button>
          }
        >
          <p>可只填一项。同名条目会自动合并，新名称在发布前仅自己可见。</p>
          <SwInput
            label="新分类"
            maxLength={255}
            value={category}
            onValueChange={setCategory}
          />
          <SwInput
            label="新标签"
            maxLength={255}
            value={tag}
            onValueChange={setTag}
          />
          <Button
            disabled={
              (!tag.trim() && !category.trim()) ||
              (!!tag.trim() && doc.tag.length + pending.length >= 100)
            }
            onClick={add}
          >
            加入草稿
          </Button>
        </DialogPanel>
        {doc.tag.length + pending.length >= 100 && (
          <span role="status">最多选择 100 个标签</span>
        )}
        {loaded && !!missing.length && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              edit({ tag: doc.tag.filter((id) => !missing.includes(id)) })
            }
          >
            移除失效标签（{missing.length}）
          </Button>
        )}
      </div>
    </>
  )
}
