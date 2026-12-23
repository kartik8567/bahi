import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { ErrorBoundary } from './ErrorBoundary'
import { requestPersistence } from './lib/db'
import { startSyncLoop, captureRef, captureShare } from './lib/sync'
import { startTranslator } from './i18n'
import { refreshUsers, startIdleWatch } from './lib/auth'
import { applyTheme } from './theme'

applyTheme()
captureRef()
captureShare()
void requestPersistence()
startSyncLoop()
void refreshUsers()
startIdleWatch()

const rootEl = document.getElementById('root')!
createRoot(rootEl).render(
  <StrictMode>
    <ErrorBoundary><App /></ErrorBoundary>
  </StrictMode>,
)
startTranslator(rootEl)
