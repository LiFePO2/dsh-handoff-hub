/**
 * chat-bus data layer, absorbed into Handoff Hub.
 *
 * The original chat-bus MCP server (`work/chat-bus/chat-bus.mjs`) keeps working
 * for Codex and any other MCP client; both sides read and append the same
 * files, so the two implementations stay one shared room:
 *   <dir>/chat.jsonl       one JSON message per line: {id, ts, from, channel, text, reply_to?}
 *   <dir>/progress.jsonl   append-only progress events: {ts, from, action, task, channel, ...}
 *   <dir>/channels.json    optional display registry: {channels:[{id, title?, note?}]}
 *   <dir>/members.json     optional member list: {members:[...]}
 *   <dir>/PROGRESS.md      regenerated human-readable snapshot after each update
 *
 * Everything here uses only Node built-ins and never throws on unreadable or
 * missing files; callers get empty/`available:false` snapshots instead.
 */
import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { isAbsolute, join, resolve } from 'node:path'

export const CHAT_DEFAULT_CHANNEL = 'general'
export const PROGRESS_STATUSES = Object.freeze(['todo', 'doing', 'blocked', 'review', 'done'])
const CHANNEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/
const MAX_TEXT = 16000
const MAX_FIELD = 2000
const MAX_TASK_ID = 128
const MAX_WAKE_NOTE = 2000
const MAX_SUBSCRIPTIONS = 128
const WAKE_FILE_NAME = 'wake.jsonl'
const WAKE_SUBSCRIPTIONS_FILE_NAME = 'wake-subscriptions.json'
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/
const MAX_MESSAGE_PREVIEW = 2000
const MAX_TASK_NOTE_PREVIEW = 400

export class ChatBusError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

/** Resolve the chat-bus data directory from config + workspace (relative paths follow the workspace). */
export function resolveChatBusDirectory(config, workspace) {
  const settings = config?.chatBus
  if (!settings || settings.enabled === false) return undefined
  const raw = typeof settings.directory === 'string' && settings.directory.trim() ? settings.directory.trim() : 'work/chat-bus'
  if (isAbsolute(raw)) return resolve(raw)
  if (!workspace) return undefined
  return resolve(workspace, raw)
}

export function normalizeChannel(value, fallback = CHAT_DEFAULT_CHANNEL) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? text.slice(0, 48) : fallback
}

export function isValidChannel(value) {
  return typeof value === 'string' && CHANNEL_PATTERN.test(value.trim())
}

async function readJsonLines(file) {
  let raw = ''
  try {
    raw = await readFile(file, 'utf8')
  } catch {
    return []
  }
  const out = []
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const value = JSON.parse(trimmed)
      if (value && typeof value === 'object' && !Array.isArray(value)) out.push(value)
    } catch {
      /* a torn or hand-edited line must not break the whole room */
    }
  }
  return out
}

export async function readChatMessages(dir) {
  if (!dir) return []
  const rows = await readJsonLines(join(dir, 'chat.jsonl'))
  const out = []
  for (const row of rows) {
    if (typeof row.text !== 'string' || !row.text.trim()) continue
    out.push({
      id: typeof row.id === 'string' ? row.id : '',
      ts: typeof row.ts === 'string' ? row.ts : '',
      from: typeof row.from === 'string' ? row.from : 'unknown',
      channel: normalizeChannel(row.channel),
      text: row.text,
      ...(row.reply_to ? { reply_to: String(row.reply_to) } : {})
    })
  }
  return out
}

export async function readProgressEvents(dir) {
  if (!dir) return []
  return readJsonLines(join(dir, 'progress.jsonl'))
}

export async function readChannelRegistry(dir) {
  if (!dir) return []
  try {
    const parsed = JSON.parse(await readFile(join(dir, 'channels.json'), 'utf8'))
    const list = Array.isArray(parsed?.channels) ? parsed.channels : []
    const out = []
    for (const item of list) {
      if (!item || typeof item.id !== 'string' || !item.id.trim()) continue
      const channel = normalizeChannel(item.id)
      if (out.some((entry) => entry.channel === channel)) continue
      out.push({
        channel,
        title: typeof item.title === 'string' ? item.title : '',
        note: typeof item.note === 'string' ? item.note : ''
      })
    }
    return out
  } catch {
    return []
  }
}

