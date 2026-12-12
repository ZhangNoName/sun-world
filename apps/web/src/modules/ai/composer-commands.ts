import { AiComposerSubmitError } from '@sun-world/ai-composer'
import type { MetaphysicsAvailability } from './composables/useMetaphysicsAvailability'

const commandDefinitions = [
  {
    id: 'summarize',
    label: '总结内容',
    description: '提炼材料中的关键结论与行动项',
    keywords: ['summary', '摘要'],
    instruction:
      '请总结以下内容，提炼关键结论与行动项，不要补充材料中没有的事实。',
  },
  {
    id: 'explain',
    label: '解释概念',
    description: '用清晰的层次解释复杂主题',
    keywords: ['explain', '说明'],
    instruction:
      '请解释以下概念或问题，先给出直观理解，再分层说明，并提供具体例子。',
  },
  {
    id: 'visualize',
    label: '生成可视化',
    description: '把数据整理成适合展示的图表方案',
    keywords: ['chart', '图表'],
    instruction:
      '请分析以下数据，推荐合适的图表方案，说明维度、指标和主要趋势；缺少数据时明确说明，不要编造数值。',
  },
  {
    id: 'rewrite',
    label: '润色文本',
    description: '改进表达、结构和可读性',
    keywords: ['rewrite', '改写'],
    instruction:
      '请润色以下文本，保留原意和事实，改进表达、结构和可读性，直接给出修改后的文本。',
  },
  {
    id: 'metaphysics',
    label: '观象',
    description:
      '例如「黄历 2026-11-25」。输入交给 Sun World 计算，登录后保存到当前会话。',
    keywords: ['八字', '排盘', '易经', '六爻', '黄历', 'metaphysics'],
    instruction: '/观象',
  },
]

export const composerCommands = commandDefinitions.map(
  ({ instruction: _instruction, ...command }) => command
)

export function isMetaphysicsMessage(markdown: string) {
  return markdown.trimStart().startsWith('/观象')
}

export function canSubmitWithoutModel(markdown: string, commandId?: string) {
  return commandId === 'metaphysics' || isMetaphysicsMessage(markdown)
}

export function metaphysicsError(
  status: MetaphysicsAvailability,
  message: string
) {
  if (status === 'available' || !isMetaphysicsMessage(message)) return null
  return status === 'checking'
    ? '正在检查观象引擎，请稍后再发送。'
    : '当前站点的观象引擎暂不可用，可在工具箱查看本机用法。'
}

export function buildAiCommandPrompt(markdown: string, commandId?: string) {
  if (!commandId || isMetaphysicsMessage(markdown)) return markdown
  const command = commandDefinitions.find((item) => item.id === commandId)
  if (!command) {
    throw new AiComposerSubmitError(
      '当前服务暂不支持此命令，请移除命令后重试。'
    )
  }
  if (!markdown.trim()) {
    throw new AiComposerSubmitError('请先输入需要处理的内容。')
  }
  if (command.id === 'metaphysics') {
    return `${command.instruction} ${markdown.trim()}`
  }
  return `${command.instruction}\n\n${markdown.trim()}`
}
