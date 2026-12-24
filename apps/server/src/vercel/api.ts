import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getRequestListener } from '@hono/node-server'
import { registeredJobs, runDueJobs } from '../platform/jobs'
import { boot, waitUntil } from './boot'

// Vercel Function for /api/* and /sign/:token (routes in apps/server/vercel-build.mjs). Built to
// .vercel/output/functions/api.func/index.js; index.html of the web app sits next to it in web/.

const here = path.dirname(fileURLToPath(import.meta.url))
const webDistDir = path.join(here, 'web')

/**
 * Jobs that must not wait for the next schedule (Hobby: every 15 minutes at best): webhook delivery, bulk send,
 * completion retry/mail. After a request, the ones due in this instance run in waitUntil, so a busy deployment
 * delivers within seconds; the schedules (functions/jobs.func) are the backstop when there is no traffic.
 */
const PIGGYBACK_MAX_EVERY_MS = 60_000

export default getRequestListener(async (req) => {
  const { app, deps } = await boot({ webDistDir })
  const res = await app.fetch(req)
  waitUntil(runDueJobs(deps, registeredJobs().filter((j) => j.everyMs <= PIGGYBACK_MAX_EVERY_MS)))
  return res
})
