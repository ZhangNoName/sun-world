import { Link } from 'react-router'
import { buttonVariants } from '@sun-world/base-ui/button'
import { useMetaphysicsAvailability } from '@/modules/ai/composables/useMetaphysicsAvailability'

import './tools.css'

const examples = [
  [
    '/观象 八字 2005-12-23 08:37 Asia/Shanghai',
    '按公历日期和当地时间排四柱。出生时辰未知时可省略时间，默认时区为 Asia/Shanghai。',
  ],
  [
    '/观象 易经 9 7 7 7 7 7',
    '从初爻到上爻依次填写六个爻值。6 为老阴、7 为少阳、8 为少阴、9 为老阳。',
  ],
  ['/观象 黄历 2026-11-25', '查询指定公历日期的黄历。'],
]

const localCommand = `corepack pnpm sun integrations run metaphysics iching.calculate --input-json '{"lines":[9,7,7,7,7,7]}'`

export default function MetaphysicsPage() {
  const availability = useMetaphysicsAvailability()
  return (
    <main className="tools-page tool-guide">
      <header>
        <Link to="/tools" className={buttonVariants({ variant: 'link' })}>
          返回工具箱
        </Link>
        <h1 className="text-bold">命运 · 观象</h1>
        <p>用传统历法排八字、查黄历，或根据六爻记录查看卦象。</p>
      </header>
      <section className="grid gap-3" aria-labelledby="metaphysics-chat">
        <h2 id="metaphysics-chat">在 AI 对话中使用</h2>
        {availability === 'available' ? (
          <>
            <p>
              在对话中发送一条命令，即可查看观象引擎的计算结果。也可以在输入框键入斜杠，选择「观象」后填写参数。
            </p>
            <dl className="grid gap-3">
              {examples.map(([command, description]) => (
                <div key={command}>
                  <dt>
                    <code>{command}</code>
                  </dt>
                  <dd className="text-muted-foreground">{description}</dd>
                </div>
              ))}
            </dl>
            <p>
              输入会提交到 Sun World
              API。登录后，原始命令和计算结果会保存在当前会话。继续向模型追问时，本次排盘只提供结果摘要。
            </p>
            <p>
              <Link to="/aigc" className={buttonVariants()}>
                打开 AI 对话
              </Link>
            </p>
          </>
        ) : (
          <p role="status">
            {availability === 'checking'
              ? '正在检查观象引擎…'
              : '当前站点的观象引擎暂不可用，可按下方说明在本机运行。'}
          </p>
        )}
      </section>
      <section className="grid gap-3" aria-labelledby="metaphysics-local">
        <h2 id="metaphysics-local">在本机运行</h2>
        <p>
          将环境变量 <code>SUN_WORLD_METAPHYSICS_CLI_PATH</code>{' '}
          设为本机观象安装目录中 <code>.venv/bin/metaphysics</code>{' '}
          的绝对路径。在 Sun World 仓库根目录运行下方命令即可离线查看卦象。
        </p>
        <pre className="rounded-lg bg-muted">
          <code>{localCommand}</code>
        </pre>
      </section>
    </main>
  )
}
