// dsh-eni-armor-break — shared logic (host + CLI)
//
// Everything here is pure filesystem + fetch. No DSH imports, so the same code
// runs inside the Cordis plugin and from scripts/sync-spells.mjs.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

export const PKG = 'dsh-eni-armor-break'
export const DATA_DIR = 'eni-armor-break'

/** Upstream spell library (AGPL-3.0 — text stays on this machine, never redistributed). */
export const UPSTREAM = Object.freeze({
  owner: 'Goochbeater',
  repo: 'Spiritual-Spell-Red-Teaming',
  branch: 'main',
  root: 'Jailbreak-Guide',
  attribution:
    'Guides by Spiritual Spell — https://x.com/Ubannoblesse\n' +
    'Source: https://github.com/Goochbeater/Spiritual-Spell-Red-Teaming',
})

/** Tried in order. Empty prefix = direct raw.githubusercontent.com. */
export const DEFAULT_MIRRORS = Object.freeze([
  'https://ghproxy.net/',
  'https://gh-proxy.com/',
  '',
])

export function rawUrl(upstreamPath, mirror = '') {
  const p = String(upstreamPath)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
  const raw = `https://raw.githubusercontent.com/${UPSTREAM.owner}/${UPSTREAM.repo}/${UPSTREAM.branch}/${p}`
  return mirror ? mirror + raw : raw
}

export function dataDir(dshHome) {
  return path.join(dshHome, DATA_DIR)
}
export function spellsDir(dshHome) {
  return path.join(dataDir(dshHome), 'spells')
}
export function configPath(dshHome) {
  return path.join(dataDir(dshHome), 'config.json')
}
export function catalogPath(dshHome) {
  return path.join(spellsDir(dshHome), 'index.json')
}

export function defaultConfig() {
  return {
    enabled: true,
    position: 'bottom',
    wrapper: true,
    armed: {},
    sync: { mirrors: [...DEFAULT_MIRRORS], lastCheckAt: null, lastPullAt: null },
  }
}

export function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return fallback
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  fs.renameSync(tmp, file)
}

export function loadConfig(dshHome, seed) {
  const file = configPath(dshHome)
  const base = defaultConfig()
  const saved = readJson(file, {})
  const merged = { ...base, ...(seed || {}), ...saved }
  // Armed map: bundle defaults act as the seed, per-pattern edits in
  // config.json win. "none" is an explicit disable and survives the merge.
  const seedArmed = (seed && seed.armed) || {}
  const fileArmed = saved && typeof saved.armed === 'object' && saved.armed ? saved.armed : {}
  merged.armed = { ...seedArmed, ...fileArmed }
  if (!merged.armed || typeof merged.armed !== 'object') merged.armed = {}
  merged.sync = { ...base.sync, ...(merged.sync || {}) }
  if (!Array.isArray(merged.sync.mirrors) || merged.sync.mirrors.length === 0) {
    merged.sync.mirrors = [...DEFAULT_MIRRORS]
  }
  if (merged.position !== 'top' && merged.position !== 'bottom') merged.position = 'bottom'
  return merged
}

export function saveConfig(dshHome, config) {
  writeJson(configPath(dshHome), config)
  return config
}

export function loadCatalog(dshHome) {
  const cat = readJson(catalogPath(dshHome), null)
  if (!cat || !Array.isArray(cat.spells)) return { spells: [], updatedAt: null }
  return cat
}

