/**
 * Effective working directory of an agent (local patch 2026-12-19, upstream issue #106).
 *
 * `session.header.cwd` is the Session's ORIGINAL project and stays the parent's directory for
 * local subagents even when the child is spawned with a different `request.cwd`. The DSH
 * working-directory service owns the Session's *current* directory (its `workingDirectory`
 * projection folds `workspace-root/change`), so consumers must read that service first and
 * use `session.header.cwd` only as a legacy fallback.
 *
 * Cordis 4 strict contexts throw on direct reads of undeclared services (like `ctx.root`),
 * so acquiring the service is guarded and `ctx.get('workingDirectory')` is tried first.
 *
 * @param {object|undefined} agent - calling agent (or an explicit shadow agent with an overridden header).
 * @param {object} [hostCtx] - plugin/host context exposing `workingDirectory` (or `get('workingDirectory')`).
 * @returns {string|undefined} the effective working directory, or undefined when unavailable.
 */
export function resolveEffectiveCwd(agent, hostCtx = undefined) {
  let session
  try { session = agent?.session } catch { return undefined }
  if (!session) return undefined
  const serviceFrom = (owner) => {
    if (!owner) return undefined
    try { const viaGet = owner.get?.('workingDirectory'); if (viaGet) return viaGet } catch { /* strict ctx forbids get? fall through */ }
    try { return owner.workingDirectory } catch { /* undeclared property — unavailable on this context */ }
    return undefined
  }
  const readService = (service) => {
    try {
      const value = service?.get?.(session)
      if (typeof value === 'string' && value.length > 0) return value
    } catch { /* service unavailable for this session (e.g. a shadow agent) — fall through */ }
    return undefined
  }
  // 1. Host working-directory service (authoritative: follows workspace-root/change).
  const hostValue = readService(serviceFrom(hostCtx))
  if (hostValue !== undefined) return hostValue
  // 2. Agent-scoped context may carry the same service (useful for helpers without hostCtx).
  let agentCtx
  try { agentCtx = agent?.ctx } catch { agentCtx = undefined }
  const agentValue = readService(serviceFrom(agentCtx))
  if (agentValue !== undefined) return agentValue
  // 3. Last committed workspace-root/change event is durable evidence even when no service is exposed.
  try {
    const events = session.ownEvents?.() ?? session.snapshotEvents?.() ?? session.events ?? []
    for (let i = events.length - 1; i >= 0; i -= 1) {
      const event = events[i]
      if (event?.type === 'workspace-root/change' && typeof event.data?.cwd === 'string' && event.data.cwd.length > 0) return event.data.cwd
    }
  } catch { /* unreadable log — fall back to the original header cwd */ }
  // 4. Legacy fallback: the Session's original project (deprecated for effective-dir decisions;
  //    equal to workingDirectory.get() when the session has never emitted workspace-root/change).
  return typeof session.header?.cwd === 'string' && session.header.cwd.length > 0 ? session.header.cwd : undefined
}
