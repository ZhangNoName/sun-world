import { Suspense } from 'react'
import { MemoryRouter, useRoutes } from 'react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toolsModule } from './index'

function Routes() {
  return useRoutes(toolsModule.routes)
}
it.each(['/tools', '/game_tiles'])(
  'opens the map workspace from %s and returns to the tools directory',
  async (path) => {
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={[path]}>
        <Suspense>
          <Routes />
        </Suspense>
      </MemoryRouter>
    )
    if (path === '/tools') {
      const card = await screen.findByRole(
        'link',
        { name: /地图切图/ },
        { timeout: 5000 }
      )
      expect(card).toHaveAttribute('href', '/tools/map-tiles')
      await user.click(card)
    }
    expect(
      await screen.findByRole(
        'heading',
        { name: '地图切图', level: 1 },
        { timeout: 5000 }
      )
    ).toBeVisible()
    await user.click(screen.getByRole('link', { name: '返回工具箱' }))
    expect(await screen.findByRole('heading', { name: '工具箱' })).toBeVisible()
  }
)

it('returns to the toolbox even when TCX is the first page visited', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/keep']}>
      <Suspense>
        <Routes />
      </Suspense>
    </MemoryRouter>
  )
  await user.click(await screen.findByRole('link', { name: '返回工具箱' }))
  expect(await screen.findByRole('heading', { name: '工具箱' })).toBeVisible()
})
