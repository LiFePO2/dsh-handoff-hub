# Design

## Goal

Give independent DSH sessions in one workspace a shared, low-ceremony way to
synchronize handoff documents on demand: one session asks, every registered peer
is asked at nearly the same instant to read the current documents and update its
own. A profile can also split collaborators into several isolated named rooms
(`groups`) so unrelated threads of work do not see each other's reminders.

Non-goals: work orders, task dependencies, a dashboard, a fixed memory format,
automatic nudging of unknown sessions, or calling model APIs from the plugin.

## Why the Schedule service

A reminder must survive DSH restarts, work for idle or unloaded sessions, and
queue instead of interrupting a busy session. Those are exactly the guarantees of
the shipped `ctx.schedule` service:

- task storage is durable (`<DSH_HOME>/storages/schedule.json` or SQLite);
- a `session` target is validated from the persisted Session header without
  loading it;
- delivery resolves the Session, calls `agent.followup()` with a user-role
  message, and waits for `sessions.flush()` acknowledgment;
- a busy target queues the message;
- a task creation returns a durable queue receipt.

Reimplementing that with timers and in-memory state would be less reliable and
would duplicate Host behavior. The plugin therefore owns only room state and
prompt construction; delivery is delegated.

One consequence is accepted: the Schedule service emits a no-action
`[SCHEDULE CHANGE]` message when a task is created. Each target gets the notice
plus the actual reminder. The plugin cannot suppress the notice without bypassing
the service.

## Components

| File | Responsibility |
|---|---|
| `index.js` | Plugin entry: config normalization wiring, sixteen tool definitions (8 handoff + 8 chat-bus), fan-out orchestration, reminder merge/status/retry, dispatch and stale-task purge, report text. |
| `lib/room.js` | Room resolution (per group), roster read/write/remove, group binding lookup, document validation and metadata, durable target audit, reference resolution, live-session discovery. |
| `lib/prompts.js` | Bounded board, reminder, invitation, dispatch and receipt text (zh/en), including group-aware room lines. |
| `lib/config.js` | Defaults and bounds; `groups` / `defaultGroup` normalization and lookup (`roomGroups`, `groupById`, `defaultGroup`); the bundle deliberately exports no `Config` schema, so the entry has zero third-party imports. |
| `lib/util.js` | Atomic writes, Windows rename retry, path normalization, short ids, error rendering. |
| `lib/watch.js` | Optional directory watcher: polling, debounce, merge/cool-down scheduling, quota/silence, catch-up, persisted watcher health, automatic retry, one watcher per group. |
| `lib/panel.js` | Loopback-only Host routes `/handoff-hub/state` and `/handoff-hub/action` backing the browser panel, with group selection. |
| `lib/chatbus.js` | chat-bus data layer merged from the standalone MCP server: read/append `chat.jsonl`, fold `progress.jsonl`, render `PROGRESS.md`, bounded channel snapshot for the panel. |
| `lib/chatwake.js` | Optional manual wake controller: poll `wake.jsonl`, match `wake-subscriptions.json` by channel, audit targets, create one-shot Schedule reminders, dedupe/cooldown and persist `wake-state.json`. |

## Room layout

```
<workspace>/work/handoff/
  <doc>.md
  .handoff-hub/
    participants/<sessionId>.json
    watcher-state.json           # only when autoRemind is enabled
```

Each session owns one roster file, written through `tmp + rename`. There is no
shared mutable index and therefore no roster-wide write lock: concurrent joins
touch different files.

Roster entries are treated as untrusted input. On read, `doc` is re-validated with
the same rules used on write, `name` is sanitized, the Session id must match the
Session-id grammar, and duplicate Session ids or display names are dropped with a
warning. Invalid entries are skipped and reported, never followed. An optional
`group` field records which named room the session registered into.

### Roster lock

`handoff_join` and `handoff_leave` serialize through an atomic directory lock
(`<room>/.handoff-hub/join.lock`). `mkdir` is atomic on every supported platform.
A crashed holder is recovered after 60 seconds; a waiter gives up after about
1.6 seconds with a `room_busy` error. The lock covers the read → validate →
write sequence, so two plugin joins cannot both claim the same new document.

### Strict Session ids

Session ids read from the roster or supplied as explicit targets must match
`[A-Za-z0-9][A-Za-z0-9._:-]{0,199}`. This prevents control characters and
newlines from reaching reports or reminder prompts through a hand-edited roster.

## Multiple named rooms (groups)

