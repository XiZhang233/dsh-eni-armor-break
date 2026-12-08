// Read-only DSH Go panel. Use this conversation's selection, never another
// conversation's last request or an unscoped profile default.
const PANEL_ID = 'model-status'

export function modelStatusView(agents, projections, scope, caps) {
  const zh = /^zh(?:-|$)/i.test(caps?.locale ?? '')
  const sessionId = scope?.sessionId
  let selection
  if (sessionId) {
    try {
      const session = agents?.get?.(sessionId)?.session
      if (session) {
        // The wire projection reports this session's pending or last recorded
        // selection, unlike Agent.model.current(), which can return a default.
        selection = projections?.snapshot?.(session, ['modelSelection'])?.values?.modelSelection?.next
      }
    } catch {
      // Older engines or a session that is not loaded can lack model state.
    }
  }

  const available = typeof selection?.model === 'string' && selection.model.length > 0
  const children = available
    ? [
        { type: 'text', text: zh ? '**会话下一步模型**' : '**Next model for this conversation**' },
        { type: 'text', text: selection.model },
        ...(typeof selection.provider === 'string' && selection.provider.length > 0
          ? [{ type: 'text', text: `${zh ? '提供方' : 'Provider'}: ${selection.provider}`, tone: 'muted' }]
          : []),
      ]
    : [{
        type: 'callout',
        tone: 'info',
        text: sessionId
          ? (zh ? '暂未读到这个会话所选的模型。' : 'No model selection is available for this conversation.')
          : (zh ? '请从聊天页打开「模型状态」，查看该会话的模型。' : 'Open Model status from a conversation to see its selection.'),
      }]
  return { v: 1, type: 'stack', children }
}

export function installGoModelStatus(ctx) {
  ctx.inject(['dshGo'], (host) => {
    host.effect(() => host.dshGo.panel(PANEL_ID, {
      view: (scope, caps) => modelStatusView(host.get('agents'), host.get('sessionProjections'), scope, caps),
    }))
  })
}
