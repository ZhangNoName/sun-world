import { useEffect } from 'react'
import { SwButton as Button } from '@sun-world/ui/sw-button'

import { openGithub } from '@/util'
import { useBlogBaseData } from '../composables/useBlogBaseData'

export function SelfInfoCard() {
  const { stats, statsFailed, loadBlogBaseData } = useBlogBaseData()
  useEffect(() => {
    void loadBlogBaseData().catch(() => undefined)
  }, [loadBlogBaseData])
  return (
    <section className="self-card" aria-label="站点信息">
      <img src="/logo.svg" alt="Sun World" />
      <p>一个迷人的小屋</p>
      <dl className="profile-metrics" aria-label="站点统计">
        <div>
          <dt>文章</dt>
          <dd>{stats?.blog_count ?? '—'}</dd>
        </div>
        <div>
          <dt>分类</dt>
          <dd>{stats?.category_count ?? '—'}</dd>
        </div>
        <div>
          <dt>标签</dt>
          <dd>{stats?.tag_count ?? '—'}</dd>
        </div>
        <div>
          <dt>浏览</dt>
          <dd>{stats?.total_view_num ?? '—'}</dd>
        </div>
      </dl>
      {statsFailed && (
        <div role="status">
          {stats ? '统计更新失败，显示上次数据' : '统计暂不可用'}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void loadBlogBaseData().catch(() => undefined)}
          >
            重试
          </Button>
        </div>
      )}
      <Button type="button" variant="outline" onClick={openGithub}>
        GitHub
      </Button>
      <p>有志者，事竟成</p>
    </section>
  )
}