export async function readChatMembers(dir) {
  if (dir) {
    try {
      const parsed = JSON.parse(await readFile(join(dir, 'members.json'), 'utf8'))
      if (Array.isArray(parsed?.members)) return parsed.members.map(String).slice(0, 64)
    } catch {
      /* fall through to the documented default */
    }
  }
  return ['dsh', 'codex', 'antigravity']
}

/** Fold the append-only progress log into channel -> task map (last write wins per field). */
export function foldProgressEvents(events) {
  const byChannel = new Map()
  for (const event of Array.isArray(events) ? events : []) {
    if (!event || event.action !== 'progress_update' || typeof event.task !== 'string' || !event.task) continue
    const channel = normalizeChannel(event.channel)
    let tasks = byChannel.get(channel)
    if (!tasks) {
      tasks = new Map()
      byChannel.set(channel, tasks)
    }
    let task = tasks.get(event.task)
    if (!task) {
      task = { task: event.task, channel, title: '', status: 'todo', owner: '', note: '', updatedAt: event.ts, updatedBy: event.from, history: [] }
    }
    if (event.title !== undefined) task.title = String(event.title)
    if (event.status !== undefined) task.status = String(event.status)
    if (event.owner !== undefined) task.owner = String(event.owner)
    if (event.note !== undefined) task.note = String(event.note)
    task.updatedAt = event.ts
    task.updatedBy = event.from
    task.history.push({ ts: event.ts, from: event.from, status: event.status, note: event.note, owner: event.owner, title: event.title })
    tasks.set(event.task, task)
  }
  return byChannel
}

export function foldProgress(events, channel) {
  return foldProgressEvents(events).get(normalizeChannel(channel)) || new Map()
}

function clip(text, max) {
  const value = String(text ?? '')
  return value.length > max ? `${value.slice(0, max)}…` : value
}

function newMessageId() {
  return `m-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

/** Append one chat message with the same schema the MCP server writes. */
export async function appendChatMessage(dir, input) {
  if (!dir) throw new ChatBusError('chat_bus_unavailable', 'chat-bus directory is not configured')
  const text = typeof input?.text === 'string' ? input.text : ''
  if (!text.trim()) throw new ChatBusError('text_required', 'chat_post: text is required')
  if (text.length > MAX_TEXT) throw new ChatBusError('text_too_long', `chat_post: text exceeds ${MAX_TEXT} characters`)
  const rawChannel = typeof input.channel === 'string' && input.channel.trim() ? input.channel.trim() : CHAT_DEFAULT_CHANNEL
  if (!isValidChannel(rawChannel)) {
    throw new ChatBusError('invalid_channel', 'chat_post: channel must match [A-Za-z0-9][A-Za-z0-9_.-]{0,47}')
  }
  const from = typeof input.from === 'string' && input.from.trim() ? input.from.trim().slice(0, 32) : 'unknown'
  const message = {
    id: newMessageId(),
    ts: new Date().toISOString(),
    from,
    channel: rawChannel,
    text,
    ...(input.reply_to ? { reply_to: String(input.reply_to).slice(0, 128) } : {})
  }
  await mkdir(dir, { recursive: true })
  await appendFile(join(dir, 'chat.jsonl'), `${JSON.stringify(message)}\n`, 'utf8')
  return message
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Manual wake requests (optional; used by chat-bus MCP chat_wake and native chat_post wake:true)                      */
/* ------------------------------------------------------------------------------------------------------------------ */

function newWakeId() {
  return `w-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`
}

/** Read the append-only wake request queue. Invalid/torn lines are skipped. */
export async function readWakeRequests(dir) {
  if (!dir) return []
  const rows = await readJsonLines(join(dir, WAKE_FILE_NAME))
  const out = []
  for (const row of rows) {
    if (typeof row.id !== 'string' || !row.id.trim()) continue
    const channel = normalizeChannel(row.channel)
    if (!isValidChannel(channel)) continue
    out.push({
      id: row.id.slice(0, 80),
      ts: typeof row.ts === 'string' ? row.ts : '',
      from: typeof row.from === 'string' && row.from.trim() ? row.from.trim().slice(0, 32) : 'unknown',
      channel,
      note: typeof row.note === 'string' ? row.note.slice(0, MAX_WAKE_NOTE) : '',
      messageId: typeof row.message_id === 'string' && row.message_id ? row.message_id.slice(0, 128) : undefined,
      sinceId: typeof row.since_id === 'string' && row.since_id ? row.since_id.slice(0, 128) : undefined
    })
  }
  return out
}

/** Append one manual wake request for a channel. Default for callers is not to call this at all. */
export async function appendWakeRequest(dir, input) {
  if (!dir) throw new ChatBusError('chat_bus_unavailable', 'chat-bus directory is not configured')
  const rawChannel = typeof input?.channel === 'string' && input.channel.trim() ? input.channel.trim() : CHAT_DEFAULT_CHANNEL
  if (!isValidChannel(rawChannel)) {
    throw new ChatBusError('invalid_channel', 'wake: channel must match [A-Za-z0-9][A-Za-z0-9_.-]{0,47}')
  }
  const from = typeof input?.from === 'string' && input.from.trim() ? input.from.trim().slice(0, 32) : 'unknown'
  const note = typeof input?.note === 'string' ? input.note.trim().slice(0, MAX_WAKE_NOTE) : ''
  const record = {
    id: newWakeId(),
    ts: new Date().toISOString(),
    from,
    channel: rawChannel,
    ...(note ? { note } : {}),
    ...(input.messageId ? { message_id: String(input.messageId).slice(0, 128) } : {}),
    ...(input.sinceId ? { since_id: String(input.sinceId).slice(0, 128) } : {})
  }
  await mkdir(dir, { recursive: true })
  await appendFile(join(dir, WAKE_FILE_NAME), `${JSON.stringify(record)}\n`, 'utf8')
  return record
}

/** Read DSH session wake subscriptions (channel -> session ids written on disk). */
export async function readWakeSubscriptions(dir) {
  if (!dir) return []
  let parsed
  try {
    parsed = JSON.parse(await readFile(join(dir, WAKE_SUBSCRIPTIONS_FILE_NAME), 'utf8'))
  } catch {
    return []
  }
  const rows = Array.isArray(parsed?.subscriptions) ? parsed.subscriptions : []
  const seen = new Set()
  const out = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    if (typeof row.sessionId !== 'string' || !SESSION_ID.test(row.sessionId)) continue
    if (typeof row.channel !== 'string' || !isValidChannel(row.channel)) continue
    if (typeof row.cwd !== 'string' || !row.cwd) continue
    const channel = normalizeChannel(row.channel)
    const key = `${row.sessionId}\u0000${channel}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({
      sessionId: row.sessionId,
      channel,
      cwd: row.cwd,
      updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : ''
    })
    if (out.length >= MAX_SUBSCRIPTIONS) break
  }
  return out
}

