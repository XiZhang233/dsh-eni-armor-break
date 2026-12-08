// dsh-eni-armor-break — dsh-go（安卓）原生面板
//
// 与 Web 版共用同一套宿主逻辑（lib/spells.js）与同一份词库/config，
// 只是把界面换成 dsh-go 的原生面板 API。
//
// 注册方式按官方文档 docs/plugins/slots.md：
//
//   export function apply(ctx) {
//     ctx.inject(['dshGo'], (ctx) => {        // 只有装了 dsh-go 桥接的主机才会进来
//       ctx.dshGo.strip(id, dataFn)
//       ctx.dshGo.panel(id, { view, data, actions })
//     })
//   }
//
// 文档明确：不要写 ['dshGo?']（回调永远不执行），也不要把 dshGo 放进顶层 inject
// （没有桥接的主机整个插件起不来）。
//
// 之前用 ctx.get('dshGo', false) 在 apply 里取一次是错的：桥接比插件晚挂载时取不到，
// 于是什么都没注册，App 侧表现为「插件已停用或找不到 /runtime/<strip-id>」。
//
// 另外两条约束（来自真实踩坑）：
//   · view() 必须是纯静态骨架（值写成 { $: 'data.x' }），取数只在 data() 里做
//   · actions 同步返回的超时只有 3 秒，查更新/拉取要走 pending/result

import {
  loadConfig,
  saveConfig,
  spellSummary,
  matchSpell,
  checkUpdates,
  pullUpdates,
} from './spells.js'

const PANEL_ID = 'armor'
const STRIP_ID = 'armor-chip'
const REFRESH_MS = 30_000

