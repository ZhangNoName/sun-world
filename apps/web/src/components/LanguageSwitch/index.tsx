import { useTranslation } from 'react-i18next'

import { SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import { DropdownMenuItem } from '@sun-world/ui/sw-dropdown-menu'

import { setLocale } from '@/i18n'

export function LanguageSwitch({
  asMenuItem = false,
}: {
  asMenuItem?: boolean
}) {
  const { i18n, t } = useTranslation()
  const next = i18n.language === 'en' ? 'zh' : 'en'
  const label = t('navigation.switchLanguage')
  const toggle = () => void setLocale(next)
  if (asMenuItem) {
    return (
      <DropdownMenuItem onSelect={toggle}>
        <SunIcon name="languages" />
        {label}
      </DropdownMenuItem>
    )
  }
  return (
    <SwButton variant="ghost" size="sm" aria-label={label} onClick={toggle}>
      {next.toUpperCase()}
    </SwButton>
  )
}

export default LanguageSwitch
