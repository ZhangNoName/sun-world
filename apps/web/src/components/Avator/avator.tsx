import { useTranslation } from 'react-i18next'
import { NavLink } from 'react-router'

import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { SwTooltip } from '@sun-world/ui/sw-tooltip'

import { useAuthStore } from '@/store/auth'

export function Avator() {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.user)
  const label = user ? t('navigation.account') : t('login.loginBtn')
  return (
    <SwTooltip
      side="bottom"
      content={user?.name ? `${label} · ${user.name}` : label}
    >
      <SwButton asChild variant="ghost" size="icon">
        <NavLink to={user ? '/me' : '/login'} aria-label={label}>
          <SunIcon name={user ? 'user' : 'log-in'} />
        </NavLink>
      </SwButton>
    </SwTooltip>
  )
}

export default Avator
