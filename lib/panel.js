/**
 * Local management API for the Handoff Hub panel.
 *
 * Routes are registered on the DSH web server under `/handoff-hub`:
 *   GET  /handoff-hub/state   roster, documents, live sessions, auto-remind status
 *   POST /handoff-hub/action  nudge | remove | invite | auto
 *
 * The browser page calls these with the same-origin cookie; the handler also
 * enforces loopback peers and a custom header on writes, so a random web page
 * cannot drive the local roster.
 */
import { isAbsolute, resolve } from 'node:path'
import { comparablePath, shortId } from './util.js'
import {
  auditTarget,
  docPath,
  readDocMeta,
  readParticipants,
  removeParticipant,
  validateTargetSessionId
} from './room.js'
import { invitePrompt, panelNudgePrompt } from './prompts.js'
import { roomGroups } from './config.js'
import { appendChatMessage, readChatBusSnapshot, resolveChatBusDirectory } from './chatbus.js'

const BODY_LIMIT = 32 * 1024
const ROUTE_PREFIX = '/handoff-hub'

class PanelError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

/** Register the routes; returns a disposer. A missing web server is a no-op. */
export function registerPanelRoutes(ctx, config, autoRemind) {
  const web = ctx.get?.('webServer')
  if (!web || typeof web.register !== 'function') return () => {}
  try {
    return web.register({
      kind: 'prefix',
      path: ROUTE_PREFIX,
      handler: createPanelHandler(ctx, config, autoRemind)
    })
  } catch (error) {
    warn(ctx, `panel routes were not registered: ${error?.code || error?.message || error}`)
    return () => {}
  }
}

export function createPanelHandler(ctx, config, autoRemind) {
  return (request, response) => {
    void handle(request, response, ctx, config, autoRemind).catch((error) => {
      if (!response.headersSent) {
        const known = error instanceof PanelError
        sendJson(response, known ? error.status : error?.code ? 400 : 500, {
          ok: false,
          error: {
            code: known ? error.code : error?.code || 'internal',
            message: known ? error.message : error?.message || 'internal error'
          }
        })
      } else {
        try {
          response.end()
        } catch {
          /* socket already gone */
        }
      }
    })
  }
}

async function handle(request, response, ctx, config, autoRemind) {
  if (!isAllowedSource(request)) throw new PanelError('local_only', 'only local or private-network clients may use this API', 403)
  const url = new URL(request.url || '/', 'http://localhost')
  const group = url.searchParams.get('group') || undefined
  const channel = url.searchParams.get('channel') || undefined
  if (url.pathname === `${ROUTE_PREFIX}/state` && request.method === 'GET') {
    return sendJson(response, 200, await buildPanelState(ctx, config, autoRemind, group, channel))
  }
  if (url.pathname === `${ROUTE_PREFIX}/action` && request.method === 'POST') {
    if (request.headers['x-handoff-hub'] !== '1') {
      throw new PanelError('missing_header', 'missing x-handoff-hub header', 403)
    }
    const body = await readJson(request)
    return sendJson(response, 200, await runPanelAction(ctx, config, autoRemind, body))
  }
  throw new PanelError('not_found', 'unknown route', 404)
}

