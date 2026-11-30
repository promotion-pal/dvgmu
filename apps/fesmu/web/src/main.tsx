import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './index.css'
import App from './App.tsx'
import { Toaster } from './shared/ui/sonner'
import { schedulaReloadUrl } from './widgets/schedula'

const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
const scheduleUrl = schedulaReloadUrl(window.location.href, navigation?.type)
if (scheduleUrl) window.history.replaceState(window.history.state, '', scheduleUrl)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
      {/* Every toast() in the app renders here; without it they were silent. */}
      <Toaster richColors position="top-right" />
    </BrowserRouter>
  </StrictMode>,
)
