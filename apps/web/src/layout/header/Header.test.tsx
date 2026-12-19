import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'

import { setLocale } from '@/i18n'
import { ThemeProvider } from '@/shared/design'
import { Header } from './index'

function renderHeader() {
  render(
    <MemoryRouter initialEntries={['/tools/map-tiles']}>
      <ThemeProvider>
        <Header />
      </ThemeProvider>
    </MemoryRouter>
  )
  return within(screen.getByRole('navigation', { name: '快捷导航' }))
}

it('marks the tools section and exposes shortcut hints on focus and hover', async () => {
  const user = userEvent.setup()
  const nav = renderHeader()
  expect(nav.getAllByRole('link')).toHaveLength(3)
  expect(nav.getAllByRole('button')).toHaveLength(1)
  expect(nav.getByRole('link', { name: 'AI 对话' })).toHaveAttribute(
    'href',
    '/aigc'
  )
  const tools = nav.getByRole('link', { name: '工具箱' })
  expect(tools).toHaveAttribute('aria-current', 'page')
  expect(nav.getByRole('link', { name: '登录' })).toHaveAttribute(
    'href',
    '/login'
  )
  await user.tab()
  await user.tab()
  expect(tools).toHaveFocus()
  expect(await screen.findByRole('tooltip')).toHaveTextContent('工具箱')
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('tooltip')).toBeNull()
  await user.hover(nav.getByRole('button', { name: '更多' }))
  expect(await screen.findByRole('tooltip')).toHaveTextContent('更多')
})

it('keeps secondary links accessible by keyboard and restores focus on Escape', async () => {
  const user = userEvent.setup()
  const nav = renderHeader()
  const more = nav.getByRole('button', { name: '更多' })
  act(() => more.focus())
  await user.keyboard('{ArrowDown}')
  const menu = within(await screen.findByRole('menu'))
  expect(screen.queryByRole('tooltip')).toBeNull()
  const canvas = menu.getByRole('menuitem', { name: '画布' })
  expect(canvas).toHaveAttribute('href', '/canvas')
  await waitFor(() => expect(canvas).toHaveFocus())
  expect(menu.getByRole('menuitem', { name: '撰写文章' })).toHaveAttribute(
    'href',
    '/new_article'
  )
  expect(menu.getByRole('menuitem', { name: 'GitHub' })).toHaveAttribute(
    'href',
    'https://github.com/ZhangNoName'
  )
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).toBeNull()
  await waitFor(() => expect(more).toHaveFocus())
})

it('updates the action labels when toggling language or appearance', async () => {
  const user = userEvent.setup()
  const nav = renderHeader()
  try {
    const more = nav.getByRole('button', { name: '更多' })
    await user.click(more)
    await user.click(screen.getByRole('menuitem', { name: '切换到深色模式' }))
    expect(screen.queryByRole('menu')).toBeNull()
    await user.click(more)
    expect(
      screen.getByRole('menuitem', { name: '切换到浅色模式' })
    ).toBeVisible()
    await user.click(screen.getByRole('menuitem', { name: '切换到英文' }))
    expect(nav.getByRole('link', { name: 'Tools' })).toBeVisible()
    await user.click(nav.getByRole('button', { name: 'More' }))
    expect(
      screen.getByRole('menuitem', { name: 'Switch to Chinese' })
    ).toBeVisible()
    expect(
      screen.getByRole('menuitem', { name: 'Switch to light mode' })
    ).toBeVisible()
  } finally {
    await act(() => setLocale('zh'))
  }
})
