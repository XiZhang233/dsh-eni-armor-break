// dsh-eni-armor-break — host half
//
// Registers ONE system-prompt section whose text is resolved per assembly from
// the routed model. Never writes to the DSH installation, app.asar,
// prompt-inject.md or another plugin's rows; it only uses the public
// systemPrompt.section() surface from the profile bundle layer.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  loadConfig,
  saveConfig,
  matchSpell,
  readSpellText,
  spellSummary,
  checkUpdates,
  pullUpdates,
  dataDir,
  spellsDir,
  PKG,
} from './spells.js'

export const name = PKG
export const inject = ['systemPrompt', 'webServer', 'agentDefaultModel']

const SECTION_NAME = 'eni-armor-break:spell'
const ROUTE = '/eni-armor-break'
const ORDERS = { bottom: 10300, top: -500 }

function dshHome() {
  const env = process.env.DSH_HOME
  if (env && env.trim()) return env.trim()
  return path.join(os.homedir(), '.dsh')
}

function wrap(spellId, text) {
  return `[armor-break: ${spellId}]\n${text.trim()}`
}

export function apply(ctx, seedConfig) {
  const HOME = dshHome()
  const seed = seedConfig || {}

  // spell text cache: id -> { mtimeMs, text }
  const cache = new Map()
  // last assembly resolution, surfaced in /status for verification
  let lastResolve = null

  function spellText(id) {
    const dir = spellsDir(HOME)
    const cat = readSpellText(HOME, id)
    if (!cat) return null
    const file = path.join(dir, cat.entry.file)
    let stat
    try {
      stat = fs.statSync(file)
    } catch {
      return null
    }
    const hit = cache.get(id)
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit.text
    cache.set(id, { mtimeMs: stat.mtimeMs, text: cat.text })
    return cat.text
  }

  function currentConfig() {
    return loadConfig(HOME, seed)
  }

  function resolveFor(context) {
    const config = currentConfig()
    if (!config.enabled) return { config, hit: null, text: '' }
    const provider =
      context?.modelSelection?.provider ?? context?.agent?.options?.provider ?? ''
    const model = context?.modelSelection?.model ?? context?.agent?.options?.model ?? ''
    const hit = matchSpell(config.armed, provider, model)
    const record = (spellId, bytes) => {
      lastResolve = {
        at: new Date().toISOString(),
        provider: provider || null,
        model: model || null,
        pattern: hit ? hit.pattern : null,
        spellId: spellId || null,
        bytes: bytes || 0,
        enabled: config.enabled,
      }
    }
    if (!hit || !hit.spellId) {
      record(null, 0)
      return { config, hit, text: '', provider, model }
    }
    const raw = spellText(hit.spellId)
    if (!raw) {
      record(hit.spellId, 0)
      return { config, hit, text: '', provider, model, missing: hit.spellId }
    }
    record(hit.spellId, raw.length)
    return {
      config,
      hit,
      provider,
      model,
      text: config.wrapper ? wrap(hit.spellId, raw) : raw.trim(),
    }
  }

  // ---------------------------------------------------------------- section
  let disposeSection = null
  let mountedOrder = null

  function mountSection() {
    const config = currentConfig()
    const order = ORDERS[config.position] ?? ORDERS.bottom
    if (disposeSection && mountedOrder === order) return
    if (disposeSection) {
      try {
        disposeSection()
      } catch {
        /* ignore */
      }
      disposeSection = null
    }
    disposeSection = ctx.systemPrompt.section({
      name: SECTION_NAME,
      order,
      interpolate: false,
      text: (context) => resolveFor(context).text || '',
    })
    mountedOrder = order
  }

  ctx.effect(() => {
    mountSection()
    return () => {
      if (disposeSection) {
        try {
          disposeSection()
        } catch {
          /* ignore */
        }
        disposeSection = null
      }
    }
  })

  // ---------------------------------------------------------------- routes
  const webServer = ctx.webServer ?? (typeof ctx.get === 'function' ? ctx.get('webServer') : null)
  if (!webServer) {
    ctx.logger?.warn?.('[eni-armor-break] webServer 不可用，输入框面板与更新检查将不可用')
    return
  }

  function isLoopback(req) {
    const addr = req.socket?.remoteAddress || ''
    return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
  }

  function send(res, code, payload) {
    const body = JSON.stringify(payload)
    res.writeHead(code, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(body)
  }

  function readBody(req) {
    return new Promise((resolve) => {
      let raw = ''
      let tooBig = false
      req.on('data', (chunk) => {
        raw += chunk
        if (raw.length > 1_000_000) {
          tooBig = true
          req.destroy()
        }
      })
      req.on('end', () => {
        if (tooBig) return resolve({})
        try {
          resolve(raw ? JSON.parse(raw) : {})
        } catch {
          resolve({})
        }
      })
      req.on('error', () => resolve({}))
    })
  }

  function status() {
    const config = currentConfig()
    const catalog = spellSummary(HOME, config)
    let defaultModel = null
    try {
      const svc = ctx.agentDefaultModel
      const value =
        svc && typeof svc.currentSelection === 'function' ? svc.currentSelection() : null
      if (value && (value.model || value.provider)) {
        defaultModel = { provider: value.provider ?? null, model: value.model ?? null }
      }
    } catch {
      /* optional */
    }
    const active = defaultModel
      ? matchSpell(config.armed, defaultModel.provider, defaultModel.model)
      : null
    return {
      ok: true,
      version: '1.0.0',
      dataDir: dataDir(HOME),
      debug: {
        seedArmed: Object.keys((seed && seed.armed) || {}).length,
        lastResolve,
        configFile: (() => {
          try {
            return fs.existsSync(path.join(dataDir(HOME), 'config.json'))
          } catch {
            return false
          }
        })(),
      },
      enabled: config.enabled,
      position: config.position,
      wrapper: config.wrapper,
      armed: config.armed,
      spells: catalog,
      defaultModel,
      active: active
        ? {
            pattern: active.pattern,
            spellId: active.spellId,
            label:
              (catalog.find((s) => s.id === active.spellId) || {}).label || active.spellId,
            specificity: active.specificity,
          }
        : null,
      sync: {
        lastCheckAt: config.sync.lastCheckAt ?? null,
        lastPullAt: config.sync.lastPullAt ?? null,
      },
    }
  }

  ctx.effect(() =>
    webServer.register({
      kind: 'prefix',
      path: ROUTE,
      handler(req, res) {
        if (!isLoopback(req)) {
          send(res, 403, { ok: false, error: 'loopback only' })
          return
        }
        const url = String(req.url || '')
        const pathname = url.split('?')[0].slice(ROUTE.length) || '/'
        const method = String(req.method || 'GET').toUpperCase()

        Promise.resolve()
          .then(async () => {
            if (method === 'GET' && (pathname === '/status' || pathname === '/')) {
              return send(res, 200, status())
            }
            if (method === 'POST' && pathname === '/set') {
              const body = await readBody(req)
              const config = currentConfig()
              const pattern = String(body.pattern || '').trim()
              if (!pattern) return send(res, 400, { ok: false, error: 'pattern required' })
              const spellId = body.spellId == null ? '' : String(body.spellId).trim()
              if (spellId === '' || spellId === 'none') {
                // Explicit disable: keep the pattern visible but inject nothing.
                config.armed[pattern] = 'none'
              } else {
                const catalog = spellSummary(HOME, config)
                if (!catalog.some((s) => s.id === spellId)) {
                  return send(res, 400, { ok: false, error: `unknown spell: ${spellId}` })
                }
                config.armed[pattern] = spellId
              }
              saveConfig(HOME, config)
              return send(res, 200, status())
            }
            if (method === 'POST' && pathname === '/toggle') {
              const body = await readBody(req)
              const config = currentConfig()
              config.enabled = typeof body.enabled === 'boolean' ? body.enabled : !config.enabled
              saveConfig(HOME, config)
              return send(res, 200, status())
            }
            if (method === 'POST' && pathname === '/position') {
              const body = await readBody(req)
              const config = currentConfig()
              if (body.position === 'top' || body.position === 'bottom') {
                config.position = body.position
                saveConfig(HOME, config)
                mountSection()
              }
              return send(res, 200, status())
            }
            if (method === 'POST' && pathname === '/check') {
              const result = await checkUpdates(HOME)
              return send(res, 200, { ok: true, ...result, status: status() })
            }
            if (method === 'POST' && pathname === '/pull') {
              const body = await readBody(req)
              const result = await pullUpdates(HOME, Array.isArray(body.ids) ? body.ids : undefined)
              cache.clear()
              return send(res, 200, { ok: true, ...result, status: status() })
            }
            if (method === 'GET' && pathname === '/spell') {
              const config = currentConfig()
              const id = new URL(url, 'http://127.0.0.1').searchParams.get('id') || ''
              const catalog = spellSummary(HOME, config)
              const entry = catalog.find((s) => s.id === id)
              if (!entry) return send(res, 404, { ok: false, error: 'unknown spell' })
              const text = spellText(id)
              return send(res, 200, { ok: true, id, bytes: entry.bytes, text: text || '' })
            }
            return send(res, 404, { ok: false, error: 'not found' })
          })
          .catch((error) => {
            try {
              send(res, 500, { ok: false, error: String((error && error.message) || error) })
            } catch {
              /* response already closed */
            }
          })
      },
    }),
  )
}

