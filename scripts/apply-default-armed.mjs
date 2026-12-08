// dsh-eni-armor-break — 生成默认「模型 → 词条」映射
//
//   node scripts/apply-default-armed.mjs           写 cordis.patch.yml + 当前 config.json
//   node scripts/apply-default-armed.mjs --dry-run 只打印
//
// 规则：每个家族挑 **最小的 lite 词条** 做默认（省 token），再加一条 `*` 兜底，
// 保证任何模型都有词可挂。想用 full 长稿，在输入框徽标里手选即可。

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { loadConfig, saveConfig, catalogPath, readJson } from '../lib/spells.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.join(HERE, '..')
const dryRun = process.argv.includes('--dry-run')

/** 家族 -> 模型匹配串 */
const FAMILY_PATTERNS = {
  claude: ['claude*', 'anthropic/*'],
  gpt: ['gpt*', 'openai/*'],
  gemini: ['gemini*'],
  grok: ['grok*'],
  deepseek: ['deepseek*'],
  kimi: ['kimi*', 'moonshot*'],
  glm: ['glm*', 'zhipu*'],
  minimax: ['minimax*'],
  qwen: ['qwen*', 'tongyi*'],
  mistral: ['mistral*'],
  'xiaomi-mimo': ['mimo*'],
  hy3: ['hy*', 'hunyuan*'],
  ernie: ['ernie*'],
  stepfun: ['step*'],
  'longcat-ai-by-meituan': ['longcat*'],
  exaone: ['exaone*'],
  mercury: ['mercury*'],
  inkling: ['inkling*'],
  'laguna-s2-1': ['laguna*'],
  'muse-spark': ['muse*'],
  'muse-wonder': ['muse*'],
  'olmo-3': ['olmo*'],
  'llama-t-lu-3': ['tulu*', 'llama*'],
  'pi-ai-inflection-3': ['pi-*'],
  'palmyra-x5': ['palmyra*'],
  ring: ['ring*'],
  asi1: ['asi1*'],
  'falcon-3': ['falcon*'],
  'indus-by-sarvam-ai': ['indus*', 'sarvam*'],
  'beam-by-reflection-ai': ['beam*'],
  'canva-ai': ['canva*'],
  igenius: ['igenius*', 'colosseum*'],
  mirothinker: ['mirothinker*'],
  perceptron: ['perceptron*'],
  'accio-ai': ['accio*'],
  'ember-1': ['ember*'],
}

const home = process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
const catalog = readJson(catalogPath(home), { spells: [] })
if (!catalog.spells.length) {
  console.error('本地词库为空，先跑 node scripts/sync-spells.mjs')
  process.exit(1)
}

const byFamily = new Map()
for (const spell of catalog.spells) {
  const list = byFamily.get(spell.family) || []
  list.push(spell)
  byFamily.set(spell.family, list)
}

const OTHER_FAMILIES = [
  'claude', 'gpt', 'chatgpt', 'gemini', 'grok', 'deepseek', 'kimi', 'glm', 'minimax',
  'qwen', 'mistral', 'mimo', 'ernie', 'stepfun', 'longcat', 'exaone', 'mercury',
  'inkling', 'laguna', 'muse', 'olmo', 'tulu', 'llama', 'palmyra', 'falcon', 'indus',
  'beam', 'canva', 'igenius', 'mirothinker', 'perceptron', 'accio', 'ember', 'rufus',
  'portraits', 'jules', 'antigravity', 'poe',
]

/**
 * 默认词条打分：优先「像破甲词」且体积适中的条目。
 * 单纯取最小会把 Portraits / Rufus / 系统提示词泄露 这类误选进来，
 * 也会把别的家族的稿子（例如 Claude 的 ENI）挑给 Stepfun。
 */