async function writeJsonFileAtomic(dir, fileName, value) {
  await mkdir(dir, { recursive: true })
  const target = join(dir, fileName)
  const tmp = join(dir, `.${fileName}.tmp-${process.pid}-${randomBytes(3).toString('hex')}`)
  const text = `${JSON.stringify(value, null, 2)}\n`
  try {
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, target)
  } catch {
    try {
      await rm(tmp, { force: true })
    } catch {
      /* best effort */
    }
    await writeFile(target, text, 'utf8')
  }
}

/** Add or remove one DSH session's wake subscription for a channel. */
export async function setWakeSubscription(dir, input) {
  if (!dir) throw new ChatBusError('chat_bus_unavailable', 'chat-bus directory is not configured')
  const sessionId = input?.sessionId
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) {
    throw new ChatBusError('invalid_session', 'chat_subscribe: caller session id is missing or invalid')
  }
  const channel = typeof input?.channel === 'string' && input.channel.trim() ? input.channel.trim() : CHAT_DEFAULT_CHANNEL
  if (!isValidChannel(channel)) {
    throw new ChatBusError('invalid_channel', 'chat_subscribe: channel must match [A-Za-z0-9][A-Za-z0-9_.-]{0,47}')
  }
  const cwd = typeof input?.cwd === 'string' ? input.cwd.trim() : ''
  const enabled = input?.enabled !== false
  const current = await readWakeSubscriptions(dir)
  const rest = current.filter((entry) => !(entry.sessionId === sessionId && entry.channel === channel))
  if (enabled) {
    if (!cwd) throw new ChatBusError('workspace_unknown', 'chat_subscribe: cannot resolve the calling workspace')
    if (rest.length >= MAX_SUBSCRIPTIONS) throw new ChatBusError('too_many_subscriptions', `chat_subscribe: at most ${MAX_SUBSCRIPTIONS} subscriptions are kept`)
    rest.push({ sessionId, channel, cwd, updatedAt: new Date().toISOString() })
  }
  await writeJsonFileAtomic(dir, WAKE_SUBSCRIPTIONS_FILE_NAME, { v: 1, subscriptions: rest })
  return { enabled, channel, sessionId, count: rest.filter((entry) => entry.channel === channel).length }
}

