import { useTranslation } from 'react-i18next'

import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { DropdownMenuItem } from '@sun-world/ui/sw-dropdown-menu'

import { useTheme } from '@/shared/design'

export function ThemeSwitch({ asMenuItem = false }: { asMenuItem?: boolean }) {
  const { t } = useTranslation()
  const { resolvedMode, toggleMode } = useTheme()
  const dark = resolvedMode === 'dark'
  const label = dark
    ? t('navigation.switchLight', '切换到浅色模式')
    : t('navigation.switchDark', '切换到深色模式')

  const icon = <SunIcon name={dark ? 'sun' : 'moon'} />
  if (asMenuItem) {
    return (
      <DropdownMenuItem onSelect={toggleMode}>
        {icon}
        {label}
      </DropdownMenuItem>
    )
  }
  return (
    <div className="theme-switch">
      <SwButton
        className="theme-switch__quick"
        variant="ghost"
        size="icon"
        aria-label={label}
        onClick={toggleMode}
      >
        {icon}
      </SwButton>
    </div>
  )
}

export default ThemeSwitch
