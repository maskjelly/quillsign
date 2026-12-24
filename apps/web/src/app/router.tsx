import type { ComponentType } from 'react'
import { createBrowserRouter, type RouteObject } from 'react-router'
import { AppShell } from './AppShell'
import { PublicShell } from './PublicShell'
import { RequireAuth } from './RequireAuth'
import { RootLayout } from './RootLayout'
import { RouteError } from './RouteError'
import { FOCUS_CHROME, ROUTES } from './routes'

// The route tree (docs/ARCHITECTURE.md §12). Every feature page is a lazy chunk with a default export.
// Owner: frontend-shell. Feature agents never need to edit this file: their page module already exists.
type PageModule = { default: ComponentType }
const page = (load: () => Promise<PageModule>) => async () => ({ Component: (await load()).default })

export function createRouter(eeRoutes: RouteObject[] = []) {
  const routes: RouteObject[] = [
    {
      Component: RootLayout,
      ErrorBoundary: RouteError,
      children: [
        // No shell: these pages bring their own chrome.
        { path: ROUTES.home, lazy: page(() => import('../features/quick-sign/QuickSignPage')) },
        { path: ROUTES.sign, lazy: page(() => import('../features/signing/SignerPage')) },
        { path: ROUTES.phoneDraw, lazy: page(() => import('../features/phone-draw/PhoneDrawPage')) },

        // Public pages.
        {
          Component: PublicShell,
          children: [
            { path: ROUTES.pricing, lazy: page(() => import('../features/marketing/PricingPage')) },
            { path: ROUTES.verify, lazy: page(() => import('../features/verify/VerifyPage')) },
            { path: ROUTES.terms, lazy: page(() => import('../features/marketing/legal/TermsPage')) },
            { path: ROUTES.privacy, lazy: page(() => import('../features/marketing/legal/PrivacyPage')) },
            { path: ROUTES.esignDisclosure, lazy: page(() => import('../features/marketing/legal/EsignDisclosurePage')) },
          ],
        },

        // Account screens: centred card with the logo above (DESIGN.md §5.3), no topbar.
        { path: ROUTES.login, lazy: page(() => import('../features/auth/LoginPage')) },
        { path: ROUTES.signup, lazy: page(() => import('../features/auth/SignupPage')) },
        { path: ROUTES.reset, lazy: page(() => import('../features/auth/ResetPasswordPage')) },
        { path: ROUTES.verifyEmail, lazy: page(() => import('../features/auth/VerifyEmailPage')) },
        { path: ROUTES.invite, lazy: page(() => import('../features/auth/InvitePage')) },
        { path: ROUTES.setup, lazy: page(() => import('../features/auth/SetupAdminPage')) },

        // Dev-only UI kit gallery (task #25); not part of production builds.
        ...(import.meta.env.DEV ? [{ path: '/dev/ui', lazy: page(() => import('./dev/UiGallery')) }] : []),

        // Signed-in app.
        {
          Component: RequireAuth,
          children: [
            {
              Component: AppShell,
              children: [
                { path: ROUTES.dashboard, lazy: page(() => import('../features/dashboard/DashboardPage')) },
                // Full-screen workspaces: no topbar/AppNav (handle FOCUS_CHROME, #107).
                { path: ROUTES.newEnvelope, handle: FOCUS_CHROME, lazy: page(() => import('../features/composer/NewEnvelopePage')) },
                { path: ROUTES.editEnvelope, handle: FOCUS_CHROME, lazy: page(() => import('../features/composer/ComposerPage')) },
                { path: ROUTES.envelope, lazy: page(() => import('../features/envelope/EnvelopeDetailPage')) },
                { path: ROUTES.templates, lazy: page(() => import('../features/templates/TemplatesPage')) },
                { path: ROUTES.editTemplate, handle: FOCUS_CHROME, lazy: page(() => import('../features/templates/TemplateEditorPage')) },
                { path: ROUTES.useTemplate, lazy: page(() => import('../features/templates/UseTemplatePage')) },
                { path: ROUTES.settings, lazy: page(() => import('../features/settings/SettingsPage')) },
                { path: ROUTES.settingsSection, lazy: page(() => import('../features/settings/SettingsPage')) },
                ...eeRoutes,
              ],
            },
          ],
        },

        { path: '*', lazy: page(() => import('./NotFound')) },
      ],
    },
  ]
  return createBrowserRouter(routes)
}
