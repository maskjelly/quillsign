#!/usr/bin/env node
// Screenshot runner for the swarm (pnpm screenshot). Opens a URL in headless Chromium (Playwright),
// optionally performs actions, saves .swarm/screenshots/<NN>-<slug>.png and records it in the board.
//
// Usage:
//   pnpm screenshot <url> [options]
//   pnpm screenshot --isolated /pricing            # own build snapshot + port + temp DATA_DIR, stopped after
//   pnpm screenshot --script shots.json            # several shots, see "Script file" below
//   pnpm screenshot file:///abs/path/mockup.html   # a local HTML file, no server needed
// Scripted scenarios with API seeding (envelopes, signing links) are Playwright specs instead:
// e2e/screenshots/*.shot.ts, run with `pnpm screenshots` (docs/TESTING.md).
//
// Options:
//   --isolated             start an isolated instance (tools/instance.ts); relative URLs resolve against it
//   --base <url>           resolve relative URLs against this running instance
//   --login                sign up a fresh account on the target first and take shots signed in
//   --name <slug>          file slug (default: derived from the URL path)
//   --caption <text>       caption for the board screenshots table (default: the URL)
//   --author <agent>       board author (default: $SWARM_AGENT or "unknown")
//   --task <id>            board task id (default: $SWARM_TASK)
//   --mobile               390x844 viewport, touch, DPR 3 (default: desktop 1440x900, DPR 2)
//   --width <px> --height <px>
//   --full                 full-page screenshot
//   --dark                 emulate prefers-color-scheme: dark
//   --no-record            do not write to the board
//   --timeout <ms>         per-step timeout (default 15000)
// Actions (run in the order given, after the page loads):
//   --wait <selector>      wait until visible           --click <selector>
//   --fill <selector>=<v>  type into an input            --press <key>        (e.g. Enter)
//   --upload <selector>=<file path>                      --sleep <ms>
//   --goto <url>           navigate again                --eval <js>          run JS in the page
//   --shot <slug>          take an extra intermediate screenshot now
// URLs: http(s)://, file:// (opened directly), or a path like /pricing resolved against --isolated / --base.
// Selectors are Playwright selectors: CSS, text=…, role=button[name="Send"], etc.
//
// Script file (JSON): [{ "url": "...", "name": "...", "caption": "...", "mobile": false, "full": false,
//   "actions": [{ "click": "text=Sign" }, { "fill": ["#email", "a@b.c"] }, { "upload": ["input[type=file]", "x.pdf"] }] }]
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { recordShot, reserveShotPath, shotOwner, slugify } from './shots.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Has a scheme (http:, https:, file:, data:, about:...), so it is opened as given rather than resolved against a base. */
const isAbsoluteUrl = (u) => /^[a-z][a-z0-9+.-]*:/i.test(u)
const isHttpUrl = (u) => /^https?:/i.test(u)

/** Default slug: the file name for file:// URLs, the path for web URLs ("home" for /). */
function defaultSlug(url) {
  const u = new URL(url)
  if (u.protocol === 'file:') return slugify(path.basename(decodeURIComponent(u.pathname)).replace(/\.[^.]+$/, ''))
  const s = slugify(u.pathname)
  return s === 'page' ? 'home' : s
}

function parseArgs(argv) {
  const opts = { actions: [], record: true, timeout: 15000 }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    const pair = (v) => {
      const eq = v.lastIndexOf('=')
      if (eq < 1) throw new Error(`${a} expects <selector>=<value>`)
      return [v.slice(0, eq), v.slice(eq + 1)]
    }
    switch (a) {
      case '--name': opts.name = next(); break
      case '--caption': opts.caption = next(); break
      case '--author': opts.author = next(); break
      case '--task': opts.task = Number(next()); break
      case '--isolated': opts.isolated = true; break
      case '--base': opts.base = next(); break
      case '--login': opts.login = true; break
      case '--mobile': opts.mobile = true; break
      case '--width': opts.width = Number(next()); break
      case '--height': opts.height = Number(next()); break
      case '--full': opts.full = true; break
      case '--dark': opts.dark = true; break
      case '--no-record': opts.record = false; break
      case '--timeout': opts.timeout = Number(next()); break
      case '--script': opts.script = next(); break
      case '--wait': opts.actions.push({ wait: next() }); break
      case '--click': opts.actions.push({ click: next() }); break
      case '--fill': opts.actions.push({ fill: pair(next()) }); break
      case '--upload': opts.actions.push({ upload: pair(next()) }); break
      case '--press': opts.actions.push({ press: next() }); break
      case '--sleep': opts.actions.push({ sleep: Number(next()) }); break
      case '--goto': opts.actions.push({ goto: next() }); break
      case '--eval': opts.actions.push({ eval: next() }); break
      case '--shot': opts.actions.push({ shot: next() }); break
      case '-h': case '--help': opts.help = true; break
      default:
        if (a.startsWith('--')) throw new Error(`Unknown option ${a}`)
        opts.url = a
    }
  }
  return opts
}

