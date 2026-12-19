import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, NavLink } from 'react-router'

import { GithubOutlined, SunIcon } from '@sun-world/icons/react'
import { SwButton } from '@sun-world/ui/sw-button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@sun-world/ui/sw-dropdown-menu'
import { SwTooltip } from '@sun-world/ui/sw-tooltip'

import Avator from '@/components/Avator/avator'
import LanguageSwitch from '@/components/LanguageSwitch'
import ThemeSwitch from '@/components/ThemeSwitch'

const links = [
  ['box', '/tools', 'navigation.tools'],
  ['message-circle', '/aigc', 'navigation.chat'],
] as const

const moreLinks = [
  ['canvas', '/canvas', 'navigation.canvas'],
  ['edit', '/new_article', 'navigation.write'],
] as const

const clockFormat = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export function Header() {
  const { t } = useTranslation()
  const [time, setTime] = useState('')
  useEffect(() => {
    const update = () => setTime(clockFormat.format(new Date()))
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <header className="z-header theme-chrome">
      <Link to="/" className="brand">
        <img src="/logo.svg" alt="Sun World" />
        <span>Sun World</span>
      </Link>
      <nav aria-label={t('navigation.shortcuts')}>
        {links.map(([icon, path, key]) => {
          const label = t(key)
          return (
            <SwTooltip key={path} content={label} side="bottom">
              <SwButton asChild variant="ghost" size="icon">
                <NavLink to={path} aria-label={label}>
                  <SunIcon name={icon} />
                </NavLink>
              </SwButton>
            </SwTooltip>
          )
        })}
        <DropdownMenu>
          <SwTooltip content={t('navigation.more')} side="bottom">
            <DropdownMenuTrigger asChild>
              <SwButton
                variant="ghost"
                size="icon"
                aria-label={t('navigation.more')}
              >
                <SunIcon name="more-horizontal" />
              </SwButton>
            </DropdownMenuTrigger>
          </SwTooltip>
          <DropdownMenuContent align="end" sideOffset={8} className="min-w-44">
            {moreLinks.map(([icon, path, key]) => (
              <DropdownMenuItem key={path} asChild>
                <NavLink to={path}>
                  <SunIcon name={icon} />
                  {t(key)}
                </NavLink>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem asChild>
              <a
                href="https://github.com/ZhangNoName"
                target="_blank"
                rel="noreferrer"
              >
                <GithubOutlined />
                GitHub
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <LanguageSwitch asMenuItem />
            <ThemeSwitch asMenuItem />
          </DropdownMenuContent>
        </DropdownMenu>
        <Avator />
      </nav>
      <time className="header-clock" dateTime={time || undefined}>
        {time}
      </time>
    </header>
  )
}

export default Header
