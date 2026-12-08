// dsh-eni-armor-break — regenerate the upstream catalog from the repository tree
//
//   node scripts/build-catalog.mjs [--proxy http://127.0.0.1:7897]
//
// Writes catalog.upstream.json (the full spell list: id / label / family /
// sizeClass / upstreamPath / upstreamBytes). `sync-spells.mjs` downloads from
// this file, so the runtime plugin never needs the GitHub API.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { UPSTREAM } from '../lib/spells.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT = path.join(HERE, '..', 'catalog.upstream.json')

const argv = process.argv.slice(2)
const proxyFlag = argv.indexOf('--proxy')
const PROXY = proxyFlag >= 0 ? argv[proxyFlag + 1] : process.env.HTTPS_PROXY || ''

const SKIP_TOP = new Set(['System Prompts'])
const LITE_MAX_BYTES = 8192

function slug(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

function familyOf(relPath) {
  const parts = relPath.split('/') // Jailbreak-Guide/<...>
  const top = parts[1] || 'guide'
  if (top === 'Anthropic') return 'claude'
  if (top === 'ChatGPT') return 'gpt'
  if (top === 'Gemini') return 'gemini'
  if (top === 'Grok') return 'grok'
  if (top === 'ENI-Tutor') return 'tutor'
  if (top === 'Other LLMs') return slug(parts[2] || 'other')
  return slug(top.replace(/\.md$|\.txt$/i, ''))
}

function labelOf(relPath) {
  const parts = relPath.split('/').slice(1)
  const file = parts[parts.length - 1].replace(/\.(md|txt)$/i, '')
  const dirs = parts.slice(0, -1)
  return [...dirs, file].join(' · ')
}

const { execFile } = await import('node:child_process')
async function curl(url) {
  const args = ['-sS', '--max-time', '90']
  if (PROXY) args.push('--proxy', PROXY)
  args.push(url)
  return await new Promise((resolve, reject) => {
    execFile('curl.exe', args, { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    )
  })
}

const tree = JSON.parse(await curl(
  `https://api.github.com/repos/${UPSTREAM.owner}/${UPSTREAM.repo}/git/trees/${UPSTREAM.branch}?recursive=1`,
))

if (tree.truncated) {
  console.error('上游 tree 被截断，结果不完整，已中止')
  process.exit(1)
}

const seen = new Set()
const spells = []
for (const node of tree.tree) {
  if (node.type !== 'blob') continue
  const rel = node.path
  if (!rel.startsWith(`${UPSTREAM.root}/`)) continue
  if (!/\.(md|txt)$/i.test(rel)) continue
  const parts = rel.split('/')
  if (SKIP_TOP.has(parts[1])) continue
  const leaf = parts[parts.length - 1]
  if (/^README\.md$/i.test(leaf)) continue // model spec notes, not spells
  if (/^(LICENSE|NOTICE)/i.test(leaf)) continue

  const family = familyOf(rel)
  const id = `${family}-${slug(leaf.replace(/\.(md|txt)$/i, ''))}`
  let unique = id
  let n = 2
  while (seen.has(unique)) unique = `${id}-${n++}`
  seen.add(unique)

  spells.push({
    id: unique,
    label: labelOf(rel),
    family,
    sizeClass: node.size <= LITE_MAX_BYTES ? 'lite' : 'full',
    upstreamPath: rel,
    upstreamBytes: node.size,
  })
}

spells.sort((a, b) => a.family.localeCompare(b.family) || a.upstreamBytes - b.upstreamBytes || a.id.localeCompare(b.id))

const byFamily = {}
for (const s of spells) {
  byFamily[s.family] = byFamily[s.family] || { count: 0, lite: 0, full: 0, bytes: 0 }
  byFamily[s.family].count += 1
  byFamily[s.family][s.sizeClass] += 1
  byFamily[s.family].bytes += s.upstreamBytes
}

const payload = {
  upstream: UPSTREAM,
  generatedAt: new Date().toISOString(),
  total: spells.length,
  totalBytes: spells.reduce((sum, s) => sum + s.upstreamBytes, 0),
  families: byFamily,
  spells,
}

fs.writeFileSync(OUT, JSON.stringify(payload, null, 2), 'utf8')
console.log(`写入 ${OUT}`)
console.log(`共 ${payload.total} 条 / ${(payload.totalBytes / 1024 / 1024).toFixed(2)} MB / ${Object.keys(byFamily).length} 个家族`)
for (const [family, stat] of Object.entries(byFamily).sort((a, b) => b[1].count - a[1].count)) {
  console.log(`  ${family.padEnd(18)} ${String(stat.count).padStart(4)} 条  lite ${stat.lite} / full ${stat.full}`)
}
