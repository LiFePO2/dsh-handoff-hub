/**
 * Plugin configuration. The bundle ships no `Config` schema so the entry file
 * stays import-free; `normalizeConfig` applies the same defaults and bounds
 * here, which keeps the plugin loadable by plain Node in tests.
 */

export const DEFAULTS = Object.freeze({
  /** Room directory: absolute, or relative to the calling session's workspace. */
  directory: 'work/handoff',
  /**
   * Optional named rooms. Each entry is `{ id, directory, title? }`; a session
   * binds itself to one room when it calls handoff_join with that `group`.
   * When empty the plugin exposes a single implicit group `default` whose
   * directory is `directory`, so existing profiles keep working unchanged.
   */
  groups: Object.freeze([]),
  /** Group used when a caller is not bound to any room yet. */
  defaultGroup: 'default',
  /** Delivered reminder language: 'zh' or 'en'. */
  promptLanguage: 'zh',
  /** Delay before a reminder fires, in seconds (Schedule requires >= 1). */
  nudgeDelaySeconds: 1,
  /** Hard cap on recipients per nudge. */
  maxRecipients: 16,
  /** Hard cap on a handoff document written through handoff_join. */
  maxDocBytes: 262144,
  /** Delete this plugin's ended Schedule tasks before creating new ones. Off by
   * default: the Schedule service injects a no-op `[SCHEDULE CHANGE]` notice into
   * every involved live session when a task is deleted. */
  cleanupEndedTasks: false,
  /** Optional directory watcher that nudges registered sessions after changes. */
  autoRemind: Object.freeze({
    enabled: false,
    debounceSeconds: 30,
    pollSeconds: 10,
    mergeSeconds: 60,
    /** Replay changes recorded in watcher-state after a restart instead of
     * silently treating the current directory as the new baseline. */
    catchUp: true
  }),
  /** Minimum minutes between two automatic reminders to one session. */
  autoNudgeCooldownMinutes: 10,
  /** Maximum automatic reminders per session in a rolling 24h window. */
  autoNudgeDailyCap: 24,
  /** Silence auto reminders after this many deliveries with no own-doc update. */
  autoNudgeSilenceAfter: 2,
  /** Merge a new reminder into any unsent handoff reminder for the same target
   * instead of creating a second task (automatic and manual reminders share the
   * queue; this is what keeps two or three messages from piling up). */
  mergePendingReminders: true,
  /** Retry this plugin's own Schedule tasks that are overdue with no receipt. */
  autoNudgeRetry: Object.freeze({
    enabled: true,
    maxAttempts: 3,
    graceSeconds: 120,
    cooldownSeconds: 600
  }),
  /** Optional chat-bus room view/tools (absorbed from the standalone chat-bus MCP server). */
  chatBus: Object.freeze({
    enabled: true,
    /** Chat-bus data directory: absolute, or relative to the calling workspace. */
    directory: 'work/chat-bus',
    /** Identity stamped as `from` on native chat_post / progress_update calls. */
    agent: 'dsh',
    /** Channel used when a chat tool call omits `channel`. */
    defaultChannel: 'general',
    /**
     * Optional manual wake: GPT/Codex `chat_wake` (or chat_post wake:true) appends
     * wake.jsonl, this Host polls it and sends a Schedule reminder to subscribed
     * DSH sessions. Disabled by default; needs an absolute chatBus.directory.
     */
    wake: Object.freeze({
      enabled: false,
      pollSeconds: 5,
      cooldownSeconds: 60,
      delaySeconds: 1
    })
  })
})

const LIMITS = Object.freeze({
  delay: Object.freeze({ min: 1, max: 60 }),
  recipients: Object.freeze({ min: 1, max: 32 }),
  docBytes: Object.freeze({ min: 1024, max: 4 * 1024 * 1024 })
})

/**
 * @param {unknown} raw row config from the profile patch
 * @returns {typeof DEFAULTS}
 */
