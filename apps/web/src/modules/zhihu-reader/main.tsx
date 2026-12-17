import { createRoot } from 'react-dom/client'
import '@sun-world/ui/styles.css'
import '../../styles/design-tokens.css'
import './reader.css'
import { ToastProvider } from '@sun-world/ui/toast'
import { ReaderApp } from './ReaderApp'

const mode = window.matchMedia('(prefers-color-scheme: dark)')
function applyTheme() {
  document.documentElement.dataset.colorMode = mode.matches ? 'dark' : 'light'
}
mode.addEventListener('change', applyTheme)
applyTheme()

createRoot(document.getElementById('root')!).render(
  <>
    <ReaderApp />
    <ToastProvider
      position="bottom-center"
      theme="system"
      offset={84}
      mobileOffset={68}
      duration={2200}
    />
  </>
)
