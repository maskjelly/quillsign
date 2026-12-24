import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router'
import { loadEeRoutes } from './app/ee'
import { createRouter } from './app/router'
import { AppProviders } from './lib/session'
import './styles/tokens.css'
import './styles/base.css'
import './styles/mvp.css'
import './styles/shell.css'
import './ui/ui.css'

const { routes: eeRoutes } = await loadEeRoutes()
const router = createRouter(eeRoutes)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
)
