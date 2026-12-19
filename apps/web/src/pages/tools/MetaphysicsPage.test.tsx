import { Suspense } from 'react'
import { MemoryRouter, useRoutes } from 'react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { toolsModule } from '@/modules/tools'
import { fetchMetaphysicsAvailability } from '@/modules/ai/api'

vi.mock('@/modules/ai/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/ai/api')>()),
  fetchMetaphysicsAvailability: vi.fn(),
}))

function ToolsRoutes() {
  return useRoutes(toolsModule.routes)
}

it('opens the guide from the toolbox and offers chat and offline examples', async () => {
  vi.mocked(fetchMetaphysicsAvailability).mockResolvedValue(true)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/tools']}>
      <Suspense fallback={null}>
        <ToolsRoutes />
      </Suspense>
    </MemoryRouter>
  )
  await user.click(await screen.findByRole('link', { name: /命运 · 观象/ }))
  expect(
    await screen.findByRole(
      'heading',
      { name: '命运 · 观象', level: 1 },
      { timeout: 5000 }
    )
  ).toBeVisible()
  expect(
    await screen.findByRole('link', { name: '打开 AI 对话' })
  ).toHaveAttribute('href', '/aigc')
  expect(screen.getByRole('link', { name: '返回工具箱' })).toHaveAttribute(
    'href',
    '/tools'
  )
  expect(
    screen.getByText('/观象 八字 2005-12-23 08:37 Asia/Shanghai')
  ).toBeVisible()
  expect(screen.getByText('/观象 易经 9 7 7 7 7 7')).toBeVisible()
  expect(screen.getByText('/观象 黄历 2026-11-25')).toBeVisible()
  expect(
    screen.getByText(
      /corepack pnpm sun integrations run metaphysics iching.calculate/
    )
  ).toBeVisible()
})

it.each(['missing engine', 'older API'])(
  'keeps the offline guide accessible with %s',
  async (condition) => {
    const api = vi.mocked(fetchMetaphysicsAvailability)
    if (condition === 'older API') api.mockRejectedValue(new Error('404'))
    else api.mockResolvedValue(false)
    render(
      <MemoryRouter initialEntries={['/tools/metaphysics']}>
        <Suspense fallback={null}>
          <ToolsRoutes />
        </Suspense>
      </MemoryRouter>
    )
    expect(await screen.findByText(/当前站点的观象引擎暂不可用/)).toBeVisible()
    expect(screen.queryByRole('link', { name: '打开 AI 对话' })).toBeNull()
    expect(
      screen.getByText(/corepack pnpm sun integrations run metaphysics/)
    ).toBeVisible()
  }
)