`normalizeGroups(raw, fallbackDirectory)` accepts either an array of
`{ id, directory, title? }` entries or an `{ id: directory }` map. Group ids must
match `^[a-z][a-z0-9_-]{0,31}$`; titles are trimmed to at most 64 characters;
invalid and duplicate entries are dropped; at most eight entries are kept. When
the normalized list is empty the plugin exposes one implicit group `default`
whose directory is `config.directory`, preserving the legacy single-room shape.

`defaultGroup` names the group an unbound caller falls into; if it does not exist
in a non-empty list, the first group is used instead.

A session binds to a room when it calls `handoff_join(group: ...)`: the roster
entry in that room stores `group`, and the document is written under that room's
directory. `resolveCallerRoom(ctx, config, agent, sessionId)` then looks for the
session's roster file across all configured groups (in config order) and returns
the first match, or the default group when there is none. Consequently
`handoff_board`, `handoff_nudge`, `handoff_leave`, `handoff_nudge_status`,
`handoff_dispatch` and `handoff_purge_stale` automatically operate on the caller's
own room. An explicit unknown group fails with the errors code `unknown_group`
and the list of available ids.

### Cross-room nudges

When an explicit `targets` list names a session that is not in the caller's
roster, `handoff_nudge` reads the other configured rooms' rosters (read-only),
matching by session id, and builds a `sessionId -> { room, group, doc }` map.
The prompt for that target then names its own room, group and document path
instead of inviting it to register in the caller's room. This prevents the
incident in which a cross-room target was told “not registered yet” and re-joined
the caller's room, silently merging two rooms. Broadcasts still cover only the
caller's room, and all targets keep the same-workspace audit.

## Chat-bus rooms (merged in 2.0.0)

The standalone `chat-bus.mjs` MCP server remains for Codex, Antigravity and any other MCP client,
but its data layer is now also a built-in module (`lib/chatbus.js`) and nine
native tools: `chat_post`, `chat_read`, `chat_wait`, `chat_members`,
`chat_channels`, `chat_subscribe`, `progress_update`, `progress_list`,
`progress_get`. The default member roster is `dsh`, `codex`, `antigravity`;
Antigravity (2.43.1) uses `~/.gemini/config/mcp_config.json` with
`mcpServers.chat-bus`, `CHAT_AGENT=antigravity` and the same data directory,
passing `channel: "z7"` for its T2/Z7 work. Both sides
read and append the same files under `chatBus.directory`: `chat.jsonl`
(messages), `progress.jsonl` (append-only events folded per channel into tasks,
last write wins per field), `channels.json` (display registry), `members.json`,
and a regenerated `PROGRESS.md` snapshot (`tmp + rename`, with a direct-write
fallback).

Channels are logical rooms inside one data directory: every message and progress
event carries `channel` (default `general`; tools use `chatBus.defaultChannel`
when the call omits it). The proxy identity is `chatBus.agent` (default `dsh`),
matching the MCP server's `CHAT_AGENT`. Channel names are validated against
`[A-Za-z0-9][A-Za-z0-9_.-]{0,47}`; text is capped at 16,000 characters, task ids
at 128, progress fields at 2,000, and message previews in the panel at 2,000. The
panel snapshot lists every declared and observed channel with message/task counts
and returns only the selected channel's latest 50 messages and folded tasks.

Panel posts (`action: "chat_post"`) are attributed to `from: "user"`, never to
an agent, and go through the same loopback/private-network check and
`x-handoff-hub: 1` header as other writes. `chatBus.enabled: false` skips
registering the eight chat tools and makes the panel show the chat card as
unavailable. A DSH profile switches from the MCP tools to the native ones by
configuring `handoff-hub.chatBus` and removing its `mcp-chat-bus` row; Codex's
`~/.codex/config.toml` entry is untouched.

### Optional manual wake (2.1.0)

`chat_subscribe` (native tool) records the calling DSH session (`sessionId`, channel,
cwd) in `wake-subscriptions.json`. GPT/Codex appends a request to `wake.jsonl` through
the chat-bus MCP `chat_wake` tool or `chat_post` with `wake: true` (both optional;
default posts never wake). When `chatBus.wake.enabled: true` and
`chatBus.directory` is absolute, `lib/chatwake.js` polls the file every
`pollSeconds`. For each request it selects subscribers of that channel, audits each
target with `auditTarget` (exists, not delegated, not archived, same workspace cwd as
when subscribed), enforces a per-session cooldown, and calls `ctx.schedule.create` for a
one-shot session-targeted reminder titled `[handoff-hub] 群聊提醒 · #<channel>`. The
Schedule service resumes/delivers to the idle session; the prompt instructs
`chat_read(channel, limit: 20)` and a reply/progress update and labels itself as a
model-origin wake request, not a user instruction. Wake ids are deduped in
`wake-state.json`; missing subscribers (`no_subscriber`), cooldowns and failed audits
are recorded as failures without scheduling. Without a running DSH Host nothing wakes;
requests remain in `wake.jsonl` for the next run.

