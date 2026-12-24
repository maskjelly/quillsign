import type { VercelConfig } from '@vercel/config/v1'

// One Vercel project for the whole app (docs/DEPLOY-VERCEL.md). apps/server/vercel-build.mjs builds the web app and the
// server functions into .vercel/output (Build Output API), which Vercel deploys as-is, and applies the database
// migrations to Turso at build time.
//
// Background jobs: Vercel Schedules invoke the private `jobs` function (schedule/v1beta trigger); the schedule name
// selects the job group (apps/server/src/vercel/jobs.ts). Hobby allows at most every 15 minutes with a 15-minute
// jitter, so frequent work (webhooks, bulk send, completion) also runs right after API requests (src/vercel/api.ts).
export const config: VercelConfig = {
  framework: null,
  installCommand: 'pnpm install --frozen-lockfile',
  buildCommand: 'node apps/server/vercel-build.mjs',
  schedules: {
    'jobs-frequent': { schedule: '*/15 * * * *', function: 'jobs' },
    'jobs-hourly': { schedule: '7 * * * *', function: 'jobs' },
    'jobs-daily': { schedule: '23 3 * * *', function: 'jobs' },
  },
}
