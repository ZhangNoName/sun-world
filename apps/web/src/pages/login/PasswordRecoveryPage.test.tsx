import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '@/shared/design/theme'
import { PasswordRecoveryPage } from './PasswordRecoveryPage'

const mocks = vi.hoisted(() => ({
  requestResetPassword: vi.fn(),
  resetPassword: vi.fn(),
  success: vi.fn(),
}))

vi.mock('@/modules/account/api', () => mocks)
vi.mock('@sun-world/ui/toast', () => ({ toast: { success: mocks.success } }))

function Login() {
  return <p>登录页{useLocation().search}</p>
}
function openRecovery() {
  render(
    <MemoryRouter initialEntries={['/forgot-password?return_to=%2Fwrite']}>
      <ThemeProvider>
        <Routes>
          <Route path="/forgot-password" element={<PasswordRecoveryPage />} />
          <Route path="/login" element={<Login />} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>
  )
  change('已验证邮箱', 'sample@example.com')
  click('发送验证码')
}

const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

describe('找回密码', () => {
  beforeEach(() => {
    mocks.requestResetPassword.mockReset().mockResolvedValue({
      challenge_id: 'first',
      expires_in: 120,
      resend_after: 60,
    })
    mocks.resetPassword.mockReset().mockResolvedValue(null)
    mocks.success.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('checks both entries locally and sends the code once before returning to login', async () => {
    openRecovery()
    await screen.findByLabelText('验证码')
    expect(mocks.requestResetPassword).toHaveBeenCalledWith({
      email: 'sample@example.com',
    })
    expect(
      screen.getByRole('button', { name: '60 秒后重新发送' })
    ).toBeDisabled()
    change('验证码', '123456')
    change('新密码', 'test-only-password')
    click('修改密码')
    expect(screen.getByRole('alert')).toHaveTextContent('不一致')
    expect(mocks.resetPassword).not.toHaveBeenCalled()
    change('确认新密码', 'test-only-password')
    click('修改密码')
    expect(await screen.findByText('登录页?return_to=%2Fwrite')).toBeVisible()
    expect(mocks.resetPassword).toHaveBeenCalledWith({
      token: 'first',
      code: '123456',
      new_password: 'test-only-password',
    })
    expect(mocks.success).toHaveBeenCalledTimes(1)
  })

  it('expires the challenge, resends, and requires a new code after a failed attempt', async () => {
    vi.useFakeTimers()
    openRecovery()
    await act(async () => {})
    act(() => {
      vi.advanceTimersByTime(120000)
    })
    expect(screen.getByRole('alert')).toHaveTextContent('过期')
    expect(screen.getByRole('button', { name: '修改密码' })).toBeDisabled()
    mocks.requestResetPassword.mockResolvedValue({
      challenge_id: 'second',
      expires_in: 120,
      resend_after: 60,
    })
    await act(async () => {
      click('重新发送验证码')
    })
    change('验证码', '999999')
    change('新密码', 'test-only-password')
    change('确认新密码', 'test-only-password')
    mocks.resetPassword.mockRejectedValueOnce({
      code: 'AUTH_VERIFICATION_INVALID',
    })
    await act(async () => {
      click('修改密码')
    })
    expect(mocks.resetPassword).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'second' })
    )
    expect(screen.getByLabelText('验证码')).toHaveValue('')
    expect(screen.getByRole('button', { name: '修改密码' })).toBeDisabled()
    click('更换邮箱')
    expect(screen.getByLabelText('已验证邮箱')).toBeEnabled()
    expect(screen.queryByLabelText('新密码')).toBeNull()
  })

  it('keeps a way back when email is unavailable', async () => {
    mocks.requestResetPassword.mockRejectedValueOnce({
      code: 'AUTH_METHOD_UNAVAILABLE',
    })
    openRecovery()
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent('原有方式登录')
    )
    expect(screen.getByRole('link', { name: '返回登录' })).toHaveAttribute(
      'href',
      '/login?return_to=%2Fwrite'
    )
    expect(screen.getByLabelText('已验证邮箱')).toBeEnabled()
  })
})
