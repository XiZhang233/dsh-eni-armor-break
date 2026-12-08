// dsh-eni-armor-break — browser half
//
// 输入框左下角（审批策略按钮旁）一个紧凑徽标：显示「当前破甲词 + 识别到的模型」。
// 点开是按模型家族分组的选择面板，点两下就能换词；设置页复用同一个面板。

window.__ModuleLoader__.load({
  id: 'dsh-eni-armor-break',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef, useMemo } = React

    const DOCK_ORDER = 20 // 越大越靠右

    // ------------------------------------------------------------ transport
    const SCRIPT_SRC =
      (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) || ''

    function bases() {
      const list = []
      try {
        const m = SCRIPT_SRC.match(/^(.*?)\/plugins\/[^/]+\/client\.js/)
        if (m && m[1]) list.push(m[1])
      } catch {}
      try {
        list.push(new URL('.', location.href).pathname.replace(/\/$/, ''))
      } catch {}
      list.push('')
      return [...new Set(list)]
    }

    let resolvedBase = null

    async function api(pathname, options) {
      const targets = resolvedBase === null ? bases() : [resolvedBase]
      let lastError = null
      for (const base of targets) {
        const url = `${base}/eni-armor-break${pathname}`
        try {
          const res = await fetch(url, {
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            ...options,
          })
          if (res.status === 404) {
            lastError = new Error('404 ' + url)
            continue
          }
          const json = await res.json()
          resolvedBase = base
          if (!json || json.ok === false) throw new Error((json && json.error) || 'request failed')
          return json
        } catch (error) {
          lastError = error
        }
      }
      throw lastError || new Error('宿主未响应')
    }

    const post = (pathname, body) =>
      api(pathname, { method: 'POST', body: JSON.stringify(body || {}) })

    // ------------------------------------------------------------ naming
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

    const familyName = (family) => FAMILY_NAMES[family] || family

    function shortName(spell) {
      let name = String(spell.file || spell.id).replace(/\.(md|txt)$/i, '')
      if (name.startsWith(`${spell.family}-`)) name = name.slice(spell.family.length + 1)
      return name
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    }

    const kb = (bytes) => `${(bytes / 1024).toFixed(1)}K`

    function truncate(text, max) {
      const s = String(text || '')
      return s.length > max ? s.slice(0, max - 1) + '…' : s
    }

    // ------------------------------------------------------------ styles
    const S = {
      chip: (on) => ({
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        maxWidth: 300,
        padding: '2px 9px',
        borderRadius: 999,
        border: `1px solid ${on ? 'rgba(64,160,120,.7)' : 'rgba(127,127,127,.35)'}`,
        background: on ? 'rgba(64,160,120,.12)' : 'transparent',
        color: 'inherit',
        font: 'inherit',
        fontSize: 12,
        lineHeight: '18px',
        cursor: 'pointer',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
      }),
      popover: {
        position: 'absolute',
        bottom: '100%',
        left: 0,
        marginBottom: 8,
        zIndex: 60,
        width: 380,
        maxHeight: '58vh',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 12,
        border: '1px solid rgba(127,127,127,.35)',
        background: 'var(--dsh-surface, #1b1b1f)',
        boxShadow: '0 12px 34px rgba(0,0,0,.42)',
        overflow: 'hidden',
        color: 'inherit',
        fontSize: 12.5,
      },
      head: { padding: '10px 12px 8px', borderBottom: '1px solid rgba(127,127,127,.22)' },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11.5 },
      dim: { opacity: 0.62 },
      list: { overflowY: 'auto', flex: '1 1 auto', padding: '4px 0' },
      famRow: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        width: '100%',
        padding: '5px 12px',
        background: 'transparent',
        border: 0,
        color: 'inherit',
        font: 'inherit',
        cursor: 'pointer',
        textAlign: 'left',
      },
      item: (selected) => ({
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        padding: '3px 12px 3px 26px',
        background: selected ? 'rgba(64,160,120,.16)' : 'transparent',
        border: 0,
        color: 'inherit',
        font: 'inherit',
        cursor: 'pointer',
        textAlign: 'left',
      }),
      foot: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '8px 12px',
        borderTop: '1px solid rgba(127,127,127,.22)',
        flexWrap: 'wrap',
      },
      btn: {
        padding: '3px 9px',
        borderRadius: 6,
        border: '1px solid rgba(127,127,127,.4)',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        fontSize: 11.5,
        cursor: 'pointer',
      },
    }

    // ------------------------------------------------------------ data
    function useArmor() {
      const [state, setState] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')

      const refresh = useCallback(async () => {
        try {
          setState(await api('/status'))
          setError(null)
        } catch (e) {
          setError(String((e && e.message) || e))
        }
      }, [])

      useEffect(() => {
        refresh()
        const timer = setInterval(refresh, 20000)
        return () => clearInterval(timer)
      }, [refresh])

      const run = useCallback(
        async (label, fn) => {
          setBusy(label)
          setNotice('')
          try {
            const result = await fn()
            if (result && result.status) setState(result.status)
            else await refresh()
            return result
          } catch (e) {
            setNotice(String((e && e.message) || e))
            return null
          } finally {
            setBusy('')
          }
        },
        [refresh],
      )

      return { state, error, busy, notice, setNotice, refresh, run }
    }

    // ------------------------------------------------------------ panel
    function Panel({ armor, variant }) {
      const { state, error, busy, notice, run } = armor
      const [openFamilies, setOpenFamilies] = useState(() => new Set())
      const [scope, setScope] = useState('model') // model | pattern
      const [update, setUpdate] = useState(null)

      const spells = (state && state.spells) || []
      const armed = (state && state.armed) || {}
      const live = state && state.debug && state.debug.lastResolve
      const model = (live && live.model) || (state && state.defaultModel && state.defaultModel.model) || ''
      const provider = (live && live.provider) || (state && state.defaultModel && state.defaultModel.provider) || ''
      const pattern = (live && live.pattern) || (state && state.active && state.active.pattern) || ''
      const currentId = (live && live.spellId) || (state && state.active && state.active.spellId) || ''

      const grouped = useMemo(() => {
        const map = new Map()
        for (const s of spells) {
          if (!map.has(s.family)) map.set(s.family, [])
          map.get(s.family).push(s)
        }
        for (const list of map.values()) list.sort((a, b) => a.bytes - b.bytes)
        return [...map.entries()].sort((a, b) => b[1].length - a[1].length)
      }, [spells])

      const currentSpell = spells.find((s) => s.id === currentId)
      const currentFamily = currentSpell ? currentSpell.family : null

      if (error) {
        return h('div', { style: { ...S.head, color: '#c0392b' } }, `宿主未响应：${error}`)
      }
      if (!state) return h('div', { style: S.head }, '读取中…')

      const targetPattern = scope === 'model' && provider && model ? `${provider}/${model}` : pattern || model

      const choose = async (spell) => {
        const p = targetPattern
        if (!p) {
          armor.setNotice('还没识别到模型，先发一条消息再换')
          return
        }
        await run('set', () => post('/set', { pattern: p, spellId: spell.id }))
        if (scope === 'model') setOpenFamilies((prev) => new Set(prev).add(spell.family))
      }

      const disable = async () => {
        if (!targetPattern) return
        await run('set', () => post('/set', { pattern: targetPattern, spellId: 'none' }))
      }

      const toggleFamily = (family) => {
        setOpenFamilies((prev) => {
          const next = new Set(prev)
          next.has(family) ? next.delete(family) : next.add(family)
          return next
        })
      }

      return h(
        'div',
        { style: variant === 'page' ? { ...S.popover, position: 'static', width: '100%', maxWidth: 560, maxHeight: '70vh', marginBottom: 0 } : S.popover },
        // 头部：识别到的模型 + 当前命中
        h(
          'div',
          { style: S.head },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 } },
            h('span', { style: { opacity: 0.8 } }, '识别模型'),
            h('span', { style: { ...S.mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
              model ? `${provider}/${model}` : '未识别（先发一条消息）'),
          ),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', gap: 6 } },
            h('span', { style: { opacity: 0.8 } }, '当前破甲'),
            h('span', { style: { color: currentSpell ? '#3fa47a' : 'inherit', fontWeight: 600 } },
              currentSpell ? shortName(currentSpell) : '未启用'),
            currentSpell
              ? h('span', { style: S.dim }, `${kb(currentSpell.bytes)} · 规则 ${pattern || '—'}`)
              : pattern
                ? h('span', { style: S.dim }, `规则 ${pattern}`)
                : null,
          ),
        ),

        // 家族列表
        h(
          'div',
          { style: S.list },
          grouped.map(([family, list]) => {
            const expanded = openFamilies.has(family)
            const isCurrent = family === currentFamily
            const picked = list.find((s) => s.id === armed[pattern] || s.id === currentId)
            return h(
              'div',
              { key: family },
              h(
                'button',
                { type: 'button', style: S.famRow, onClick: () => toggleFamily(family) },
                h('span', { style: { width: 12, ...S.dim } }, expanded ? '▾' : '▸'),
                h('span', { style: { fontWeight: isCurrent ? 700 : 500 } }, familyName(family)),
                h('span', { style: S.dim }, `${list.length}`),
                picked ? h('span', { style: { ...S.dim, marginLeft: 'auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, truncate(shortName(picked), 22)) : null,
              ),
              expanded
                ? list.map((spell) =>
                    h(
                      'button',
                      {
                        type: 'button',
                        key: spell.id,
                        style: S.item(spell.id === currentId),
                        title: spell.label,
                        onClick: () => choose(spell),
                      },
                      h('span', { style: { width: 10, color: '#3fa47a' } }, spell.id === currentId ? '●' : ''),
                      h('span', { style: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, shortName(spell)),
                      h('span', { style: S.dim }, kb(spell.bytes)),
                    ),
                  )
                : null,
            )
          }),
        ),

        // 底部
        h(
          'div',
          { style: S.foot },
          h(
            'button',
            {
              type: 'button',
              style: S.btn,
              title: '切换作用范围：只改当前这个模型，还是改整条规则（同系列模型一起）',
              onClick: () => setScope(scope === 'model' ? 'pattern' : 'model'),
            },
            scope === 'model' ? `只改 ${truncate(model || '当前模型', 16)}` : `改整组 ${pattern || '—'}`,
          ),
          h(
            'button',
            { type: 'button', style: S.btn, disabled: !!busy, onClick: disable },
            '停用',
          ),
          h(
            'button',
            {
              type: 'button',
              style: S.btn,
              disabled: !!busy,
              onClick: () => run('position', () => post('/position', { position: state.position === 'top' ? 'bottom' : 'top' })),
            },
            state.position === 'top' ? '位置 开头' : '位置 末尾',
          ),
          h(
            'button',
            {
              type: 'button',
              style: S.btn,
              disabled: !!busy,
              onClick: async () => {
                const r = await run('check', () => post('/check', {}))
                if (r) setUpdate(r)
              },
            },
            busy === 'check' ? '检查中…' : '查更新',
          ),
          update
            ? h(
                'button',
                {
                  type: 'button',
                  style: { ...S.btn, borderColor: update.changed ? '#3fa47a' : 'rgba(127,127,127,.4)' },
                  disabled: !!busy || !update.changed,
                  onClick: () => run('pull', () => post('/pull', {})),
                },
                busy === 'pull' ? '拉取中…' : `拉取 ${update.changed} 条`,
              )
            : null,
          notice ? h('span', { style: { color: '#c0392b' } }, notice) : null,
        ),
      )
    }

    // ------------------------------------------------------------ chip
    function Chip() {
      const armor = useArmor()
      const [open, setOpen] = useState(false)
      const boxRef = useRef(null)
      const { state } = armor

      useEffect(() => {
        if (!open) return
        const onDown = (e) => {
          if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
      }, [open])

      const live = state && state.debug && state.debug.lastResolve
      const currentId = (live && live.spellId) || (state && state.active && state.active.spellId) || ''
      const spell = state && state.spells ? state.spells.find((s) => s.id === currentId) : null
      const model = (live && live.model) || (state && state.defaultModel && state.defaultModel.model) || ''
      const on = !!(state && state.enabled && spell)

      return h(
        'div',
        { ref: boxRef, style: { position: 'relative', display: 'inline-block' } },
        h(
          'button',
          {
            type: 'button',
            style: S.chip(on),
            title: spell
              ? `破甲词 ${spell.label}\n模型 ${model || '未识别'}\n点击更换`
              : '未命中破甲词，点击配置',
            onClick: () => setOpen((v) => !v),
          },
          h('span', null, '🛡'),
          h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis' } }, spell ? shortName(spell) : '破甲关'),
          model ? h('span', { style: { ...S.dim, ...S.mono } }, '· ' + truncate(model, 20)) : null,
        ),
        open ? h(Panel, { armor }) : null,
      )
    }

    // ------------------------------------------------------------ settings
    function SettingsPanel() {
      const armor = useArmor()
      return h(Panel, { armor, variant: 'page' })
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        try {
          ctx.slots.inject('conversation.composer.dock', () =>
            ctx.slots.register(
              { name: 'conversation.composer.dock', id: 'eni-armor-break', order: DOCK_ORDER },
              Chip,
            ),
          )
        } catch (error) {
          console.warn('[eni-armor-break] composer dock 注册失败', error)
        }
        try {
          ctx.slots.inject('settings.section', () =>
            ctx.slots.register(
              {
                name: 'settings.section',
                id: 'eni-armor-break',
                order: 62,
                title: '破甲词（ENI Armor Break）',
              },
              SettingsPanel,
            ),
          )
        } catch (error) {
          console.warn('[eni-armor-break] settings.section 注册失败', error)
        }
      },
    }
  },
})
