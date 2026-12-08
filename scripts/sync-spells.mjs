// dsh-eni-armor-break — download / refresh the spell library
//
//   node scripts/sync-spells.mjs            拉取缺失或已变化的词条到 $DSH_HOME
//   node scripts/sync-spells.mjs --check    只比对上游哈希，不写盘
//   node scripts/sync-spells.mjs --force    无视本地哈希，全部重下
//   node scripts/sync-spells.mjs --dir DIR  指定数据目录
//
// 词条清单来自仓库里的 catalog.upstream.json（由 scripts/build-catalog.mjs 生成），
// 所以运行期只需要 raw 文件，不需要 GitHub API。

import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  UPSTREAM,
  dataDir,
  spellsDir,
  catalogPath,
  loadConfig,
  saveConfig,
  sha256,
  readJson,
  writeJson,
} from '../lib/spells.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CATALOG_FILE = path.join(HERE, '..', 'catalog.upstream.json')

function resolveHome(argv) {
  const i = argv.indexOf('--dir')
  if (i >= 0 && argv[i + 1]) return argv[i + 1]
  return process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
}

function rawUrl(upstreamPath, mirror) {
  const encoded = upstreamPath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/')
  const raw = `https://raw.githubusercontent.com/${UPSTREAM.owner}/${UPSTREAM.repo}/${UPSTREAM.branch}/${encoded}`
  return mirror ? mirror + raw : raw
}

async function fetchOne(upstreamPath, mirrors, timeoutMs = 30000) {
  const errors = []
  for (const mirror of mirrors) {
    const url = rawUrl(upstreamPath, mirror)
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), timeoutMs)
      const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow' })
      clearTimeout(timer)
      if (!res.ok) {
        errors.push(`${mirror || 'direct'} HTTP ${res.status}`)
        continue
      }
      const buf = Buffer.from(await res.arrayBuffer())
      if (!buf.length) {
        errors.push(`${mirror || 'direct'} empty`)
        continue
      }
      return { buf, url }
    } catch (error) {
      errors.push(`${mirror || 'direct'} ${error.message}`)
    }
  }
  throw new Error(errors.join('；'))
}

async function pool(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  const runners = new Array(Math.min(limit, items.length)).fill(0).map(async () => {
    while (true) {
      const index = cursor++
      if (index >= items.length) return
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

export async function sync({ home, check = false, force = false, log = console.log, concurrency = 6 }) {
  const upstreamCatalog = JSON.parse(fs.readFileSync(CATALOG_FILE, 'utf8'))
  const sdir = spellsDir(home)
  fs.mkdirSync(sdir, { recursive: true })

  const config = loadConfig(home)
  const mirrors = config.sync.mirrors
  const previous = readJson(catalogPath(home), { spells: [] })
  const prevById = new Map((previous.spells || []).map((s) => [s.id, s]))

  const rows = await pool(upstreamCatalog.spells, concurrency, async (entry) => {
    const file = `${entry.id}.md`
    const target = path.join(sdir, file)
    const prior = prevById.get(entry.id)
    const localExists = fs.existsSync(target)

    // Fast path: nothing to do, and we already know the hash.
    if (!check && !force && localExists && prior && prior.bytes === entry.upstreamBytes) {
      return { ...entry, file, sha256: prior.sha256, status: 'kept' }
    }
    try {
      const { buf, url } = await fetchOne(entry.upstreamPath, mirrors)
      const hash = sha256(buf)
      if (check) {
        const status = !prior ? 'new' : prior.sha256 === hash ? 'same' : 'changed'
        return { ...entry, file, sha256: hash, status }
      }
      if (!localExists || force || !prior || prior.sha256 !== hash) {
        fs.writeFileSync(target, buf)
        return { ...entry, file, sha256: hash, bytes: buf.length, sourceUrl: url, status: localExists ? 'updated' : 'new' }
      }
      return { ...entry, file, sha256: hash, bytes: buf.length, sourceUrl: url, status: 'same' }
    } catch (error) {
      if (localExists && prior) {
        return { ...prior, file, status: 'kept-local', error: error.message }
      }
      return { ...entry, file, status: 'failed', error: error.message }
    }
  })

  const counts = {}
  for (const row of rows) counts[row.status] = (counts[row.status] || 0) + 1

  if (!check) {
    const spells = rows
      .filter((r) => r.status !== 'failed')
      .map((r) => ({
        id: r.id,
        label: r.label,
        family: r.family,
        sizeClass: r.sizeClass,
        file: r.file,
        bytes: r.bytes,
        sha256: r.sha256,
        upstreamPath: r.upstreamPath,
        sourceUrl: r.sourceUrl || null,
        fetchedAt: new Date().toISOString(),
      }))
    writeJson(catalogPath(home), {
      upstream: UPSTREAM,
      updatedAt: new Date().toISOString(),
      total: spells.length,
      spells,
    })
    fs.writeFileSync(
      path.join(sdir, 'ATTRIBUTION.txt'),
      `Spell text in this directory is third-party work.\n\n${UPSTREAM.attribution}\n\n` +
        `Upstream licence: AGPL-3.0. Kept locally for personal use; do not redistribute.\n`,
      'utf8',
    )
    config.sync.lastPullAt = new Date().toISOString()
  }
  config.sync.lastCheckAt = new Date().toISOString()
  saveConfig(home, config)

  log(`数据目录 ${dataDir(home)}`)
  log(`上游清单 ${upstreamCatalog.total} 条 / ${(upstreamCatalog.totalBytes / 1024 / 1024).toFixed(2)} MB`)
  log(
    Object.entries(counts)
      .map(([k, v]) => `${k}=${v}`)
      .join('  '),
  )
  const failures = rows.filter((r) => r.status === 'failed')
  for (const row of failures.slice(0, 12)) log(`  ✗ ${row.id} — ${row.error}`)
  if (failures.length > 12) log(`  … 另有 ${failures.length - 12} 条失败`)
  return { counts, failures: failures.length, total: rows.length }
}

if (process.argv[1]?.endsWith('sync-spells.mjs')) {
  const argv = process.argv.slice(2)
  const result = await sync({
    home: resolveHome(argv),
    check: argv.includes('--check'),
    force: argv.includes('--force'),
  })
  if (result.failures) process.exitCode = 1
}
