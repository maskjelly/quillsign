import { ChartLine } from 'lucide-react'
import AnalyticsPage from '../analytics/AnalyticsPage'

// Team analytics (ee feature 'analytics'), loaded by apps/web/src/app/ee.ts.
export const path = '/analytics'
export const nav = { label: 'Analytics', section: 'main' as const, icon: ChartLine, feature: 'analytics' as const, order: 10, roles: ['owner', 'admin'] as const }
export default AnalyticsPage