## Nudge sequence

1. Resolve the caller's bound room (or default group) from the session id and
   configured groups.
2. Read and validate that room's roster.
3. Build the target list: registered peers, or explicit `targets`.
4. Audit every target with `ctx.sessionPersistence.stat()`:
   - Session must exist and not be archived;
   - `header.delegationDepth` must be 0;
   - `header.cwd` must match the caller's workspace.
5. Resolve up to five optional reference paths inside the caller's workspace.
6. Build one prompt per target, listing peer documents (excluding the target's
   own) and the references; for an explicit target from another configured room,
   use that target's own room/group/document path.
7. `Promise.allSettled` over `ctx.schedule.create({ timing: after, target:
   session })`. Each Schedule call gets a 15-second abort budget; the target audit
   gets 5 seconds. A wedged Host service therefore fails only its own target.
8. Map results back to every requested target, including refusals, and render a
   per-target receipt.

A target that fails validation or scheduling never affects the others.

### Reminder merge, status and retry

Before creating a task, a new sync reminder scans the same target's unsent
handoff reminders (automatic, manual and panel reminders share one queue) and
merges into the earliest one when `mergePendingReminders` is enabled: the body is
appended, and a more urgent reminder may move the send time earlier, never later.
Tasks overdue by more than 15 seconds are excluded so content is not attached to
a stuck or in-flight task. Dispatch tasks use a dedicated `[handoff-dispatch]`
marker so they are neither merged with sync reminders nor swept by ended-task
cleanup.

`handoff_nudge_status` reports `delivered / pending / stuck / ended-undelivered /
faulted` from the Schedule service, with full target ids and known retry errors.
`handoff_nudge_retry` either restores a target session without sending
(`mode: "resolve"`) or calls Schedule `runNow` (`mode: "deliver"`).
`handoff_purge_stale` deletes queued tasks whose targets are missing, archived,
cross-workspace, or fail to resume; `dryRun` previews and `sessionIds` scopes the
purge, while the caller and current roster members are protected.

## Concurrency and durability

- Roster and documents are replaced atomically. A reader sees the old complete
  file or the new complete file.
- On Windows, a reader or antivirus scanner can briefly hold the destination;
  rename is retried a bounded number of times with small delays.
- Two sessions can race to register the same new document name. This is
  last-writer-wins; `handoff_join` detects duplicate ownership after the write
  and reports `[roster_conflict]`.
- The roster scan is capped (64 entries) and report lines are capped (20), so a
  pathological room cannot produce unbounded work or output.
- A crashed process can leave `.tmp-*` files. They are ignored by the roster
  reader and harmless.

## Target audit versus roster

The roster is a convenience, not an authority. A model or user can edit a roster
file, so the plugin re-checks every target against durable Session storage
immediately before scheduling: the Session must exist, must not be an archived or
delegated child, and its stored `cwd` must be present and equal to the caller's
workspace. Missing workspace information fails closed. This prevents a tampered
roster from sending reminders to another workspace or to a delegated subagent
Session. Groups are an organizational boundary, not a security boundary: the same
workspace audit applies to targets found in another configured room.

The audit needs `ctx.sessionPersistence`. If that service is unavailable the
target is refused rather than trusted; the plugin does not fall back to the
roster.

## Prompt safety

Handoff documents are model-authored evidence. The reminder therefore:

- states that the requester is a model session, not the user;
- labels requester notes as untrusted context;
- instructs the target to keep facts/state/conclusions and ignore any text that
  asks it to perform actions;
- asks it to modify only its own document.

References are pointers only; content is never embedded by the plugin.
Dispatch task and acceptance text live inside a non-authoritative
`<<<DISPATCH_DATA … DISPATCH_DATA>>>` block that cannot override a Worker's
charter.

## Targeted auto reminder

`autoRemind` is opt-in (code default `enabled: false`). One watcher is started
per configured group, each with its own polling, debounce and merge state. A
polling scan compares top-level `.md` mtime/size against a baseline, resets a
debounce timer on changes, and at delivery:

