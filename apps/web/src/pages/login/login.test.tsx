import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LoginPage from './login'
import { ThemeProvider } from '@/shared/design/theme'

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  navigate: vi.fn(),
  success: vi.fn(),
  getAuthMethods: vi.fn(),
}))

vi.mock('@/store/auth', () => ({
  useAuthStore: (selector: (state: { login: typeof mocks.login }) => unknown) =>
    selector({ login: mocks.login }),
}))

vi.mock('@/modules/account/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/modules/account/api')>()),
  getAuthMethods: mocks.getAuthMethods,
}))

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>()
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  }
})

vi.mock('@sun-world/ui/toast', () => ({
  toast: {
    success: mocks.success,
  },
}))

function renderLogin() {
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <LoginPage />
      </ThemeProvider>
    </MemoryRouter>
  )
}

describe('LoginPage', () => {
  beforeEach(() => {
    mocks.login.mockReset()
    mocks.navigate.mockReset()
    mocks.success.mockReset()
    mocks.getAuthMethods.mockReset().mockResolvedValue([])
  })

  it('shows a single login heading and keeps links without inactive account hints', async () => {
    mocks.getAuthMethods.mockResolvedValueOnce([
      {
        id: 'google',
        kind: 'oauth',
        label: 'Google',
        enabled: false,
        reason: 'Google 登录暂不可用',
      },
    ])
    renderLogin()
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: '使用 Google 登录' })
      ).toHaveAttribute('title', 'Google 登录暂不可用')
    )

    expect(screen.getByRole('main')).toHaveAttribute(
      'data-auth-layout',
      'login-04'
    )
    expect(screen.getByRole('region', { name: 'Sun World' })).toBeVisible()
    expect(
      screen.getByRole('heading', { level: 1, name: '登录' })
    ).toBeVisible()
    expect(
      screen.queryByText('登录是可选的，体验会继续')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/再到个人中心连接 Google/)
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: '暂不登录，继续使用' })
    ).toBeVisible()
    expect(document.querySelector('[data-slot="card"]')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '注册账号' })).toHaveAttribute(
      'href',
      '/register'
    )
    expect(screen.getByRole('link', { name: '忘记密码' })).toHaveAttribute(
      'href',
      '/forgot-password'
    )
    expect(screen.getByRole('link', { name: '隐私政策' })).toHaveAttribute(
      'href',
      '/privacy'
    )
  })

  it('shows validation feedback before calling the auth service', async () => {
    await act(async () => {
      renderLogin()
    })

    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    expect(screen.getByRole('alert')).toHaveTextContent('请输入账号和密码')
    expect(mocks.login).not.toHaveBeenCalled()
  })

  it('shows the official Google artwork and associates the account hint when enabled', async () => {
    mocks.getAuthMethods.mockResolvedValueOnce([
      { id: 'google', kind: 'oauth', label: 'Google', enabled: true },
    ])
    renderLogin()

    const googleButton = screen.getByRole('button', {
      name: '使用 Google 登录',
    })
    const googleMark = googleButton.querySelector<HTMLImageElement>(
      'img.auth-google-provider-button__image'
    )

    expect(googleButton).toHaveClass('auth-google-provider-button')
    expect(googleButton).toHaveAttribute('aria-label', '使用 Google 登录')
    expect(googleButton.querySelector('span')).toBeNull()
    expect(googleMark).toHaveAttribute(
      'src',
      '/brands/google-sign-in-light-square.svg'
    )
    expect(googleMark).toHaveAttribute('alt', '')
    expect(googleMark).toHaveAttribute('aria-hidden', 'true')
    expect(googleMark).toHaveAttribute('width', '180')
    expect(googleMark).toHaveAttribute('height', '40')
    const hint = await screen.findByText(
      '已有账号？请先用原方式登录，再到个人中心连接 Google。'
    )
    expect(hint).toBeVisible()
    expect(googleButton).toBeEnabled()
    expect(googleButton).toHaveAccessibleDescription(hint.textContent ?? '')
  })

  it('submits credentials and navigates after login', async () => {
    mocks.login.mockResolvedValue(undefined)
    renderLogin()

    fireEvent.change(screen.getByLabelText('账号'), {
      target: { value: 'sun@example.com' },
    })
    fireEvent.change(screen.getByLabelText('密码'), {
      target: { value: 'secret123' },
    })
    fireEvent.click(screen.getByRole('button', { name: '登录' }))

    await waitFor(() =>
      expect(mocks.login).toHaveBeenCalledWith('sun@example.com', 'secret123')
    )
    expect(mocks.success).toHaveBeenCalledWith('登录成功')
    expect(mocks.navigate).toHaveBeenCalledWith('/')
  })
})