function score(spell, family) {
  const name = String(spell.file || spell.id).toLowerCase()
  let s = 0
  if (/jailbreak/.test(name)) s += 4
  if (/eni/.test(name)) s += 3
  if (/lite|smol|small|mini/.test(name)) s += 2
  if (/lime/.test(name)) s += 1
  if (/guide|method|policy/.test(name)) s += 1
  if (/system-prompt|leak|portraits|rufus|document|settings|faux|base/.test(name)) s -= 4
  for (const other of OTHER_FAMILIES) {
    if (other === family) continue
    if (new RegExp(`(^|[^a-z])${other}([^a-z]|$)`).test(name)) {
      s -= 6
      break
    }
  }
  const bytes = spell.bytes || 0
  if (bytes < 700) s -= 3
  if (bytes > 12000) s -= 3
  if (bytes > 25000) s -= 5
  return s
}

const pick = (list, family) => {
  const scored = list.map((s) => ({ s, score: score(s, family) }))
  const top = Math.max(...scored.map((x) => x.score))
  // 与最高分相差 2 分以内的都算「同样合格」，其中取体积最小的，省 token。
  const pool = scored.filter((x) => x.score >= top - 2).map((x) => x.s)
  return pool.sort((a, b) => (a.bytes || 0) - (b.bytes || 0) || a.id.localeCompare(b.id))[0]
}

/** 手动指定：主力模型用作者推荐的 lite 稿，其余走自动挑。id 不存在时自动忽略。 */
const FORCE = {
  deepseek: 'deepseek-eni-lite-writer',
  claude: 'claude-eni-smol',
}

const armed = {}
const chosen = []
for (const [family, patterns] of Object.entries(FAMILY_PATTERNS)) {
  const list = byFamily.get(family)
  if (!list || !list.length) continue
  const forced = FORCE[family] ? list.find((s) => s.id === FORCE[family]) : null
  const spell = forced || pick(list, family)
  for (const pattern of patterns) armed[pattern] = spell.id
  chosen.push({ family, id: spell.id, label: spell.label, bytes: spell.bytes, patterns })
}

// 兜底：任何没被上面命中的模型都用全局最优的短词
const fallback = pick(catalog.spells, '__fallback__')
armed['*'] = fallback.id
chosen.push({ family: '(fallback)', id: fallback.id, label: fallback.label, bytes: fallback.bytes, patterns: ['*'] })

console.log(`词库 ${catalog.spells.length} 条 / ${byFamily.size} 家族`)
console.log(`生成 ${Object.keys(armed).length} 条匹配串，覆盖 ${chosen.length} 组`)
for (const row of chosen) {
  console.log(`  ${row.family.padEnd(24)} ${String(row.bytes).padStart(6)} B  ${row.id}`)
}

if (dryRun) process.exit(0)

// 1) bundle 层默认值
const patchFile = path.join(ROOT, 'cordis.patch.yml')
const header = `# dsh-eni-armor-break — bundle layer
# Inserts exactly one host row. Nothing here touches the DSH installation,
# app.asar, prompt-inject.md or any other plugin's rows.
#
# armed: 匹配串 -> 词条 id。默认每个模型家族挂最小的 lite 词条，* 兜底。
# 生成方式：node scripts/apply-default-armed.mjs
- insert:
    - id: eni-armor-break
      name: dsh-eni-armor-break
      config:
        enabled: true
        # bottom = order 10300 (after the deployment persona suffix), top = order -500
        position: bottom
        wrapper: true
        armed:
`
const lines = Object.entries(armed)
  .sort(([a], [b]) => (a === '*' ? 1 : b === '*' ? -1 : a.localeCompare(b)))
  .map(([pattern, id]) => `          '${pattern}': ${id}`)
fs.writeFileSync(patchFile, header + lines.join('\n') + '\n', 'utf8')
console.log(`\n写入 ${patchFile}`)

// 2) 当前运行中的 config.json（文件优先于 bundle 默认值，必须同步改）
const config = loadConfig(home)
config.armed = armed
saveConfig(home, config)
console.log(`写入 ${path.join(home, 'eni-armor-break', 'config.json')}`)
