// dsh-eni-armor-break — browser half
//
// Registers a composer-dock chip (always-visible active-spell badge with a
// switcher) and a Settings section (spell library + upstream update check).

window.__ModuleLoader__.load({
  id: 'dsh-eni-armor-break',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    // ------------------------------------------------------------ transport
    const SCRIPT_SRC =
      (typeof document !== 'undefined' && document.currentScript && document.currentScript.src) || ''

    function candidates() {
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
      const bases = resolvedBase === null ? candidates() : [resolvedBase]
      let lastError = null
      for (const base of bases) {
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
      throw lastError || new Error('armor-break host unreachable')
    }

    const post = (pathname, body) =>
      api(pathname, { method: 'POST', body: JSON.stringify(body || {}) })

    // ------------------------------------------------------------ styles
    const chipStyle = (active) => ({
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      padding: '2px 9px',
      borderRadius: 999,
      border: `1px solid ${active ? 'rgba(64,160,120,.75)' : 'rgba(127,127,127,.4)'}`,
      background: active ? 'rgba(64,160,120,.12)' : 'transparent',
      color: 'inherit',
      font: 'inherit',
      fontSize: 12,
      lineHeight: '18px',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    })

    const panelStyle = {
      border: '1px solid rgba(127,127,127,.35)',
      borderRadius: 10,
      padding: 12,
      color: 'inherit',
      fontSize: 13,
      lineHeight: 1.55,
      minWidth: 320,
      maxWidth: 560,
    }

    const rowStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      margin: '6px 0',
      flexWrap: 'wrap',
    }

    const btnStyle = {
      padding: '3px 10px',
      borderRadius: 6,
      border: '1px solid rgba(127,127,127,.45)',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      fontSize: 12,
      cursor: 'pointer',
    }

    const selectStyle = {
      padding: '2px 6px',
      borderRadius: 6,
      border: '1px solid rgba(127,127,127,.45)',
      background: 'transparent',
      color: 'inherit',
      font: 'inherit',
      fontSize: 12,
      maxWidth: 220,
    }

    const monoStyle = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }
    const dimStyle = { opacity: 0.7 }

    // ------------------------------------------------------------ data hook
    function useArmor() {
      const [state, setState] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState('')

      const refresh = useCallback(async () => {
        try {
          const next = await api('/status')
          setState(next)
          setError(null)
        } catch (e) {
          setError(String((e && e.message) || e))
        }
      }, [])

      useEffect(() => {
        refresh()
        const timer = setInterval(refresh, 15000)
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

    function spellLabel(state, id) {
      if (!id) return '关闭'
      const hit = (state.spells || []).find((s) => s.id === id)
      return hit ? hit.label : id
    }

    // ------------------------------------------------------------ panel body
    function Body({ armor, compact }) {
      const { state, error, busy, notice, run } = armor
      const [newPattern, setNewPattern] = useState('')
      const [newSpell, setNewSpell] = useState('')
      const [check, setCheck] = useState(null)

      if (error) {
        return h('div', { style: panelStyle }, `宿主未响应：${error}`)
      }
      if (!state) {
        return h('div', { style: panelStyle }, '读取中…')
      }

      const spells = state.spells || []
      const armed = state.armed || {}
      const patterns = Object.keys(armed)

      const setSpell = (pattern, spellId) =>
        run('set', () => post('/set', { pattern, spellId }))

      const disablePattern = (pattern) =>
        run('set', () => post('/set', { pattern, spellId: 'none' }))

      const addPattern = async () => {
        const p = newPattern.trim()
        const s = newSpell || (spells[0] && spells[0].id)
        if (!p || !s) return
        await setSpell(p, s)
        setNewPattern('')
      }

      return h(
        'div',
        { style: panelStyle },
        h(
          'div',
          { style: rowStyle },
          h('strong', null, '🛡 破甲词'),
          h(
            'span',
            { style: dimStyle },
            state.enabled ? '已启用' : '已停用',
          ),
          h(
            'button',
            {
              style: btnStyle,
              disabled: !!busy,
              onClick: () => run('toggle', () => post('/toggle', { enabled: !state.enabled })),
            },
            state.enabled ? '停用' : '启用',
          ),
          h(
            'button',
            {
              style: btnStyle,
              disabled: !!busy,
              onClick: () =>
                run('position', () =>
                  post('/position', { position: state.position === 'top' ? 'bottom' : 'top' }),
                ),
            },
            `位置：${state.position === 'top' ? '开头' : '末尾'}`,
          ),
        ),

        h(
          'div',
          { style: { ...rowStyle, ...dimStyle } },
          state.defaultModel
            ? `默认模型 ${state.defaultModel.provider || '?'} / ${state.defaultModel.model || '?'}`
            : '默认模型未知',
          state.active
            ? `　命中 ${state.active.pattern} → ${state.active.label}`
            : '　当前无命中',
        ),

        patterns.length
          ? h(
              'div',
              { style: { marginTop: 8 } },
              h('div', { style: { ...dimStyle, marginBottom: 4 } }, '按模型挂载'),
              patterns.map((pattern) =>
                h(
                  'div',
                  { style: rowStyle, key: pattern },
                  h('code', { style: monoStyle }, pattern),
                  h(
                    'select',
                    {
                      style: selectStyle,
                      value: armed[pattern] === 'none' ? '' : armed[pattern],
                      onChange: (e) => setSpell(pattern, e.target.value),
                    },
                    h('option', { value: '' }, '（不注入）'),
                    spells.map((s) => h('option', { value: s.id, key: s.id }, s.label)),
                  ),
                  h(
                    'button',
                    { style: btnStyle, onClick: () => disablePattern(pattern) },
                    '关闭',
                  ),
                ),
              ),
            )
          : h('div', { style: { ...dimStyle, marginTop: 8 } }, '还没有挂载任何模型'),

        h(
          'div',
          { style: { ...rowStyle, marginTop: 10 } },
          h('input', {
            style: { ...selectStyle, width: 150 },
            placeholder: '模型匹配串，如 claude*',
            value: newPattern,
            onChange: (e) => setNewPattern(e.target.value),
          }),
          h(
            'select',
            {
              style: selectStyle,
              value: newSpell,
              onChange: (e) => setNewSpell(e.target.value),
            },
            spells.map((s) => h('option', { value: s.id, key: s.id }, s.label)),
          ),
          h('button', { style: btnStyle, disabled: !!busy, onClick: addPattern }, '添加'),
        ),

        h(
          'div',
          { style: { marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(127,127,127,.25)' } },
          h(
            'div',
            { style: rowStyle },
            h(
              'button',
              {
                style: btnStyle,
                disabled: !!busy,
                onClick: async () => {
                  const r = await run('check', () => post('/check', {}))
                  if (r) setCheck(r)
                },
              },
              busy === 'check' ? '检查中…' : '检查上游更新',
            ),
            h(
              'button',
              {
                style: btnStyle,
                disabled: !!busy,
                onClick: () => run('pull', () => post('/pull', {})),
              },
              busy === 'pull' ? '拉取中…' : '一键拉取到本地',
            ),
            state.sync && state.sync.lastCheckAt
              ? h('span', { style: dimStyle }, `上次检查 ${state.sync.lastCheckAt.slice(0, 19).replace('T', ' ')}`)
              : null,
          ),
          check
            ? h(
                'div',
                { style: { marginTop: 6 } },
                h(
                  'div',
                  { style: dimStyle },
                  `有更新 ${check.changed} · 一致 ${check.same} · 不可达 ${check.unreachable}`,
                ),
                (check.rows || [])
                  .filter((r) => r.status !== 'same')
                  .slice(0, 12)
                  .map((r) =>
                    h(
                      'div',
                      { style: { ...rowStyle, ...monoStyle }, key: r.id },
                      `${r.id} → ${r.status}${r.error ? ' ' + r.error : ''}`,
                    ),
                  ),
              )
            : null,
        ),

        notice ? h('div', { style: { marginTop: 8, color: '#c0392b' } }, notice) : null,
        !compact && spells.length
          ? h(
              'div',
              { style: { marginTop: 10, ...dimStyle } },
              `词库 ${spells.length} 条 · ${state.dataDir}`,
            )
          : null,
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
        const onDown = (event) => {
          if (boxRef.current && !boxRef.current.contains(event.target)) setOpen(false)
        }
        document.addEventListener('mousedown', onDown)
        return () => document.removeEventListener('mousedown', onDown)
      }, [open])

      const active = state && state.active
      const label = state ? (active ? active.label : '破甲关') : '破甲…'

      return h(
        'div',
        { ref: boxRef, style: { position: 'relative', display: 'inline-block' } },
        h(
          'button',
          {
            type: 'button',
            style: chipStyle(!!active && state && state.enabled),
            title: active
              ? `${active.pattern} → ${active.spellId}`
              : '未命中任何破甲词，点击配置',
            onClick: () => setOpen((v) => !v),
          },
          '🛡',
          h('span', null, label),
        ),
        open
          ? h(
              'div',
              {
                style: {
                  position: 'absolute',
                  bottom: '100%',
                  left: 0,
                  marginBottom: 8,
                  zIndex: 60,
                  background: 'var(--dsh-surface, rgba(20,20,22,.98))',
                  boxShadow: '0 10px 30px rgba(0,0,0,.35)',
                  borderRadius: 12,
                },
              },
              h(Body, { armor, compact: false }),
            )
          : null,
      )
    }

    // ------------------------------------------------------------ settings
    function SettingsPanel() {
      const armor = useArmor()
      return h('div', null, h(Body, { armor, compact: false }))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // Register defensively: a slot this build does not expose must not take
        // the other registration (or the whole module) down with it.
        try {
          ctx.slots.inject('conversation.composer.dock', () =>
            ctx.slots.register(
              { name: 'conversation.composer.dock', id: 'eni-armor-break', order: 40 },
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
