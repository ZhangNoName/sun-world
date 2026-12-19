import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { SunIcon } from '@sun-world/icons/react'

import '@/i18n'

export function ToolboxBackLink({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation()
  const label = t('navigation.backToTools')
  return (
    <Link
      to="/tools"
      aria-label={label}
      className="inline-flex min-h-9 w-fit items-center gap-1 rounded-sm text-sm font-medium text-(--primary)! hover:underline!"
    >
      <SunIcon name="chevron-left" size={16} />
      {compact ? t('navigation.tools') : label}
    </Link>
  )
}