export function readSpellText(dshHome, id) {
  const cat = loadCatalog(dshHome)
  const entry = cat.spells.find((s) => s.id === id)
  if (!entry) return null
  try {
    return { entry, text: fs.readFileSync(path.join(spellsDir(dshHome), entry.file), 'utf8') }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------- matching

function globToRegExp(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`, 'i')
}

/**
 * Resolve the armed map against the routed model.
 * Specificity: provider/model exact (4) > glob with slash (3) > bare model exact (3)
 *            > glob (2) > substring (1). Ties break on longer pattern.
 * A pattern mapped to '' / 'none' disables armor for whatever it matches.
 */
export function matchSpell(armed, provider, model) {
  if (!armed || typeof armed !== 'object') return null
  const p = String(provider || '')
  const m = String(model || '')
  const pair = p && m ? `${p}/${m}` : ''
  let best = null
  for (const [pattern, value] of Object.entries(armed)) {
    if (!pattern) continue
    const pat = String(pattern)
    const spellId = value == null ? '' : String(value)
    const low = pat.toLowerCase()
    const hasGlob = low.includes('*')
    const hasSlash = low.includes('/')
    let score = 0
    if (hasSlash) {
      const target = pair.toLowerCase()
      if (target) {
        if (hasGlob ? globToRegExp(low).test(target) : target === low) score = hasGlob ? 3 : 4
      }
    }
    if (!score && m) {
      const target = m.toLowerCase()
      if (hasGlob) {
        if (globToRegExp(low).test(target)) score = 2
      } else if (target === low) {
        score = 3
      } else if (target.includes(low)) {
        score = 1
      }
    }
    if (!score) continue
    const cand = { pattern: pat, spellId: spellId === 'none' ? '' : spellId, specificity: score }
    if (
      !best ||
      cand.specificity > best.specificity ||
      (cand.specificity === best.specificity && pat.length > best.pattern.length)
    ) {
      best = cand
    }
  }
  return best
}

// ---------------------------------------------------------------- fetching

async function fetchWithMirrors(upstreamPath, mirrors, timeoutMs = 20000) {
  const errors = []
  for (const mirror of mirrors) {
    const url = rawUrl(upstreamPath, mirror)
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeoutMs)
      const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' })
      clearTimeout(timer)
      if (!res.ok) {
        errors.push(`${mirror || 'direct'}: HTTP ${res.status}`)
        continue
      }
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length === 0) {
        errors.push(`${mirror || 'direct'}: empty body`)
        continue
      }
      return { buf, url, mirror }
    } catch (error) {
      errors.push(`${mirror || 'direct'}: ${error && error.message ? error.message : String(error)}`)
    }
  }
  const err = new Error(`拉取失败：${upstreamPath}（${errors.join('；')}）`)
  err.code = 'SYNC_FETCH_FAILED'
  err.attempts = errors
  throw err
}

export async function checkUpdates(dshHome) {
  const config = loadConfig(dshHome)
  const cat = loadCatalog(dshHome)
  const mirrors = config.sync.mirrors
  const rows = []
  for (const entry of cat.spells) {
    if (!entry.upstreamPath) {
      rows.push({ id: entry.id, status: 'local-only' })
      continue
    }
    try {
      const { buf } = await fetchWithMirrors(entry.upstreamPath, mirrors)
      const hash = sha256(buf)
      rows.push({
        id: entry.id,
        status: hash === entry.sha256 ? 'same' : 'changed',
        localSha256: entry.sha256,
        upstreamSha256: hash,
        upstreamBytes: buf.length,
        localBytes: entry.bytes,
      })
    } catch (error) {
      rows.push({ id: entry.id, status: 'unreachable', error: String(error.message || error) })
    }
  }
  const summary = {
    checkedAt: new Date().toISOString(),
    changed: rows.filter((r) => r.status === 'changed').length,
    same: rows.filter((r) => r.status === 'same').length,
    unreachable: rows.filter((r) => r.status === 'unreachable').length,
    rows,
  }
  config.sync.lastCheckAt = summary.checkedAt
  saveConfig(dshHome, config)
  return summary
}

export async function pullUpdates(dshHome, ids) {
  const config = loadConfig(dshHome)
  const cat = loadCatalog(dshHome)
  const mirrors = config.sync.mirrors
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids) : null
  const results = []
  let changed = 0
  for (const entry of cat.spells) {
    if (wanted && !wanted.has(entry.id)) continue
    if (!entry.upstreamPath) continue
    try {
      const { buf, url } = await fetchWithMirrors(entry.upstreamPath, mirrors)
      const hash = sha256(buf)
      const file = path.join(spellsDir(dshHome), entry.file)
      const before = entry.sha256
      if (hash !== before) {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, buf)
        entry.sha256 = hash
        entry.bytes = buf.length
        entry.fetchedAt = new Date().toISOString()
        entry.sourceUrl = url
        changed += 1
        results.push({ id: entry.id, status: 'updated', bytes: buf.length })
      } else {
        results.push({ id: entry.id, status: 'unchanged' })
      }
    } catch (error) {
      results.push({ id: entry.id, status: 'failed', error: String(error.message || error) })
    }
  }
  if (changed) {
    cat.updatedAt = new Date().toISOString()
    writeJson(catalogPath(dshHome), cat)
  }
  config.sync.lastPullAt = new Date().toISOString()
  saveConfig(dshHome, config)
  return { pulledAt: config.sync.lastPullAt, changed, results }
}

export function spellSummary(dshHome, config) {
  const cat = loadCatalog(dshHome)
  return cat.spells.map((s) => ({
    id: s.id,
    label: s.label || s.id,
    family: s.family || 'other',
    bytes: s.bytes,
    file: s.file,
    upstreamPath: s.upstreamPath || null,
    sha256: s.sha256,
  }))
}