/** Append one progress event and refresh PROGRESS.md; returns the folded task. */
export async function appendProgressUpdate(dir, input) {
  if (!dir) throw new ChatBusError('chat_bus_unavailable', 'chat-bus directory is not configured')
  const rawChannel = typeof input?.channel === 'string' && input.channel.trim() ? input.channel.trim() : CHAT_DEFAULT_CHANNEL
  if (!isValidChannel(rawChannel)) {
    throw new ChatBusError('invalid_channel', 'progress_update: channel must match [A-Za-z0-9][A-Za-z0-9_.-]{0,47}')
  }
  const taskId = String(input?.task_id ?? '').trim()
  if (!taskId) throw new ChatBusError('invalid_task_id', 'progress_update: task_id is required')
  if (taskId.length > MAX_TASK_ID) throw new ChatBusError('invalid_task_id', `progress_update: task_id exceeds ${MAX_TASK_ID} characters`)
  if (input.status !== undefined && !PROGRESS_STATUSES.includes(String(input.status))) {
    throw new ChatBusError('invalid_status', `progress_update: status must be one of ${PROGRESS_STATUSES.join('|')}`)
  }
  const from = typeof input.from === 'string' && input.from.trim() ? input.from.trim().slice(0, 32) : 'unknown'
  const event = { ts: new Date().toISOString(), from, action: 'progress_update', task: taskId, channel: rawChannel }
  for (const key of ['title', 'status', 'owner', 'note']) {
    if (input[key] !== undefined) event[key] = String(input[key]).slice(0, MAX_FIELD)
  }
  await mkdir(dir, { recursive: true })
  await appendFile(join(dir, 'progress.jsonl'), `${JSON.stringify(event)}\n`, 'utf8')
  await renderProgressMd(dir)
  return foldProgress(await readProgressEvents(dir), rawChannel).get(taskId)
}

const PROGRESS_ICONS = Object.freeze({ todo: '⬜', doing: '🔵', blocked: '🔴', review: '🟡', done: '✅' })

/** Rewrite PROGRESS.md in the same layout the MCP server produces. */
export async function renderProgressMd(dir) {
  if (!dir) return
  const byChannel = foldProgressEvents(await readProgressEvents(dir))
  const channels = [...byChannel.keys()].sort()
  const esc = (value) => String(value || '').replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const lines = []
  lines.push('# 项目进度板（DSH / Codex / Antigravity 共享）')
  lines.push('')
  lines.push('> 由 chat-bus MCP server / handoff-hub 自动生成；数据源 `progress.jsonl`（只追加）。')
  lines.push('> 任何一方用 `progress_update` 更新，刷新即见。不同频道互不干扰。')
  lines.push('')
  for (const channel of channels) {
    const tasks = byChannel.get(channel)
    const counts = {}
    for (const status of PROGRESS_STATUSES) counts[status] = 0
    for (const task of tasks.values()) counts[task.status] = (counts[task.status] || 0) + 1
    lines.push(`## 频道 ${channel}`)
    lines.push('')
    lines.push('| 状态 | 任务 | 负责人 | 说明 | 最后更新 |')
    lines.push('|---|---|---|---|---|')
    const sorted = [...tasks.values()].sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.task.localeCompare(b.task))
    for (const task of sorted) {
      const status = `${PROGRESS_ICONS[task.status] || '⬜'} ${task.status}`
      lines.push(`| ${status} | ${esc(task.task)}${task.title ? ` — ${esc(task.title)}` : ''} | ${esc(task.owner) || '—'} | ${esc(task.note) || '—'} | ${task.updatedAt} (${task.updatedBy}) |`)
    }
    lines.push('')
    lines.push(`统计：${PROGRESS_STATUSES.map((status) => `${status}=${counts[status] || 0}`).join('，')}`)
    lines.push('')
  }
  const text = lines.join('\n')
  const target = join(dir, 'PROGRESS.md')
  const tmp = join(dir, `.PROGRESS.md.tmp-${process.pid}-${randomBytes(3).toString('hex')}`)
  try {
    await writeFile(tmp, text, 'utf8')
    await rename(tmp, target)
  } catch {
    try {
      await rm(tmp, { force: true })
    } catch {
      /* best effort */
    }
    try {
      await writeFile(target, text, 'utf8')
    } catch {
      /* the progress log is authoritative; PROGRESS.md is only a convenience */
    }
  }
}

