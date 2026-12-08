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
import { installDshGo } from './go-panel.js'
import { installGoModelStatus } from './go-model-status.js'

export const name = PKG
// 只硬依赖 systemPrompt（桌面与 dsh-go 引擎都有）。
// webServer / agentDefaultModel / dshGo 全部用 ctx.get(name, false) 取：
// 写进顶层 inject 会让缺该服务的宿主（dsh-go 没有 webServer）整个插件不加载。
export const inject = ['systemPrompt']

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
  // dsh-go 面板句柄（桌面端为 null）
  let goBridge = null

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
  // 桌面 / Web 才有 webServer；dsh-go 走原生面板，不注册 HTTP 路由。
  //
  // 注册必须延迟到 webServer 真正可用之后：本插件的硬依赖只有 systemPrompt，
  // 它在组合顺序里比 web 层的 webServer 更早就绪，apply 时一次性
  // ctx.get('webServer') 只能拿到 undefined，路由于是永远不注册，
  // 客户端随后一直收到 404（表现为「宿主未响应」）。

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
      const svc = (() => {
        try {
          return typeof ctx.get === 'function' ? ctx.get('agentDefaultModel', false) : null
        } catch {
          return null
        }
      })()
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

  ctx.inject(['webServer'], (host) => host.effect(() =>
    host.webServer.register({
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
  ))

  // ---------------------------------------------------------------- dsh-go 原生面板
  installGoModelStatus(ctx)
  // 桥接只在 dsh-go 引擎里存在；桌面/Web 上 installDshGo 直接返回空数组。
  try {
    goBridge = installDshGo(ctx, {
      home: HOME,
      warn: (message) => ctx.logger?.warn?.(`[eni-armor-break] ${message}`),
      getLastResolve: () => lastResolve,
    })
  } catch (error) {
    ctx.logger?.warn?.(`[eni-armor-break] dsh-go 面板安装失败：${(error && error.message) || error}`)
  }
}