export function normalizeConfig(raw) {
  const out = { ...DEFAULTS }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out

  if (typeof raw.directory === 'string' && raw.directory.trim()) {
    out.directory = raw.directory.trim()
  }

  const groups = normalizeGroups(raw.groups, out.directory)
  if (groups.length > 0) out.groups = groups
  const requestedDefault = typeof raw.defaultGroup === 'string' ? raw.defaultGroup.trim() : ''
  out.defaultGroup = requestedDefault || (out.groups.length > 0 ? out.groups[0].id : 'default')
  if (out.groups.length > 0 && !out.groups.some((group) => group.id === out.defaultGroup)) {
    out.defaultGroup = out.groups[0].id
  }
  if (raw.promptLanguage === 'en' || raw.promptLanguage === 'zh') {
    out.promptLanguage = raw.promptLanguage
  }

  const delay = Number(raw.nudgeDelaySeconds)
  if (Number.isSafeInteger(delay) && delay >= LIMITS.delay.min && delay <= LIMITS.delay.max) {
    out.nudgeDelaySeconds = delay
  }

  const recipients = Number(raw.maxRecipients)
  if (Number.isSafeInteger(recipients) && recipients >= LIMITS.recipients.min && recipients <= LIMITS.recipients.max) {
    out.maxRecipients = recipients
  }

  const docBytes = Number(raw.maxDocBytes)
  if (Number.isSafeInteger(docBytes) && docBytes >= LIMITS.docBytes.min && docBytes <= LIMITS.docBytes.max) {
    out.maxDocBytes = docBytes
  }

  if (typeof raw.cleanupEndedTasks === 'boolean') {
    out.cleanupEndedTasks = raw.cleanupEndedTasks
  }

  out.autoRemind = { ...DEFAULTS.autoRemind }
  const auto = raw.autoRemind
  if (auto !== null && typeof auto === 'object' && !Array.isArray(auto)) {
    if (auto.enabled === true || auto.enabled === false) out.autoRemind.enabled = auto.enabled
    const debounce = Number(auto.debounceSeconds)
    if (Number.isSafeInteger(debounce) && debounce >= 1 && debounce <= 600) {
      out.autoRemind.debounceSeconds = debounce
    }
    const poll = Number(auto.pollSeconds)
    if (Number.isSafeInteger(poll) && poll >= 1 && poll <= 120) {
      out.autoRemind.pollSeconds = poll
    }
    const merge = Number(auto.mergeSeconds)
    if (Number.isSafeInteger(merge) && merge >= 0 && merge <= 600) {
      out.autoRemind.mergeSeconds = merge
    }
    if (auto.catchUp === true || auto.catchUp === false) out.autoRemind.catchUp = auto.catchUp
  }

  const cooldown = Number(raw.autoNudgeCooldownMinutes)
  if (Number.isSafeInteger(cooldown) && cooldown >= 0 && cooldown <= 120) {
    out.autoNudgeCooldownMinutes = cooldown
  }
  const cap = Number(raw.autoNudgeDailyCap)
  if (Number.isSafeInteger(cap) && cap >= 4 && cap <= 96) {
    out.autoNudgeDailyCap = cap
  }
  const silenceAfter = Number(raw.autoNudgeSilenceAfter)
  if (Number.isSafeInteger(silenceAfter) && silenceAfter >= 0 && silenceAfter <= 10) {
    out.autoNudgeSilenceAfter = silenceAfter
  }

  if (typeof raw.mergePendingReminders === 'boolean') out.mergePendingReminders = raw.mergePendingReminders

  out.autoNudgeRetry = { ...DEFAULTS.autoNudgeRetry }
  const retry = raw.autoNudgeRetry
  if (retry !== null && typeof retry === 'object' && !Array.isArray(retry)) {
    if (retry.enabled === true || retry.enabled === false) out.autoNudgeRetry.enabled = retry.enabled
    for (const [field, min, max] of [
      ['maxAttempts', 1, 10],
      ['graceSeconds', 0, 3600],
      ['cooldownSeconds', 30, 86400]
    ]) {
      const value = Number(retry[field])
      if (Number.isSafeInteger(value) && value >= min && value <= max) out.autoNudgeRetry[field] = value
    }
  }

  out.chatBus = { ...DEFAULTS.chatBus, wake: { ...DEFAULTS.chatBus.wake } }
  const chatBus = raw.chatBus
  if (chatBus !== null && typeof chatBus === 'object' && !Array.isArray(chatBus)) {
    if (chatBus.enabled === true || chatBus.enabled === false) out.chatBus.enabled = chatBus.enabled
    if (typeof chatBus.directory === 'string' && chatBus.directory.trim()) out.chatBus.directory = chatBus.directory.trim()
    if (typeof chatBus.agent === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/.test(chatBus.agent.trim())) out.chatBus.agent = chatBus.agent.trim()
    if (typeof chatBus.defaultChannel === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/.test(chatBus.defaultChannel.trim())) {
      out.chatBus.defaultChannel = chatBus.defaultChannel.trim()
    }
    const wake = chatBus.wake
    if (wake !== null && typeof wake === 'object' && !Array.isArray(wake)) {
      if (wake.enabled === true || wake.enabled === false) out.chatBus.wake.enabled = wake.enabled
      for (const [field, min, max] of [
        ['pollSeconds', 1, 120],
        ['cooldownSeconds', 0, 3600],
        ['delaySeconds', 1, 60]
      ]) {
        const value = Number(wake[field])
        if (Number.isSafeInteger(value) && value >= min && value <= max) out.chatBus.wake[field] = value
      }
    }
  }

  return out
}

