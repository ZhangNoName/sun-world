import { buildAiCommandPrompt, composerCommands } from './composer-commands'

it('registers 观象 and formats both palette input and pasted commands for the engine', () => {
  const command = composerCommands.find((item) => item.label === '观象')
  expect(command).toBeDefined()
  const input = '八字 2005-12-23 08:37 Asia/Shanghai'
  const message = `/观象 ${input}`
  expect(buildAiCommandPrompt(input, command?.id)).toBe(message)
  expect(buildAiCommandPrompt(message, command?.id)).toBe(message)
  expect(buildAiCommandPrompt(message)).toBe(message)
  const compact = '/观象八字 2005-12-23'
  expect(buildAiCommandPrompt(compact, 'summarize')).toBe(compact)
})