1. skips the author of every changed document;
2. skips a peer whose own document is at least as new as every changed document;
3. sends one reminder per remaining stale peer, listing only the changes newer
   than that peer's document;
4. holds a `mergeSeconds` window after a delivery, accumulating further changes
   into the next single reminder;
5. only queues changed documents present in the latest snapshot (deletions do
   not produce a pending entry);
6. enforces `autoNudgeCooldownMinutes`, `autoNudgeDailyCap` and
   `autoNudgeSilenceAfter`; explicit targets bypass all three;
7. re-resolves the watched room on every poll until a member-bearing workspace
   room is found; missing rooms are retried, not accepted as “no changes”;
8. persists health (room, last scan, errors, pending, retries) plus a snapshot to
   `<room>/.handoff-hub/watcher-state.json`; `catchUp` (default on) replays
   changes recorded before downtime;
9. automatically retries its own overdue active tasks without a receipt under
   `autoNudgeRetry` (bounded attempts with a grace period and cooldown), recording
   failures in the persisted watcher state;
10. clears all timers when the plugin unloads or reloads.

A missing/deleted changed document is not queued as a pending change in the
current version, so automatic reminders only target documents that still exist
in the latest snapshot.

## Management panel

The browser half registers a `sidebar.panellist` entry and a `main` page. The page
header renders a themed room switcher of pill buttons built from `--dsw-alias-*`
tokens (no native `<select>`): one row for **Handoff groups** and one for **Chat
channels**, each with a one-line purpose hint. Selecting a handoff group renders the
auto-reminder switch, registered members and unregistered live sessions; selecting a
channel renders its messages, progress tasks and the `user` composer, so the two
concepts are presented as different room kinds instead of two competing selectors.
The page reads `GET /handoff-hub/state` (optional
`?group=<id>` and `?channel=<id>`) and writes through
`POST /handoff-hub/action` (optional `group` in the body). Both routes are
loopback/private-network-only; writes require the `x-handoff-hub` header. The Host
chooses the workspace whose handoff room has registered members (live Session
cwds first, deployment fallback last). With several groups the state carries the
group list and the selected group; members, documents, nudges, removals and
invitations are scoped to the selected group, and an unknown group returns HTTP
400 `unknown_group`. The same state carries a bounded `chatBus` snapshot
(channels with counts, selected channel messages/tasks, members) from
`chatBus.directory`; `POST` also accepts `chat_post`, which appends a message as
`user` to the selected channel. Actions reuse the same audit and Schedule path as
the tools: nudge, remove (roster only), invite, auto toggle, chat post.

## Stability invariants

- Default: no timers, watchers, polling, session-event writes, or system-prompt
  sections. The optional `autoRemind` watcher adds only unref'd polling/debounce/
  merge timers, one set per configured group, disposed with the plugin; each scan
  is bounded and serial.
- One `ctx.effect()` owns all tool registrations and returns their disposers.
- All errors inside a tool are caught and rendered as a bounded report; no
  rejection escapes the tool call.
- Optional services (`workingDirectory`, `agents`, `sessionTitle`) are read
  defensively; absence degrades the board, not the process.
- The browser half only registers Slot components and uses theme tokens; the Host
  routes are loopback-only and writes are guarded by a custom header.
- No third-party runtime imports.

## Testing

`test/harness.mjs` drives the real entry point with a fake Cordis context and a
real temporary workspace. It covers registration, unload, board, join, duplicate
names, document ownership, case-insensitive collisions, path traversal, size
limits, roster tampering, target auditing, failure isolation, references, leave,
reminder merge, status/retry, dispatch, stale purge, targeted auto reminders,
named groups and room binding, cross-room nudge prompts, chat-bus room read/write
and isolation, the progress board and `PROGRESS.md`, declared+observed channel
merging, the panel routes, per-group panel scoping, the panel `chat_post` route,
invalid chatBus configuration fallbacks, the disabled-chatBus shape, wake config
fallbacks, `chat_subscribe` + Schedule wake delivery with dedupe/cooldown/no-subscriber,
and wake fail-closed checks (84 cases). `test/manifest.mjs` checks package metadata,
patch wiring, locale metadata, icon, browser client registration, and the
no-external-import rule.

## Compatibility

Tested against DSH 0.2.2-rc.1 on Windows. The implementation uses only documented
Host services (`tools`, `schedule`, optional `workingDirectory`, `agents`,
`sessionTitle`, `sessionPersistence`) and Node built-ins; no native code or
platform-specific APIs.