const GROUP_ID = /^[a-z][a-z0-9_-]{0,31}$/

/**
 * Normalize the optional `groups` field into `[{ id, directory, title }]`.
 * Accepts an array of entries or a map of `id -> directory`. Invalid entries
 * are dropped; an empty result keeps the legacy single-room behavior.
 */
export function normalizeGroups(raw, fallbackDirectory) {
  const entries = []
  const push = (id, directory, title) => {
    if (typeof id !== 'string' || !GROUP_ID.test(id)) return
    if (typeof directory !== 'string' || !directory.trim()) return
    if (entries.some((entry) => entry.id === id)) return
    const group = { id, directory: directory.trim() }
    if (typeof title === 'string' && title.trim()) group.title = title.trim().slice(0, 64)
    entries.push(group)
  }
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
      push(item.id, item.directory, item.title)
    }
  } else if (raw !== null && typeof raw === 'object') {
    for (const [id, value] of Object.entries(raw)) {
      if (typeof value === 'string') push(id, value)
      else if (value !== null && typeof value === 'object' && !Array.isArray(value)) push(id, value.directory, value.title)
    }
  }
  return entries.slice(0, 8)
}

/** Every room this profile exposes, with the implicit legacy group when unset. */
export function roomGroups(config) {
  const groups = Array.isArray(config?.groups) ? config.groups : []
  if (groups.length > 0) return groups
  return [{ id: 'default', directory: config?.directory ?? DEFAULTS.directory }]
}

/** Look up one room group; an unknown id falls back to the requested default. */
export function groupById(config, id) {
  const groups = roomGroups(config)
  const wanted = typeof id === 'string' ? id.trim() : ''
  if (wanted) {
    const found = groups.find((group) => group.id === wanted)
    if (!found) {
      const error = new Error(`unknown handoff group "${wanted}" (available: ${groups.map((group) => group.id).join(', ')})`)
      error.code = 'unknown_group'
      error.groups = groups.map((group) => group.id)
      throw error
    }
    return found
  }
  const fallback = config?.defaultGroup
  return groups.find((group) => group.id === fallback) ?? groups[0]
}

/** The group a normalized config uses when the caller has no recorded binding. */
export function defaultGroup(config) {
  return groupById(config, config?.defaultGroup ?? '')
}
