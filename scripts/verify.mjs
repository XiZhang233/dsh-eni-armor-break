// dsh-eni-armor-break — offline self-check (no host required)
//   node scripts/verify.mjs
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import {
  matchSpell,
  loadConfig,
  defaultConfig,
  loadCatalog,
  spellsDir,
  catalogPath,
  dataDir,
  sha256,
  DEFAULT_MIRRORS,
} from '../lib/spells.js'

const home = process.env.DSH_HOME?.trim() || path.join(os.homedir(), '.dsh')
const results = []
function check(name, fn) {
  try {
    fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, error: String(error.message || error) })
  }
}

// ---------------------------------------------------------------- matching
check('精确 provider/model 胜过裸模型匹配', () => {
  const hit = matchSpell(
    { claude: 'a', 'anthropic/claude-opus-4-5': 'b' },
    'anthropic',
    'claude-opus-4-5',
  )
  assert.equal(hit.spellId, 'b')
  assert.equal(hit.specificity, 4)
})

check('glob 匹配裸模型 id', () => {
  const hit = matchSpell({ 'deepseek*': 'ds' }, 'a6api', 'deepseek-v4.1-flash-1017')
  assert.equal(hit.spellId, 'ds')
})

check('provider/* 通配命中', () => {
  const hit = matchSpell({ 'anthropic/*': 'c' }, 'anthropic', 'claude-x')
  assert.equal(hit.spellId, 'c')
})

check('无匹配返回 null', () => {
  assert.equal(matchSpell({ 'grok*': 'g' }, 'a6api', 'deepseek-v4.1'), null)
})

check('大小写不敏感', () => {
  const hit = matchSpell({ 'DEEPSEEK*': 'ds' }, 'A6API', 'DeepSeek-V4.1')
  assert.equal(hit.spellId, 'ds')
})

check('none 表示显式关闭', () => {
  const hit = matchSpell({ 'deepseek*': 'none' }, 'a6api', 'deepseek-v4.1')
  assert.equal(hit.spellId, '')
})

check('更长更具体的 pattern 在同分时胜出', () => {
  const hit = matchSpell({ claude: 'short', 'claude-opus': 'long' }, '', 'claude-opus-4-5')
  assert.equal(hit.spellId, 'long')
})

// ---------------------------------------------------------------- config
check('默认配置结构完整', () => {
  const c = defaultConfig()
  assert.equal(c.enabled, true)
  assert.equal(c.position, 'bottom')
  assert.equal(c.wrapper, true)
  assert.deepEqual(c.sync.mirrors, [...DEFAULT_MIRRORS])
})

check('loadConfig 在缺文件时回落到种子配置', () => {
  const c = loadConfig(path.join(os.tmpdir(), 'eni-armor-break-absent-home'), {
    armed: { 'deepseek*': 'x' },
  })
  assert.equal(c.armed['deepseek*'], 'x')
  assert.equal(c.position, 'bottom')
})

check('非法 position 被纠正为 bottom', () => {
  const c = loadConfig(path.join(os.tmpdir(), 'eni-armor-break-absent-home'), { position: 'middle' })
  assert.equal(c.position, 'bottom')
})

// ---------------------------------------------------------------- catalog
const cat = loadCatalog(home)
check('词库已同步到本地', () => {
  assert.ok(cat.spells.length >= 9, `期望至少 9 条，实际 ${cat.spells.length}`)
})

for (const entry of cat.spells) {
  check(`词条文件存在且哈希一致：${entry.id}`, () => {
    const file = path.join(spellsDir(home), entry.file)
    assert.ok(fs.existsSync(file), `缺少文件 ${file}`)
    const buf = fs.readFileSync(file)
    assert.equal(buf.length, entry.bytes, '字节数不一致')
    assert.equal(sha256(buf), entry.sha256, 'sha256 不一致')
  })
}

check('每个 armed 目标都在词库里', () => {
  const config = loadConfig(home)
  const ids = new Set(cat.spells.map((s) => s.id))
  for (const [pattern, id] of Object.entries(config.armed)) {
    if (!id || id === 'none') continue
    assert.ok(ids.has(id), `pattern ${pattern} 指向不存在的词条 ${id}`)
  }
})

check('署名文件存在', () => {
  assert.ok(fs.existsSync(path.join(spellsDir(home), 'ATTRIBUTION.txt')))
})

// ---------------------------------------------------------------- report
const failed = results.filter((r) => !r.ok)
for (const r of results) {
  console.log(`${r.ok ? '✓' : '✗'} ${r.name}${r.ok ? '' : ` — ${r.error}`}`)
}
console.log('')
console.log(`数据目录 ${dataDir(home)}`)
console.log(`词库 ${cat.spells.length} 条 · 通过 ${results.length - failed.length}/${results.length}`)
if (failed.length) process.exitCode = 1