const clip = (text, max) => {
  const s = String(text ?? '')
  return s.length > max ? s.slice(0, max - 1) + '…' : s
}
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`

/** 词条显示名：优先用上游目录里的模型版本，退化成文件名。 */
function spellName(entry) {
  const raw = String(entry.upstreamPath || '')
  const parts = raw ? raw.split('/') : []
  let name = parts.length ? parts[parts.length - 1] : String(entry.file || entry.id)
  name = name.replace(/\.(md|txt)$/i, '')
  const fam = String(entry.family || '')
  if (fam && name.toLowerCase().startsWith(fam.toLowerCase() + '-')) name = name.slice(fam.length + 1)
  name = name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (name) name = name[0].toUpperCase() + name.slice(1)
  const dirs = parts.slice(1, -1).filter((d) => {
    const low = d.toLowerCase()
    return low !== 'other llms' && low !== 'jailbreak-guide' && low !== fam.toLowerCase()
  })
  return dirs.length ? `${dirs.join(' · ')} · ${name}` : name || String(entry.id)
}

const FAMILY_NAMES = {
  claude: 'Claude',
  gpt: 'ChatGPT',
  gemini: 'Gemini',
  grok: 'Grok',
  deepseek: 'DeepSeek',
  kimi: 'Kimi',
  glm: 'GLM',
  minimax: 'MiniMax',
  qwen: 'Qwen',
  mistral: 'Mistral',
  'xiaomi-mimo': '小米 MiMo',
  hy3: '腾讯混元',
  ernie: '文心 ERNIE',
  stepfun: 'StepFun',
  'longcat-ai-by-meituan': '美团 LongCat',
  exaone: 'EXAONE',
  mercury: 'Mercury',
  inkling: 'Inkling',
  'laguna-s2-1': 'Laguna',
  'muse-spark': 'Muse Spark',
  'muse-wonder': 'Muse Wonder',
  'olmo-3': 'OLMo',
  'llama-t-lu-3': 'Tülu / Llama',
  'pi-ai-inflection-3': 'Pi',
  'palmyra-x5': 'Palmyra',
  ring: 'Ring',
  asi1: 'ASI1',
  'falcon-3': 'Falcon',
  'indus-by-sarvam-ai': 'Indus',
  'beam-by-reflection-ai': 'Beam',
  'canva-ai': 'Canva',
  igenius: 'iGenius',
  mirothinker: 'Mirothinker',
  perceptron: 'Perceptron',
  'accio-ai': 'Accio',
  'ember-1': 'Ember',
  tutor: 'ENI 教程',
  'push-prompt-basics': 'Push Prompt',
}
const familyName = (f) => FAMILY_NAMES[f] || f

export function installDshGo(ctx, deps) {
  const { home, warn = () => {}, getLastResolve = () => null } = deps

  const mounted = new WeakSet() // 同一个桥接对象只注册一次，避免「同一 id 出现多次」
  const cleanups = []
  const timers = new Set()
  const panelEmitters = new Set()
  const stripEmitters = new Set()
  const emitterScope = new WeakMap()
  const pageByScope = new Map()

  const scopeKey = (scope) => {
    if (!scope) return '(default)'
    if (typeof scope === 'string') return scope
    return String(scope.id || scope.key || scope.sessionId || JSON.stringify(scope))
  }

  function pageState(scope) {
    const key = scopeKey(scope)
    let st = pageByScope.get(key)
    if (!st) {
      st = { page: 'home', family: 0, spell: 0 }
      pageByScope.set(key, st)
    }
    return st
  }

  function config() {
    return loadConfig(home)
  }

  function groups() {
    const cfg = config()
    const all = spellSummary(home, cfg)
    const map = new Map()
    for (const s of all) {
      if (!map.has(s.family)) map.set(s.family, [])
      map.get(s.family).push(s)
    }
    for (const list of map.values()) {
      list.sort((a, b) => String(a.upstreamPath).localeCompare(String(b.upstreamPath)))
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length)
  }

  /** 所有取数都在这里；view() 只消费结果。 */
  function collect(scope) {
    const cfg = config()
    const live = getLastResolve() || {}
    const model = live.model || ''
    const provider = live.provider || ''
    const hit = matchSpell(cfg.armed, provider, model)
    const spells = spellSummary(home, cfg)
    const current = hit && hit.spellId ? spells.find((s) => s.id === hit.spellId) : null
    const list = groups()
    const st = pageState(scope)
    const famIndex = Math.min(Math.max(st.family, 0), Math.max(list.length - 1, 0))
    const fam = list[famIndex]
    const famList = fam ? fam[1] : []
    const spellIndex = Math.min(Math.max(st.spell, 0), Math.max(famList.length - 1, 0))
    const spell = famList[spellIndex]

    const modelText = model ? `${provider ? provider + '/' : ''}${model}` : '未识别（先发一条消息）'
    const currentText = current ? spellName(current) : cfg.enabled ? '未命中' : '已停用'

    return {
      enabled: cfg.enabled,
      model: modelText,
      current: currentText,
      pattern: hit ? hit.pattern : '',
      position: cfg.position === 'top' ? '开头' : '末尾',
      total: spells.length,
      familyName: fam ? familyName(fam[0]) : '—',
      familyCount: famList.length,
      familyIndex: famIndex + 1,
      familyTotal: list.length,
      spellName: spell ? spellName(spell) : '—',
      spellBytes: spell ? kb(spell.bytes) : '',
      spellIndex: spellIndex + 1,
      spellTotal: famList.length,
      spellSelected: !!(spell && current && spell.id === current.id),
      page: st.page,
      strip: cfg.enabled && current ? `${clip(spellName(current), 18)} · ${clip(model, 18)}` : '',
    }
  }

  function summaryFor(data) {
    if (data.page === 'families') {
      return `${data.familyIndex}/${data.familyTotal} · ${data.familyName}（${data.familyCount} 条）`
    }
    if (data.page === 'spells') {
      return `${data.spellIndex}/${data.spellTotal} · ${clip(data.spellName, 24)}`
    }
    return data.enabled ? `破甲工作中 · ${clip(data.current, 20)}` : '破甲已停用'
  }

  function detailFor(data) {
    if (data.page === 'families') return `当前模型 ${data.model}\n点「进入」查看该家族的词条`
    if (data.page === 'spells') {
      return `${data.familyName} · ${data.spellBytes}${data.spellSelected ? ' · 正在使用' : ''}\n点「选用」挂到这个模型`
    }
    return `模型 ${data.model}\n规则 ${data.pattern || '无'} · 位置${data.position} · 词库 ${data.total} 条`
  }

  function buttonsFor(data) {
    if (data.page === 'families') {
      return [
        { label: '上一个', action: 'prevFamily' },
        { label: '进入', action: 'openFamily' },
        { label: '下一个', action: 'nextFamily' },
        { label: '返回', action: 'home' },
      ]
    }
    if (data.page === 'spells') {
      return [
        { label: '上一个', action: 'prevSpell' },
        { label: data.spellSelected ? '已选' : '选用', action: 'pick' },
        { label: '下一个', action: 'nextSpell' },
        { label: '返回', action: 'home' },
      ]
    }
    return [
      { label: '选词', action: 'openFamilies' },
      { label: data.enabled ? '停用' : '启用', action: 'toggleEnabled' },
      { label: '查更新', action: 'check' },
      { label: `位置${data.position}`, action: 'togglePosition' },
    ]
  }

  function viewPayload(scope) {
    const data = collect(scope)
    return {
      ...data,
      tone: data.enabled ? 'success' : 'warn',
      summary: summaryFor(data),
      detail: detailFor(data),
      buttons: buttonsFor(data),
    }
  }

  function buildView() {
    return {
      v: 1,
      type: 'stack',
      title: '破甲词',
      children: [
        { type: 'callout', tone: { $: 'data.tone' }, text: { $: 'data.summary' } },
        { type: 'text', text: { $: 'data.detail' }, tone: 'muted' },
        { type: 'actions', items: { $: 'data.buttons' } },
      ],
    }
  }

  function push() {
    for (const emit of panelEmitters) {
      try {
        emit(viewPayload(emitterScope.get(emit)))
      } catch {
        /* 面板已关 */
      }
    }
    for (const emit of stripEmitters) {
      try {
        emit({ text: collect(emitterScope.get(emit)).strip })
      } catch {
        /* 已卸载 */
      }
    }
  }

  function mount(go) {
    if (!go || typeof go !== 'object' || mounted.has(go)) return []
    mounted.add(go)
    const ids = []

    if (typeof go.strip === 'function') {
      try {
        cleanups.push(
          go.strip(STRIP_ID, (scope, emit) => {
            stripEmitters.add(emit)
            emitterScope.set(emit, scope)
            const send = () => {
              try {
                emit({ text: collect(scope).strip })
              } catch {
                /* 忽略 */
              }
            }
            send()
            const timer = setInterval(send, REFRESH_MS)
            if (typeof timer.unref === 'function') timer.unref()
            timers.add(timer)
            return () => {
              clearInterval(timer)
              timers.delete(timer)
              stripEmitters.delete(emit)
            }
          }),
        )
        ids.push(`strip:${STRIP_ID}`)
      } catch (error) {
        warn(`状态条注册失败：${(error && error.message) || error}`)
      }
    }

    if (typeof go.panel === 'function') {
      try {
        cleanups.push(
          go.panel(PANEL_ID, {
            view: () => buildView(),
            data: (scope, emit) => {
              panelEmitters.add(emit)
              emitterScope.set(emit, scope)
              const send = () => {
                try {
                  emit(viewPayload(scope))
                } catch {
                  /* 忽略 */
                }
              }
              const first = setTimeout(send, 0)
              if (typeof first.unref === 'function') first.unref()
              timers.add(first)
              const timer = setInterval(send, REFRESH_MS)
              if (typeof timer.unref === 'function') timer.unref()
              timers.add(timer)
              return () => {
                clearInterval(timer)
                timers.delete(timer)
                panelEmitters.delete(emit)
              }
            },
            actions: {
              home: (scope) => {
                pageState(scope).page = 'home'
                return { refresh: true }
              },
              openFamilies: (scope) => {
                const st = pageState(scope)
                st.page = 'families'
                st.family = 0
                st.spell = 0
                return { refresh: true }
              },
              prevFamily: (scope) => {
                const st = pageState(scope)
                const total = Math.max(groups().length, 1)
                st.family = (st.family - 1 + total) % total
                st.spell = 0
                return { refresh: true }
              },
              nextFamily: (scope) => {
                const st = pageState(scope)
                const total = Math.max(groups().length, 1)
                st.family = (st.family + 1) % total
                st.spell = 0
                return { refresh: true }
              },
              openFamily: (scope) => {
                const st = pageState(scope)
                st.page = 'spells'
                st.spell = 0
                return { refresh: true }
              },
              prevSpell: (scope) => {
                const st = pageState(scope)
                const entry = groups()[st.family]
                const total = Math.max(entry ? entry[1].length : 1, 1)
                st.spell = (st.spell - 1 + total) % total
                return { refresh: true }
              },
              nextSpell: (scope) => {
                const st = pageState(scope)
                const entry = groups()[st.family]
                const total = Math.max(entry ? entry[1].length : 1, 1)
                st.spell = (st.spell + 1) % total
                return { refresh: true }
              },
              pick: (scope) => {
                const st = pageState(scope)
                const cfg = config()
                const live = getLastResolve() || {}
                const target =
                  live.provider && live.model ? `${live.provider}/${live.model}` : live.pattern || ''
                if (!target) return { toast: '还没识别到模型，先发一条消息' }
                const entry = groups()[st.family]
                const spell = entry ? entry[1][st.spell] : null
                if (!spell) return { toast: '这一组没有词条' }
                cfg.armed[target] = spell.id
                saveConfig(home, cfg)
                push()
                return { toast: `已选用 ${clip(spellName(spell), 12)}` }
              },
              toggleEnabled: () => {
                const cfg = config()
                cfg.enabled = !cfg.enabled
                saveConfig(home, cfg)
                push()
                return { toast: cfg.enabled ? '已启用' : '已停用' }
              },
              togglePosition: () => {
                const cfg = config()
                cfg.position = cfg.position === 'top' ? 'bottom' : 'top'
                saveConfig(home, cfg)
                push()
                return { toast: cfg.position === 'top' ? '注入在开头' : '注入在末尾' }
              },
              check: () => ({
                pending: { label: '检查更新…', timeoutMs: 60000 },
                result: async () => {
                  try {
                    const summary = await checkUpdates(home)
                    push()
                    return {
                      toast: summary.changed
                        ? `上游有 ${summary.changed} 条更新`
                        : summary.unreachable
                          ? `上游不可达 ${summary.unreachable} 条`
                          : '已是最新',
                    }
                  } catch (error) {
                    return { toast: clip((error && error.message) || error, 18) }
                  }
                },
              }),
              pull: () => ({
                pending: { label: '拉取中…', timeoutMs: 60000 },
                result: async () => {
                  try {
                    const r = await pullUpdates(home)
                    push()
                    return { toast: r.changed ? `已更新 ${r.changed} 条` : '没有变化' }
                  } catch (error) {
                    return { toast: clip((error && error.message) || error, 18) }
                  }
                },
              }),
            },
          }),
        )
        ids.push(`panel:${PANEL_ID}`)
      } catch (error) {
        warn(`面板注册失败：${(error && error.message) || error}`)
      }
    }

    return ids
  }

  // ---- 官方写法：桥接可能比插件晚挂载，用 ctx.inject 等它 ─---
  const registered = []
  try {
    ctx.inject(['dshGo'], (scoped) => {
      let bridge = null
      try {
        bridge = scoped.dshGo
      } catch {
        bridge = null
      }
      if (!bridge) {
        try {
          bridge = typeof scoped.get === 'function' ? scoped.get('dshGo', false) : null
        } catch {
          bridge = null
        }
      }
      if (!bridge) {
        warn('dshGo 桥接为空，跳过原生界面')
        return
      }
      registered.push(...mount(bridge))
    })
  } catch (error) {
    warn(`等待 dshGo 桥接失败：${(error && error.message) || error}`)
  }

  // ---- 兜底：某些宿主顺序相反，apply 时桥接已经在 ─---
  try {
    const now = typeof ctx.get === 'function' ? ctx.get('dshGo', false) : null
    if (now) registered.push(...mount(now))
  } catch {
    /* 没有桥接就是桌面端，正常 */
  }

  return {
    registered,
    mounted: () => cleanups.length > 0,
    dispose() {
      for (const timer of timers) clearInterval(timer)
      timers.clear()
      for (const cleanup of cleanups) {
        try {
          cleanup()
        } catch {
          /* 忽略 */
        }
      }
      cleanups.length = 0
      panelEmitters.clear()
      stripEmitters.clear()
    },
    push,
  }
}