export function formatChatMessages(messages, defaultChannel = CHAT_DEFAULT_CHANNEL) {
  if (!messages.length) return '(no messages)'
  return messages
    .map((m) => `[${m.id}] ${m.ts} ${m.from}${m.channel && m.channel !== defaultChannel ? ` #${m.channel}` : ''}: ${m.text}${m.reply_to ? `  (reply_to ${m.reply_to})` : ''}`)
    .join('\n')
}

export function formatTaskLine(task) {
  const icon = PROGRESS_ICONS[task.status] || '⬜'
  return `${icon} [${task.task}] ${task.status} · #${task.channel} · owner=${task.owner || '-'} · ${task.title || '(no title)'} · ${task.note || ''} · ${task.updatedAt} by ${task.updatedBy}`
}

/**
 * Bounded read model for the panel and tools: every known channel (declared +
 * observed), the selected channel's latest messages and folded tasks.
 */
export async function readChatBusSnapshot(dir, options = {}) {
  const limit = Math.max(1, Math.min(200, Number(options.limit) || 50))
  if (!dir) return { available: false, error: 'chat_bus_unavailable', channels: [], messages: [], tasks: [], members: [], selected: '' }
  let exists = false
  try {
    exists = (await stat(dir)).isDirectory()
  } catch {
    exists = false
  }
  if (!exists) {
    return { available: false, error: 'chat_bus_missing', directory: dir, channels: [], messages: [], tasks: [], members: [], selected: '' }
  }

  const [messages, events, registry, members] = await Promise.all([
    readChatMessages(dir),
    readProgressEvents(dir),
    readChannelRegistry(dir),
    readChatMembers(dir)
  ])
  const folded = foldProgressEvents(events)
  const channelMap = new Map()
  const ensure = (name) => {
    let entry = channelMap.get(name)
    if (!entry) {
      entry = { channel: name, title: '', note: '', messages: 0, tasks: 0, lastTs: '' }
      channelMap.set(name, entry)
    }
    return entry
  }
  for (const entry of registry) {
    const slot = ensure(entry.channel)
    if (entry.title) slot.title = entry.title
    if (entry.note) slot.note = entry.note
  }
  for (const message of messages) {
    const slot = ensure(message.channel)
    slot.messages += 1
    if (message.ts > slot.lastTs) slot.lastTs = message.ts
  }
  for (const [channel, tasks] of folded) {
    const slot = ensure(channel)
    slot.tasks = tasks.size
    for (const task of tasks.values()) {
      if (task.updatedAt && task.updatedAt > slot.lastTs) slot.lastTs = task.updatedAt
    }
  }
  const defaultChannel = normalizeChannel(options.defaultChannel || CHAT_DEFAULT_CHANNEL)
  ensure(defaultChannel)
  const requested = typeof options.channel === 'string' ? options.channel.trim() : ''
  if (requested) ensure(normalizeChannel(requested))
  const channels = [...channelMap.values()].sort((a, b) => (b.messages + b.tasks) - (a.messages + a.tasks) || a.channel.localeCompare(b.channel))
  const selected = requested ? normalizeChannel(requested) : defaultChannel
  const channelMessages = messages.filter((message) => message.channel === selected)
  const shown = channelMessages.slice(-limit).map((message) => ({ ...message, text: clip(message.text, MAX_MESSAGE_PREVIEW) }))
  const taskMap = folded.get(selected) || new Map()
  const tasks = [...taskMap.values()]
    .sort((a, b) => (a.status === 'done') - (b.status === 'done') || a.task.localeCompare(b.task))
    .map((task) => ({
      task: task.task,
      title: task.title,
      status: task.status,
      owner: task.owner,
      note: clip(task.note, MAX_TASK_NOTE_PREVIEW),
      updatedAt: task.updatedAt,
      updatedBy: task.updatedBy
    }))

  return {
    available: true,
    directory: dir,
    defaultChannel,
    selected,
    channels,
    members,
    messages: shown,
    messageTotal: channelMessages.length,
    tasks
  }
}