export async function buildPanelState(ctx, config, autoRemind, groupId, channelId) {
  const workspace = await chooseWorkspace(ctx, config)
  if (!workspace) throw new PanelError('workspace_unknown', 'cannot resolve a workspace for the panel', 409)
  const selected = selectGroup(config, groupId)
  const room = resolvePanelRoom(workspace, config, selected)
  const { participants, warnings } = await readParticipants(room)
  const live = listLiveAgents(ctx, workspace)
  const liveIds = new Set(live.map((entry) => entry.sessionId))
  const registered = new Set(participants.map((entry) => entry.sessionId))

  const members = []
  for (const participant of participants) {
    members.push({
      sessionId: participant.sessionId,
      name: participant.name,
      doc: participant.doc,
      absolute: docPath(room, participant.doc),
      meta: await readDocMeta(room, participant.doc),
      live: liveIds.has(participant.sessionId)
    })
  }

  // Overdue handoff tasks with no delivery receipt: the failure mode that made
  // a nudge sit silently in `active` for hours.
  const pendingReminders = []
  try {
    const page = await ctx.schedule?.list?.({ active: true, limit: 200 })
    const now = Date.now()
    for (const task of Array.isArray(page?.items) ? page.items : []) {
      if (!task || typeof task.id !== 'string' || task.status !== 'active' || task.lastDelivery) continue
      if (!String(task.title || '').startsWith('[handoff-hub]')) continue
      const scheduled = Date.parse(task.scheduledAt || task.record?.scheduledAt || '')
      if (!Number.isFinite(scheduled) || now - scheduled < 60_000) continue
      const sessionId = task.target?.kind === 'session' ? task.target.sessionId : undefined
      const target = members.find((entry) => entry.sessionId === sessionId)
      pendingReminders.push({
        taskId: task.id,
        title: task.title,
        name: target?.name,
        sessionId,
        overdueMs: now - scheduled
      })
      if (pendingReminders.length >= 20) break
    }
  } catch {
    /* the panel still renders without the reminder list */
  }

  // Unified view: the chat-bus rooms (messages + progress board) live in the
  // same panel as the handoff groups, sharing one room list and one selector.
  let chatBus
  try {
    chatBus = await readChatBusSnapshot(resolveChatBusDirectory(config, workspace), {
      channel: channelId,
      defaultChannel: config.chatBus?.defaultChannel,
      limit: 50
    })
  } catch (error) {
    chatBus = { available: false, error: error?.code || 'chat_bus_unavailable', channels: [], messages: [], tasks: [], members: [], selected: '' }
  }

  return {
    ok: true,
    workspace,
    room,
    group: selected.id,
    groups: roomGroups(config).map((entry) => ({ id: entry.id, title: entry.title ?? '', directory: entry.directory })),
    autoRemind: autoRemind?.status?.() ?? { ...config.autoRemind },
    participants: members,
    unregistered: live.filter((entry) => !registered.has(entry.sessionId)),
    pendingReminders,
    chatBus,
    warnings
  }
}

async function runPanelAction(ctx, config, autoRemind, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new PanelError('invalid_body', 'action body must be an object')
  }
  const workspace = await chooseWorkspace(ctx, config)
  if (!workspace) throw new PanelError('workspace_unknown', 'cannot resolve a workspace for the panel', 409)
  const room = resolvePanelRoom(workspace, config, selectGroup(config, body.group))
  const action = body.action

  if (action === 'auto') {
    if (typeof body.enabled !== 'boolean') throw new PanelError('invalid_body', 'enabled must be a boolean')
    const status = autoRemind.setEnabled(body.enabled)
    return { ok: true, autoRemind: status }
  }

  if (action === 'chat_post') return await postChatFromPanel(config, workspace, body)
  if (action === 'nudge') return await nudgeFromPanel(ctx, config, room, workspace, body)
  if (action === 'remove') return await removeFromPanel(room, body)
  if (action === 'invite') return await inviteFromPanel(ctx, config, room, workspace, body, selectGroup(config, body.group).id)
  throw new PanelError('unknown_action', `unknown action: ${String(action)}`)
}

async function postChatFromPanel(config, workspace, body) {
  const dir = resolveChatBusDirectory(config, workspace)
  if (!dir) throw new PanelError('chat_bus_unavailable', 'chat-bus is not configured', 409)
  const text = typeof body.text === 'string' ? body.text.trim() : ''
  if (!text) throw new PanelError('invalid_body', 'text is required', 400)
  if (text.length > 16000) throw new PanelError('text_too_long', 'text is too long', 413)
  const channel = typeof body.channel === 'string' && body.channel.trim() ? body.channel.trim() : config.chatBus.defaultChannel
  try {
    // Panel posts are attributed to the human user, never impersonating an agent.
    const message = await appendChatMessage(dir, { from: 'user', channel, text })
    return { ok: true, id: message.id, channel: message.channel, ts: message.ts }
  } catch (error) {
    throw new PanelError(error?.code || 'chat_post_failed', error?.message || 'chat_post failed', 400)
  }
}

