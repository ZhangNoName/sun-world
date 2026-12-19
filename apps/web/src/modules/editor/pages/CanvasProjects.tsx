import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import {
  LocalCanvasProjects,
  drawCanvasPreview,
  type CanvasProject,
  type EditorDocumentSnapshotV1,
} from '@sun-world/editor'
import { SunIcon } from '@sun-world/icons/react'
import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@sun-world/ui/sw-dropdown-menu'

import { ThemeSwitch } from '@/components/ThemeSwitch'
import { ToolboxBackLink } from '@/components/ToolboxBackLink'
import { ProjectDialog, type ProjectAction } from '../ui/ProjectDialog'

const date = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
})
export const projectListPath = '/canvas?view=projects'
export const canvasPath = (id: string) =>
  id === 'default' ? '/canvas' : '/canvas?doc=' + id

function Preview({ snapshot }: { snapshot: EditorDocumentSnapshotV1 | null }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = useState(false)
  useEffect(() => {
    if (!ref.current || !snapshot?.children.length) return
    try {
      setDrawn(drawCanvasPreview(ref.current, snapshot))
    } catch {
      setDrawn(false)
    }
  }, [snapshot])
  return (
    <div className="project-preview" aria-hidden="true">
      {snapshot?.children.length ? (
        <canvas ref={ref} width={480} height={260} />
      ) : null}
      {(!drawn || !snapshot?.children.length) && (
        <span>
          {snapshot
            ? snapshot.children.length
              ? '暂无预览'
              : '空白画布'
            : '数据无法读取'}
        </span>
      )}
    </div>
  )
}

export function CanvasProjects() {
  const navigate = useNavigate()
  const [repository] = useState(() => new LocalCanvasProjects())
  const [items, setItems] = useState<CanvasProject[] | null>()
  const [action, setAction] = useState<ProjectAction>()
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(12)
  const refresh = useCallback(() => {
    try {
      setItems(repository.list())
    } catch {
      setItems(null)
    }
  }, [repository])
  useEffect(() => {
    refresh()
    const sync = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key.startsWith('sun-world:editor:') ||
        e.key === 'editor-data'
      )
        refresh()
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [refresh])
  const matches =
    items?.filter((p) =>
      p.name.toLowerCase().includes(query.trim().toLowerCase())
    ) ?? []
  function close() {
    setAction(undefined)
    refresh()
  }
  return (
    <main className="canvas-projects">
      <header className="project-header">
        <Link to="/">
          <img src="/logo.svg" alt="" width="26" height="26" />
          Sun World
        </Link>
        <ThemeSwitch />
      </header>
      <section aria-label="本机项目">
        <ToolboxBackLink />
        <div className="project-heading">
          <h1>画布项目</h1>
          <Button
            onClick={() => setAction({ kind: 'create' })}
            disabled={!items}
          >
            <SunIcon name="plus" size="sm" />
            新建画布
          </Button>
        </div>
        <p>
          仅保存在当前浏览器，同一浏览器的使用者都能打开。清除站点数据前，请从「文件」导出
          JSON 备份。
        </p>
        {!items ? (
          items === null ? (
            <div role="alert">
              无法读取本机项目，请检查浏览器存储权限。
              <Button variant="outline" onClick={refresh}>
                重试
              </Button>
            </div>
          ) : (
            <p role="status">正在读取画布…</p>
          )
        ) : (
          <>
            <div className="project-filter">
              <span role="status">
                {query.trim()
                  ? '找到 ' + matches.length + ' 份'
                  : '最近更新 · ' + items.length}
              </span>
              <SwInput
                type="search"
                label="查找画布"
                hideVisibleLabel
                placeholder="按名称查找"
                value={query}
                onValueChange={(value) => {
                  setQuery(value)
                  setLimit(12)
                }}
                clearable
              />
            </div>
            {matches.length === 0 && <p>没有匹配的画布，请换个名称试试。</p>}
            <ul className="project-grid">
              {matches.slice(0, limit).map((project) => {
                const snapshot = repository.preview(project)
                const preview = (
                  <Preview key={project.updatedAt} snapshot={snapshot} />
                )
                return (
                  <li key={project.id}>
                    {project.damaged ? (
                      preview
                    ) : (
                      <Link
                        to={canvasPath(project.id)}
                        aria-label={'打开 ' + project.name}
                      >
                        {preview}
                      </Link>
                    )}
                    <div className="project-caption">
                      <div>
                        <h2 title={project.name}>{project.name}</h2>
                        <p>
                          {project.damaged
                            ? '可下载原始数据'
                            : project.layerCount + ' 个图层'}
                          {project.updatedAt
                            ? ' · ' + date.format(project.updatedAt)
                            : ''}
                        </p>
                      </div>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={'管理 ' + project.name}
                          >
                            <SunIcon name="more-horizontal" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {!project.damaged && (
                            <DropdownMenuItem
                              onClick={() =>
                                setAction({ kind: 'rename', project })
                              }
                            >
                              重命名
                            </DropdownMenuItem>
                          )}
                          {snapshot && (
                            <DropdownMenuItem
                              onClick={() =>
                                setAction({
                                  kind: 'copy',
                                  name: project.name,
                                  snapshot: () => snapshot,
                                })
                              }
                            >
                              另存为副本
                            </DropdownMenuItem>
                          )}
                          {(project.id !== 'default' || project.damaged) && (
                            <DropdownMenuItem
                              variant="destructive"
                              onClick={() =>
                                setAction({ kind: 'delete', project })
                              }
                            >
                              {project.damaged ? '备份与删除' : '删除'}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </li>
                )
              })}
            </ul>
            {matches.length > limit && (
              <Button variant="outline" onClick={() => setLimit(limit + 12)}>
                加载更多画布
              </Button>
            )}
          </>
        )}
      </section>
      {action && (
        <ProjectDialog
          repository={repository}
          action={action}
          close={close}
          onComplete={(id) => {
            close()
            if (id) void navigate(canvasPath(id))
            else setQuery('')
          }}
        />
      )}
    </main>
  )
}
