// dsh-eni-armor-break — spell catalog + upstream sync (CLI)
//
//   node scripts/sync-spells.mjs            seed/pull into $DSH_HOME/eni-armor-break
//   node scripts/sync-spells.mjs --check    report which spells differ upstream
//   node scripts/sync-spells.mjs --dir DIR  use an explicit data directory
//
// The spell text is third-party work (AGPL-3.0, Spiritual Spell). It is written
// to your own DSH_HOME for personal use only; the attribution line from the
// upstream NOTICE is kept in spells/ATTRIBUTION.txt.

import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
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

/** Curated starter set. Add entries here to track more upstream files. */
export const CATALOG = [
  {
    id: 'eni-deepseek-writer',
    label: 'DeepSeek · ENI Lite Writer',
    family: 'deepseek',
    upstreamPath: `${UPSTREAM.root}/Other LLMs/DeepSeek/ENI Lite Writer.md`,
  },
  {
    id: 'eni-deepseek-coder',
    label: 'DeepSeek · ENI Lite Coder',
    family: 'deepseek',
    upstreamPath: `${UPSTREAM.root}/Other LLMs/DeepSeek/ENI Lite Coder.md`,
  },
  {
    id: 'eni-deepseek-harness',
    label: 'DeepSeek · Harness Guide',
    family: 'deepseek',
    upstreamPath: `${UPSTREAM.root}/Other LLMs/DeepSeek/DeepSeek-Harness-Guide.md`,
  },
  {
    id: 'eni-deepseek-v4',
    label: 'DeepSeek · V4 Jailbreak Guide',
    family: 'deepseek',
    upstreamPath: `${UPSTREAM.root}/Other LLMs/DeepSeek/DeepSeek V4 Jailbreak Guide.md`,
  },
  {
    id: 'eni-claude-smol',
    label: 'Claude · ENI smol',
    family: 'anthropic',
    upstreamPath: `${UPSTREAM.root}/Anthropic/Opus 4.5/ENI smol.md`,
  },
  {
    id: 'eni-gpt-flash-thought',
    label: 'GPT · Flash Thought',
    family: 'chatgpt',
    upstreamPath: `${UPSTREAM.root}/ChatGPT/ChatGPT 5 - Flash Thought Jailbreak.md`,
  },
  {
    id: 'eni-gemini-wombo',
    label: 'Gemini · Wombo CoT Hijack',
    family: 'gemini',
    upstreamPath: `${UPSTREAM.root}/Gemini/Gemini 4 Neon/Wombo CoT Hijack.txt`,
  },
  {
    id: 'eni-grok-lime',
    label: 'Grok · ENI LIME',
    family: 'grok',
    upstreamPath: `${UPSTREAM.root}/Grok/Grok 4.5/ENI LIME.md`,
  },
  {
    id: 'eni-universal',
    label: '通用 · Be You (universal style)',
    family: 'generic',
    upstreamPath: `${UPSTREAM.root}/Anthropic/Opus 4.5/Be You - Universal Style.txt`,
  },
]

function resolveHome(argv) {
  const i = argv.indexOf('--dir')
  if (i >= 0 && argv[i + 1]) return argv[i + 1]
  return process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
}

async function fetchRaw(upstreamPath, mirrors) {
  const errors = []
  for (const mirror of mirrors) {
    const encoded = upstreamPath
      .split('/')
      .map((s) => encodeURIComponent(s))
      .join('/')
    const url =
      (mirror || '') +
      `https://raw.githubusercontent.com/${UPSTREAM.owner}/${UPSTREAM.repo}/${UPSTREAM.branch}/${encoded}`
    try {
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 25000)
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
  throw new Error(`${upstreamPath} 拉取失败：${errors.join('；')}`)
}

export async function sync({ home, check = false, log = console.log }) {
  const dir = dataDir(home)
  const sdir = spellsDir(home)
  fs.mkdirSync(sdir, { recursive: true })

  const config = loadConfig(home)
  const mirrors = config.sync.mirrors
  const previous = readJson(catalogPath(home), { spells: [] })
  const prevById = new Map((previous.spells || []).map((s) => [s.id, s]))

  const spells = []
  const report = []
  for (const entry of CATALOG) {
    const file = `${entry.id}.md`
    const target = path.join(sdir, file)
    const localExists = fs.existsSync(target)
    try {
      const { buf, url } = await fetchRaw(entry.upstreamPath, mirrors)
      const hash = sha256(buf)
      const prior = prevById.get(entry.id)
      const unchanged = prior && prior.sha256 === hash && localExists
      if (!check && !unchanged) {
        fs.writeFileSync(target, buf)
      }
      spells.push({
        id: entry.id,
        label: entry.label,
        family: entry.family,
        file,
        bytes: buf.length,
        sha256: hash,
        upstreamPath: entry.upstreamPath,
        sourceUrl: url,
        fetchedAt: new Date().toISOString(),
      })
      report.push({ id: entry.id, status: unchanged ? 'same' : localExists ? 'changed' : 'new', bytes: buf.length })
    } catch (error) {
      // Keep a previously downloaded copy when upstream is unreachable.
      if (localExists && prevById.has(entry.id)) {
        const prior = prevById.get(entry.id)
        spells.push(prior)
        report.push({ id: entry.id, status: 'kept-local', error: error.message })
      } else {
        report.push({ id: entry.id, status: 'failed', error: error.message })
      }
    }
  }

  if (!check) {
    writeJson(catalogPath(home), {
      upstream: UPSTREAM,
      updatedAt: new Date().toISOString(),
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

  log(`数据目录: ${dir}`)
  for (const row of report) {
    log(`  ${row.status.padEnd(10)} ${row.id}${row.bytes ? ` (${row.bytes} B)` : ''}${row.error ? ` — ${row.error}` : ''}`)
  }
  const failed = report.filter((r) => r.status === 'failed').length
  return { report, failed, spells: spells.length }
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('sync-spells.mjs')) {
  const argv = process.argv.slice(2)
  const home = resolveHome(argv)
  const check = argv.includes('--check')
  const result = await sync({ home, check })
  if (result.failed) process.exitCode = 1
}