async function nudgeFromPanel(ctx, config, room, workspace, body) {
  const { participants } = await readParticipants(room)
  if (participants.length === 0) throw new PanelError('no_participants', 'the group has no registered sessions', 409)

  let targets = participants
  if (body.targetSessionId !== undefined) {
    const targetId = validateTargetSessionId(body.targetSessionId)
    targets = participants.filter((entry) => entry.sessionId === targetId)
    if (targets.length === 0) throw new PanelError('target_not_registered', 'that session is not registered', 404)
  }

  const language = config.promptLanguage
  const title = language === 'en' ? '[handoff-hub] Panel sync · now' : '[handoff-hub] 面板提醒 · 现在同步'
  const delay = Number.isSafeInteger(config.nudgeDelaySeconds) && config.nudgeDelaySeconds > 0
    ? Math.min(60, config.nudgeDelaySeconds)
    : 1

  const results = await Promise.allSettled(
    targets.map(async (target) => {
      const expected = comparablePath(target.cwd || workspace)
      const audit = await auditTarget(ctx, expected, target.sessionId)
      if (!audit.ok) throw new PanelError('target_refused', `target refused: ${audit.code || 'unknown'}`, 409)

      const docs = []
      for (const peer of participants) {
        if (peer.sessionId === target.sessionId) continue
        docs.push({
          name: peer.name,
          sessionId: peer.sessionId,
          doc: peer.doc,
          absolute: docPath(room, peer.doc),
          meta: await readDocMeta(room, peer.doc)
        })
      }

      const prompt = panelNudgePrompt({
        language,
        room,
        docs,
        targetDoc: docPath(room, target.doc)
      })
      const receipt = await ctx.schedule.create(
        {
          title,
          prompt,
          timing: { kind: 'after', after_seconds: delay },
          target: { kind: 'session', sessionId: target.sessionId }
        },
        undefined,
        AbortSignal.timeout(15_000)
      )
      return { sessionId: target.sessionId, name: target.name, scheduleId: receipt?.id }
    })
  )

  const delivered = []
  const failed = []
  results.forEach((result, index) => {
    if (result.status === 'fulfilled') delivered.push(result.value)
    else {
      failed.push({
        sessionId: targets[index].sessionId,
        name: targets[index].name,
        error: result.reason?.code || result.reason?.message || 'delivery failed'
      })
    }
  })
  return { ok: delivered.length > 0, delivered, failed }
}

async function removeFromPanel(room, body) {
  const targetId = validateTargetSessionId(body.targetSessionId)
  const { participants } = await readParticipants(room)
  if (!participants.some((entry) => entry.sessionId === targetId)) {
    throw new PanelError('target_not_registered', 'that session is not registered', 404)
  }
  await removeParticipant(room, targetId)
  return { ok: true, removed: targetId }
}

async function inviteFromPanel(ctx, config, room, workspace, body, group) {
  const targetId = validateTargetSessionId(body.targetSessionId)
  const { participants } = await readParticipants(room)
  if (participants.some((entry) => entry.sessionId === targetId)) {
    throw new PanelError('already_registered', 'that session is already registered', 409)
  }
  const live = listLiveAgents(ctx, workspace)
  if (!live.some((entry) => entry.sessionId === targetId)) {
    throw new PanelError('target_not_live', 'that session is not a live session in this workspace', 404)
  }

  const audit = await auditTarget(ctx, comparablePath(workspace), targetId)
  if (!audit.ok) throw new PanelError('target_refused', `target refused: ${audit.code || 'unknown'}`, 409)

  const name = `session-${shortId(targetId)}`
  const doc = `handoff-${shortId(targetId)}.md`
  const language = config.promptLanguage
  const title = language === 'en' ? '[handoff-hub] Join the handoff group' : '[handoff-hub] 邀请加入对话组'
  const prompt = invitePrompt({ language, room, name, doc, group })
  const receipt = await ctx.schedule.create(
    {
      title,
      prompt,
      timing: { kind: 'after', after_seconds: 1 },
      target: { kind: 'session', sessionId: targetId }
    },
    undefined,
    AbortSignal.timeout(15_000)
  )
  return { ok: true, invited: targetId, scheduleId: receipt?.id }
}

/**
 * Pick the workspace whose handoff room actually has members. The deployment
 * fallback (`workingDirectory.defaultDirectory`) is the profile directory, not
 * the user's project, so live Session cwds come first.
 */