async function runShot(browser, shot, defaults) {
  const o = { ...defaults, ...shot, actions: shot.actions ?? defaults.actions ?? [] }
  if (!o.url) throw new Error('No URL given')
  if (!isAbsoluteUrl(o.url)) {
    if (!o.base) throw new Error(`Relative URL ${o.url}: pass --isolated or --base <url>`)
    o.url = new URL(o.url, o.base).href
  }
  const viewport = o.mobile ? { width: 390, height: 844 } : { width: o.width ?? 1440, height: o.height ?? 900 }
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: o.mobile ? 3 : 2,
    isMobile: !!o.mobile,
    hasTouch: !!o.mobile,
    colorScheme: o.dark ? 'dark' : 'light',
  })
  if (o.session && isHttpUrl(o.url)) {
    const u = new URL(o.url)
    await context.addCookies([{ name: 'qs_session', value: o.session, domain: u.hostname, path: '/', httpOnly: true, sameSite: 'Lax' }])
  }
  const page = await context.newPage()
  page.setDefaultTimeout(o.timeout)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const saved = []
  const save = async (slug, caption) => {
    const { file, release } = reserveShotPath(slug)
    try {
      await page.screenshot({ path: file, fullPage: !!o.full })
    } finally {
      release()
    }
    const recorded = o.record && recordShot(file, caption, o.author, o.task)
    saved.push(file)
    console.log(`saved ${path.relative(root, file)}${recorded ? ' (recorded on board)' : ''}`)
  }
  try {
    await page.goto(o.url, { waitUntil: 'networkidle' })
    for (const act of o.actions) {
      if (act.wait) await page.locator(act.wait).first().waitFor({ state: 'visible' })
      else if (act.click) await page.locator(act.click).first().click()
      else if (act.fill) await page.locator(act.fill[0]).first().fill(act.fill[1])
      else if (act.upload) await page.locator(act.upload[0]).first().setInputFiles(path.resolve(act.upload[1]))
      else if (act.press) await page.keyboard.press(act.press)
      else if (act.sleep) await page.waitForTimeout(act.sleep)
      else if (act.goto) await page.goto(new URL(act.goto, o.url).href, { waitUntil: 'networkidle' })
      else if (act.eval) await page.evaluate(act.eval)
      else if (act.shot) await save(act.shot, `${o.caption ?? o.url} (${act.shot})`)
    }
    await page.waitForLoadState('networkidle').catch(() => {})
    const slug = o.name ?? defaultSlug(o.url)
    await save(o.mobile ? `${slug}-mobile` : slug, o.caption ?? o.url)
  } finally {
    if (errors.length) console.warn(`page errors:\n  ${errors.join('\n  ')}`)
    await context.close()
  }
  return saved
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help || (!opts.url && !opts.script)) {
    console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1).filter((l, i, all) => all.slice(0, i + 1).every((x) => x.startsWith('//'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'))
    process.exit(opts.help ? 0 : 1)
  }
  opts.author ??= shotOwner().author
  opts.task ??= shotOwner().taskId ?? undefined
  const shots = opts.script ? JSON.parse(readFileSync(opts.script, 'utf8')) : [{ url: opts.url }]
  let instance
  if (opts.isolated) {
    const { startInstance } = await import('./instance.ts')
    instance = await startInstance({ log: (m) => console.log(`[instance] ${m}`) })
    opts.base = instance.baseURL
  }
  const browser = await chromium.launch()
  try {
    if (opts.login) {
      const httpShot = shots.map((s) => s.url).find((u) => u && isHttpUrl(u))
      const target = opts.base ?? (httpShot && new URL(httpShot).origin)
      if (!target) throw new Error('--login needs an http(s) URL or --base/--isolated to sign up against')
      const { signup } = await import('../e2e/helpers/api.ts')
      const client = await signup({ baseURL: target })
      opts.session = client.sessionCookie
      console.log(`signed in as ${client.email}`)
    }
    for (const shot of shots) await runShot(browser, shot, opts)
  } finally {
    await browser.close()
    await instance?.stop()
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
