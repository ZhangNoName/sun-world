import { SwButton as Button } from '@sun-world/ui/sw-button'
import { SwInput } from '@sun-world/ui/sw-input'
import { toast } from '@sun-world/ui/toast'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'

import { requestResetPassword, resetPassword } from '@/modules/account/api'
import {
  getAccountErrorCode,
  getAccountErrorMessage,
} from '@/modules/account/errors'
import type { VerificationChallenge } from '@/modules/account/types'
import { AuthPageShell } from './AuthPageShell'
import { safeAuthReturnTo } from './returnTo'

type Challenge = VerificationChallenge & { received: number }

export function PasswordRecoveryPage() {
  const [search] = useSearchParams()
  const returnTo = safeAuthReturnTo(search.get('return_to'), '/')
  const login =
    returnTo === '/'
      ? '/login'
      : '/login?return_to=' + encodeURIComponent(returnTo)
  const navigate = useNavigate()
  const active = useRef(false)
  const [email, setEmail] = useState('')
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<'send' | 'reset' | null>(null)
  const [elapsed, setElapsed] = useState(0)
  const [used, setUsed] = useState(false)
  const expired = challenge && elapsed >= challenge.expires_in
  const wait = challenge ? Math.max(0, challenge.resend_after - elapsed) : 0

  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    if (!challenge || expired) return
    const timer = window.setInterval(() => {
      setElapsed(Math.floor((Date.now() - challenge.received) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [challenge, expired])

  async function send() {
    if (pending || wait) return
    setPending('send')
    setError('')
    try {
      const next = await requestResetPassword({ email: email.trim() })
      setElapsed(0)
      setCode('')
      setUsed(false)
      setChallenge({ ...next, received: Date.now() })
    } catch (reason) {
      setError(
        getAccountErrorCode(reason) === 'AUTH_METHOD_UNAVAILABLE'
          ? '邮件服务暂不可用，请使用原有方式登录。'
          : getAccountErrorMessage(reason)
      )
    } finally {
      setPending(null)
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    if (!challenge) return send()
    if (used || expired) return
    if (!/^\d{6}$/.test(code)) return setError('请输入 6 位验证码。')
    if (password.length < 8 || password.length > 128)
      return setError('密码需为 8 到 128 个字符。')
    if (password !== confirmation) return setError('两次输入的密码不一致。')
    setPending('reset')
    setError('')
    try {
      await resetPassword({
        token: challenge.challenge_id,
        code,
        new_password: password,
      })
      if (!active.current) return
      toast.success('密码已更新，请使用新密码登录。')
      navigate(login, { replace: true })
    } catch (reason) {
      setUsed(true)
      setCode('')
      setError(
        getAccountErrorCode(reason) === 'AUTH_VERIFICATION_INVALID'
          ? '验证码无效或已过期，请重新获取。'
          : '未能确认更改结果。请尝试登录，或重新获取验证码。'
      )
    } finally {
      setPending(null)
    }
  }

  return (
    <AuthPageShell
      formTitle="找回密码"
      formDescription={
        challenge
          ? '如果该邮箱已绑定并完成验证，请查收验证码。修改密码后，所有设备都需要重新登录。'
          : '请输入在个人中心验证过的邮箱。尚未绑定邮箱时，请使用原有方式登录。'
      }
    >
      <form className="auth-form" onSubmit={submit}>
        <SwInput
          label="已验证邮箱"
          type="email"
          required
          autoComplete="email"
          value={email}
          onValueChange={setEmail}
          disabled={!!pending || !!challenge}
        />
        {challenge && (
          <>
            <SwInput
              label="验证码"
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              placeholder="6 位数字"
              value={code}
              onValueChange={setCode}
              disabled={!!pending || !!expired || used}
            />
            <SwInput
              label="新密码"
              autoComplete="new-password"
              type="password"
              maxLength={128}
              placeholder="8 到 128 个字符"
              value={password}
              onValueChange={setPassword}
              disabled={!!pending}
            />
            <SwInput
              label="确认新密码"
              autoComplete="new-password"
              type="password"
              maxLength={128}
              value={confirmation}
              onValueChange={setConfirmation}
              disabled={!!pending}
            />
          </>
        )}
        {error ? (
          <p className="auth-error" role="alert">
            {error}
          </p>
        ) : expired ? (
          <p className="auth-error" role="alert">
            验证码已过期，请重新获取。
          </p>
        ) : null}
        <Button
          size="lg"
          type="submit"
          loading={pending === (challenge ? 'reset' : 'send')}
          disabled={!!pending || !!expired || used}
        >
          {challenge ? '修改密码' : '发送验证码'}
        </Button>
        {challenge && (
          <>
            <Button
              type="button"
              variant="outline"
              onClick={send}
              loading={pending === 'send'}
              disabled={!!pending || wait > 0}
            >
              {wait ? wait + ' 秒后重新发送' : '重新发送验证码'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!!pending}
              onClick={() => {
                setUsed(false)
                setChallenge(null)
                setPassword('')
                setConfirmation('')
                setCode('')
                setError('')
              }}
            >
              更换邮箱
            </Button>
          </>
        )}
      </form>
      <nav className="auth-link" aria-label="登录">
        <Link to={login}>返回登录</Link>
      </nav>
    </AuthPageShell>
  )
}