async function chooseWorkspace(ctx, config) {
  const workingDirectory = ctx.get?.('workingDirectory')
  const agents = ctx.get?.('agents')?.list?.() ?? []
  const candidates = []
  for (const agent of agents) {
    const cwd = workingDirectory?.get?.(agent.session)
    if (typeof cwd === 'string' && cwd) {
      const value = resolve(cwd)
      if (!candidates.includes(value)) candidates.push(value)
    }
  }
  const fallback = workingDirectory?.defaultDirectory
  if (typeof fallback === 'string' && fallback) {
    const value = resolve(fallback)
    if (!candidates.includes(value)) candidates.push(value)
  }
  if (candidates.length === 0) return undefined

  let best = candidates[0]
  let bestCount = -1
  for (const candidate of candidates) {
    try {
      const { participants } = await readParticipants(resolvePanelRoom(candidate, config, selectGroup(config)))
      if (participants.length > bestCount) {
        best = candidate
        bestCount = participants.length
      }
      if (bestCount > 0) break
    } catch {
      /* a candidate without a readable room is not fatal */
    }
  }
  return best
}

function selectGroup(config, id) {
  const groups = roomGroups(config)
  const wanted = typeof id === 'string' ? id.trim() : ''
  if (wanted) {
    const found = groups.find((group) => group.id === wanted)
    if (!found) {
      throw new PanelError('unknown_group', `unknown handoff group "${wanted}" (available: ${groups.map((group) => group.id).join(', ')})`, 400)
    }
    return found
  }
  const fallback = groups.find((group) => group.id === config.defaultGroup)
  return fallback ?? groups[0]
}

function resolvePanelRoom(workspace, config, group) {
  const directory = group?.directory ?? config.directory
  return isAbsolute(directory) ? resolve(directory) : resolve(workspace, directory)
}

function listLiveAgents(ctx, workspace) {
  const agents = ctx.get?.('agents')
  const workingDirectory = ctx.get?.('workingDirectory')
  const titles = ctx.get?.('sessionTitle')
  if (!agents || typeof agents.list !== 'function') return []
  const expected = comparablePath(workspace)
  const found = []
  for (const agent of agents.list()) {
    const header = agent?.session?.header
    if (!header) continue
    if (typeof header.delegationDepth === 'number' && header.delegationDepth > 0) continue
    const cwd = workingDirectory?.get?.(agent.session)
    if (!cwd || comparablePath(cwd) !== expected) continue
    let title
    try {
      const snapshot = titles?.get?.(agent.session)
      if (snapshot && typeof snapshot.title === 'string' && snapshot.title) title = snapshot.title
    } catch {
      /* optional service */
    }
    found.push({
      sessionId: agent.id,
      title,
      running: agent.status === 'running'
    })
    if (found.length >= 32) break
  }
  found.sort((left, right) => left.sessionId.localeCompare(right.sessionId))
  return found
}

/**
 * Accept loopback and private-network sources. DSH Mobile's LAN gateway can
 * deliver a paired phone request with the phone's private address instead of
 * 127.0.0.1; the web server's own authentication still runs before this route.
 * Public sources stay rejected; writes additionally require the custom header.
 */
function isAllowedSource(request) {
  const raw = request.socket?.remoteAddress || ''
  const address = raw.startsWith('::ffff:') ? raw.slice(7) : raw
  if (address === '::1' || address.startsWith('127.')) return true
  if (address.startsWith('10.')) return true
  if (address.startsWith('192.168.')) return true
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) return true
  // 100.64.0.0/10 (CGNAT, Tailscale) and IPv6 ULA/link-local.
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address)) return true
  if (/^(fc|fd|fe80:)/i.test(address)) return true
  return false
}

async function readJson(request) {
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > BODY_LIMIT) throw new PanelError('body_too_large', 'request body is too large', 413)
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new PanelError('invalid_body', 'action body must be an object')
    }
    return value
  } catch (error) {
    if (error instanceof PanelError) throw error
    throw new PanelError('invalid_json', 'request body is not valid JSON')
  }
}

function sendJson(response, status, body) {
  const text = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  })
  response.end(text)
}

function warn(ctx, message) {
  try {
    ctx.logger?.warn?.(`handoff-hub: ${message}`)
  } catch {
    /* logging must never fail */
  }
}
