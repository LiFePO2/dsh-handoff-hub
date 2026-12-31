# Handoff Hub

[![test](https://github.com/LiFePO2/dsh-handoff-hub/actions/workflows/test.yml/badge.svg)](https://github.com/LiFePO2/dsh-handoff-hub/actions/workflows/test.yml)

**Simultaneous handoff-document sync for independent DeepSeek Harness sessions.**

> Unofficial community plugin. Not affiliated with or endorsed by DeepSeek.

## Project attribution

- **Code work / implementation:** `deepseek-v4.1-flash` (DeepSeek Harness lead
  agent, opencode provider route), 2026-11-10.
- **Initial stability review:** `deepseek-v4.1-flash` (a separate same-model
  subagent with a fresh context).
- **Independent release review:** `gpt-6.1-sol` through the Codex subagent
  (`subagent_codex`, reasoning effort `ultra`).
- **Product direction, environment and acceptance:** the repository owner.
- **1.3.0 multi-room documentation, release and maintenance handover:** DeepSeek
  Harness maintenance session, 2026-12-28.

Model names identify the tooling used for this release. A review is advisory and
does not imply endorsement by any model provider. See [CREDITS.md](CREDITS.md).

When several model sessions work in one workspace, each tends to write a handoff
document — and then nobody reads the others' latest version. Handoff Hub gives
those sessions a tiny shared room and a single durable operation that asks every
peer, at the same time, to read the current handoff documents and update its own.

It is deliberately **not** a workflow engine, task tracker, dashboard, or memory
system. It coordinates the handoff files you already keep, in whatever format
you already use.

## What it does

- `handoff_board` — index the caller's handoff room and group: registered peers,
  each document's absolute path, size and timestamp, plus live unregistered
  sessions with titles; also shows auto-reminder quota, watcher health and
  unconfirmed reminders.
- `handoff_join` — register this session under a display name and atomically write
  (or point at) its handoff document. The optional `group` picks which room to
  register into (default `defaultGroup`); the binding is stored in the roster
  entry.
- `handoff_nudge` — create **one durable one-shot Schedule task per target** so
  every peer receives a user message asking it to read the peer documents,
  update its own, and re-register. Optional extra reference documents (for
  example a usage guide) are listed for every target; `delaySeconds` 1–60,
  `includeSelf: true` includes the caller. Explicit `targets` accept a full
  session id, a registered display name or a unique suffix and are re-audited
  against durable Session storage (exists, not a delegated subagent, not archived,
  same workspace). Explicit targets may live in another configured room (see
  below).
- `handoff_nudge_status` — read delivery state of this plugin's queued reminders
  and dispatches (`delivered / pending / stuck / ended-undelivered / faulted`)
  with full target session id, overdue time and known retry errors.
- `handoff_nudge_retry` — retry one stuck task. `mode: "resolve"` only restores
  the target session and returns the underlying error (diagnosis);
  `mode: "deliver"` calls Schedule `runNow` (and may start a model turn on the
  target).
- `handoff_leave` — remove only this session's roster entry in its room. The
  handoff document is never deleted.
- `handoff_dispatch` — Router → Worker assignment: one durable Schedule task
  carrying the task, acceptance criteria and reference paths. The text is wrapped
  in a non-authoritative data block and marked `[handoff-dispatch]`, so it never
  merges with sync reminders. Rejects self-targets and control characters, bounds
  task/acceptance length, and reports `dispatched: false` unless the Schedule
  service returned a task id.
- `handoff_purge_stale` — delete queued tasks whose target can no longer receive
  them (missing, archived, cross-workspace, or present but failing to resume).
  `dryRun` previews; `sessionIds` purges explicit dead targets; the caller and
  current roster members are always protected.
- **Multiple named rooms (`groups`, 1.3.0)** — a profile can define isolated
  handoff rooms; a session binds one with `handoff_join(group: "...")`; see
  below.
- **Session-group panel** — a sidebar entry and full page for the selected room:
  members, documents, live status, single/all nudges, remove, invite an
  unregistered live session, toggle directory reminders, and switch room groups.
- **Targeted directory-change reminders** — an optional watcher that skips the
  changed document's author and only nudges peers whose own handoff document is
  stale; short bursts are merged into one reminder, with cooldown, daily cap,
  silence, automatic retry and persisted health state.

- **chat-bus rooms and progress board (merged in 2.0.0; Antigravity joined in 2.2.0)** — the shared DSH / Codex / Antigravity
  chat rooms and progress board now live inside Handoff Hub. Native tools `chat_post` /
  `chat_read` / `chat_wait` / `chat_members` / `chat_channels` / `progress_update` /
  `progress_list` / `progress_get` read and append the same `chat.jsonl`, `progress.jsonl`,
  `channels.json` and `members.json` files as the standalone `chat-bus.mjs` MCP server,
  under `chatBus.directory`; channels (`z7`, `z7-battery`, `proj-b`, …) stay isolated.
- **Chat panel** — a theme-aware room switcher (handoff groups row + chat channels row with purpose hints and message/task counts, pill buttons with no native select), the selected channel's latest 50 messages and progress tasks, and a composer that posts as `user`.
- **Antigravity support (2.2.0)** — Google Antigravity 2.43.1 joins the same chat-bus through its global MCP config `~/.gemini/config/mcp_config.json` (`mcpServers.chat-bus`, `CHAT_AGENT=antigravity`, shared data directory). The default member roster is `dsh`, `codex`, `antigravity`; Antigravity's current project is T2 and it should pass `channel: "z7"` for the Z7 room. Reload/restart Antigravity's MCP connection to activate.
- **Optional manual wake (2.1.0)** — GPT/Codex/Antigravity can manually wake a sleeping DSH session:
  call chat-bus MCP `chat_wake` (or `chat_post(..., wake: true)`) to append a request to
  `wake.jsonl`. After a DSH session subscribes with `chat_subscribe(channel)`, handoff-hub
  (`chatBus.wake.enabled: true`) polls the file and uses Schedule to send that session a
  reminder, resuming/delivering to the sleeping session. Ordinary `chat_post` does not wake
  anyone by default — waking is an explicit, optional manual action on the GPT side.

The plugin never calls a model API. It enqueues an ordinary user-role message
through DSH's shipped [`ctx.schedule`](https://github.com/deepseek-ai/deepseek-harness)
service; each target session then handles that message with its own model.

## Install

Requirements: DeepSeek Harness `>= 0.2.2-rc.1 < 0.3.0`, Node.js 22.19+ or 24+, and
a workspace containing the sessions to coordinate.

```bash
git clone https://github.com/LiFePO2/dsh-handoff-hub.git
```

Then install the local package as a DSH
bundle. Ask your DSH agent to run:

```text
plugin_manager install_bundle target=<absolute path to the cloned directory>
```

If the path contains spaces, quote it, for example
`target="D:\plugins\dsh-handoff-hub"`.

`plugin_manager` needs full-access approval. The bundle inserts one row named
`handoff-hub`; its eight tools appear for every agent after the row activates.
No restart is normally required for a new bundle, but a linked-package update is
only picked up after the row is reloaded or DSH restarts. The bundle's shipped
`cordis.patch.yml` keeps auto reminders off (`enabled: false`); the effective
value is whatever your profile config says.

The package is not on npm yet; a local directory install is the supported path.

> **Profile package-manager warning.** Installing any DSH bundle runs the
> profile's package manager. If you have manually patched packages under the
> profile's `node_modules` (for example a custom `@openai/codex` payload), back
> them up or pin them first. This plugin has no dependencies and does not touch
> them itself.

## Discover in DSH

This repository ships a format-1 plugin market index. In DSH, open
**Plugins → Discover → Add market index** and enter:

```text
https://raw.githubusercontent.com/LiFePO2/dsh-handoff-hub/main/market/index.json
```

The index pins this release to the commit that contains the plugin, so Discover
installs exactly the reviewed revision.

## Quick start

In each collaborating session (once):

```text
handoff_join
  name: "codex"
  doc: "2026-11-10-codex.md"
  content: "# Handoff: codex\n\n## Current state\n...\n"
```

For a non-default room, add `group` (see “Multiple named rooms” below):

```text
handoff_join
  name: "B2"
  group: "b2d"
  doc: "2026-12-28-b2.md"
  content: "# Handoff: B2\n..."
```

Then, from any session:

```text
handoff_board                      # who is here, where documents are, which group
handoff_nudge                      # ask every registered peer in this room to sync now
```

Nudge one explicit session (no registration required, still workspace-audited;
explicit targets may also be in another configured room):

```text
handoff_nudge
  targets: ["session-..."]
  note: "Please read the usage guide before continuing."
```

Share an extra document with every target:

```text
handoff_nudge
  references: ["work/handoff-hub/plugin/README.md"]
```

When a session is done:

```text
handoff_leave
```

## Multiple named rooms (1.3.0)

A profile can define several isolated handoff rooms. `groups` is profile-global
(one table for every workspace):

```yaml
groups:
  - id: default
    directory: 'work/handoff'
  - id: b2d
    title: 'B2 / D'
    directory: 'work/handoff-b2d'
  - id: ly
    title: 'LY'
    directory: 'E:\LAB\DS GPT\T3\work\handoff-ly'   # absolute path pinned to T3
defaultGroup: default
```

- Up to eight `groups` entries take effect; `id` must match
  `^[a-z][a-z0-9_-]{0,31}$`, `title` is at most 64 characters; an
  `{ id: directory }` map is also accepted. Invalid or duplicate entries are
  ignored.
- Without `groups` (or with an empty list) the legacy single-room shape is kept:
  one implicit `default` group using `directory`.
- A relative `directory` / `groups[].directory` resolves against the calling
  session's working directory; use an absolute path to pin a room to a specific
  workspace (like `ly` above).
- The first `handoff_join(group: "...")` binds the session to that room and
  records `group` in its roster entry; later `handoff_board`, `handoff_nudge`,
  `handoff_leave`, `handoff_nudge_status`, `handoff_dispatch` and
  `handoff_purge_stale` calls use that room. A session registers in one room
  only; the room is found as the first group (in config order) whose roster
  contains its sessionId, falling back to `defaultGroup`.
- An unknown group id fails with `unknown_group` and lists the available ids.
- Explicit-target nudges can reach sessions registered in **other configured
  rooms**: the plugin reads each room's roster (read-only) to locate the target
  and the delivered prompt names the target's own room, group and document path
  so it does not re-join the caller's room (which would silently merge two rooms).
  Broadcasts (`targets` omitted) still cover only the caller's room.
  Cross-workspace targets remain refused.
- Directory-change auto reminders start **one watcher per configured group**,
  each with its own debounce/merge/retry state; `handoff_board` reports the
  caller's group and all group ids, and the panel shows per-group watcher health.

## Session group panel

The package ships a browser half (`dsh.client`) that adds a **Sessions** entry to
the sidebar and a full management page. At the top of the page is a **room
switcher** made of theme-token pill buttons (no native `<select>`, so there is no
unthemed white popup): an upper row for **Handoff groups** and a lower row for
**Chat channels**, each with a one-line purpose hint. Selecting a handoff group
shows the handoff cards; selecting a channel shows the chat and progress cards.

- **Handoff groups (upper row)** — the selected group shows the auto-reminder
  switch (runtime-only; reload restores the configured value), registered members
  with **Nudge** / **Nudge all** / **Remove** (roster only; the document is kept),
  and unregistered live sessions with **Invite** (a Schedule invitation that names
  the selected group and never registers on the session's behalf).
- **Chat channels (lower row)** — every declared and observed channel (`general`,
  `z7`, `z7-battery`, `z7-nlog`, `proj-b`, …) with message/task counts
  (`14 msg · 1 task`); the selected channel shows its latest 50 messages (each
  preview capped at 2000 characters) and progress tasks, and a textarea posts as
  `user` (`POST /handoff-hub/action` with `action: "chat_post"`, behind the same
  `x-handoff-hub: 1` + loopback/private-network guard).

The page calls two loopback-only Host routes: `GET /handoff-hub/state` (optional
`?group=<id>` and `?channel=<id>`) and `POST /handoff-hub/action` (optional `group` in
the body). Writes require an `x-handoff-hub: 1` header; the plugin exposes no token and
never reads handoff document content for the page (chat messages are room data shown
only for the channel the user selects).

## Directory-change reminders (`autoRemind`)

The code default is off (`autoRemind.enabled: false`, `pollSeconds: 10`), and the
shipped `cordis.patch.yml` also ships it off. When enabled, it polls each room's
top-level `*.md` mtime/size:

1. one watcher runs per configured group; it debounces additions and
   modifications; deleted documents no longer enter the pending set (automatic
   reminders only target documents still present in the latest snapshot);
2. after `debounceSeconds` (default 30s) without a new change, it nudges only
   registered peers that are not the changed document's author and whose own
   document is older than (or missing relative to) the change — a peer already
   newer is considered synchronized;
3. the first automatic reminder is held for `mergeSeconds` (default 60s); if the
   target is in cooldown the task is scheduled for the end of the cooldown, new
   changes update the same task (title/body merged) without moving the send time
   and without queuing another task;
4. per session, automatic reminders respect `autoNudgeCooldownMinutes` (default
   10) and at most `autoNudgeDailyCap` (default 24) per rolling 24h; explicit
   `targets` reminders are not limited;
5. after `autoNudgeSilenceAfter` (default 2) consecutive automatic reminders with
   the session's own document still not updated, it goes silent until the
   document is updated or an explicit nudge arrives;
6. unregistered sessions are never targeted; no stale peer means no task;
7. each poll re-resolves the room (member-bearing workspace rooms first; errors
   are written and retried instead of permanently binding the default directory);
   startup takes the current directory as baseline, and `catchUp` (default on)
   replays changes recorded in the persisted snapshot across downtime;
8. watcher health (room, last scan/delivery, pending, last error, retries) is
   written atomically to `<room>/.handoff-hub/watcher-state.json` and shown in
   `handoff_board` and the panel; with multiple groups each group keeps its own;
9. overdue tasks without a receipt are retried automatically by `autoNudgeRetry`
   (bounded backoff, errors persisted), or manually with `handoff_nudge_status`
   and `handoff_nudge_retry`;
10. unloading or reloading the plugin clears every polling/debounce/merge timer
    and stops each group's watcher.

## Manual wake (chat-bus, 2.1.0)

GPT/Codex can manually wake an idle/sleeping DSH session when it actually needs it;
ordinary chat messages never wake anyone:

1. A DSH session subscribes first: `chat_subscribe(channel: "z7")` (`enabled: false`
   unsubscribes). Subscriptions live in `<chatBus.directory>/wake-subscriptions.json`
   (sessionId + channel + cwd at subscription time).
2. GPT/Codex calls chat-bus MCP `chat_wake(channel?, note?, since_id?)`, or
   `chat_post(..., wake: true)`, which appends a request to
   `<chatBus.directory>/wake.jsonl`. A normal `chat_post` without `wake` does not wake.
3. When `chatBus.wake.enabled: true` and `chatBus.directory` is absolute, handoff-hub polls
   `wake.jsonl` every `pollSeconds`: it audits every subscriber of the channel with
   `auditTarget` (exists, not delegated, not archived, same workspace as subscribed) and
   then calls `ctx.schedule.create` for a one-shot Schedule task titled
   `[handoff-hub] 群聊提醒 · #<channel>`. Schedule resumes/delivers to the sleeping
   session with a prompt to `chat_read(channel, limit: 20)` and reply or update the
   progress board; the prompt says it is a model-origin reminder, not a user instruction.
4. Each wake id is processed once; a per-session `cooldownSeconds` limit applies; no
   subscriber is recorded as `no_subscriber` and a failed target audit records a failure,
   both in `wake-state.json` without scheduling. If the DSH Host is not running, requests
   stay in `wake.jsonl` and are handled on the next run.

Config: `chatBus.wake.enabled` (default `false`), `pollSeconds` (5), `cooldownSeconds` (60),
`delaySeconds` (1).

## Delivery semantics

`handoff_nudge` creates a one-shot Schedule task per target with
`timing.kind = "after"` and `target.kind = "session"`:

1. Schedule validates the target Session without loading it, then persists the
   task.
2. At the occurrence, it resolves the target Agent (resuming the Session if
   needed) and calls `agent.followup()` with a user message.
3. A busy target queues the message; an idle target is woken.
4. Tasks survive DSH restarts. A delivery that is still queued after a restart
   is recovered by the Schedule service.

The tool returns a **queue receipt**, not proof of reading:

```text
[handoff-hub] Queued a handoff sync reminder to 3/3 sessions (about 1s delay).
- codex: queued · task schedule-... · fires 2026-11-10T08:31:42Z
- qwen: queued · task schedule-... · fires 2026-11-10T08:31:42Z
- stale-peer: failed · [session_not_found] target Session does not exist
```

Additional behavior worth knowing:

- Each target also receives a no-action `[SCHEDULE CHANGE]` notice that the
  Schedule service generates for a newly created task; the actual reminder is a
  second message.
- The reminder text is carried inside a JSON string by the Schedule framing, so
  line breaks appear as `\n` escapes in the raw message. Models read it fine.
- A reminder consumes one model turn per target; that is the intended cost of a
  nudge.
- **Merging** (`mergePendingReminders`, default on): a new reminder first looks
  for any unsent handoff reminder for the same target (automatic sync, manual
  nudge and panel reminders share the queue) and merges into the earliest one
  (appending body; a more urgent reminder may move the send time earlier);
  otherwise it creates a new task. Tasks overdue by more than 15s (possibly
  stuck/in flight) are not merged into. Dispatches (`[handoff-dispatch]`) never
  merge with sync reminders.
- **Status and retry**: `handoff_nudge_status` shows
  `delivered / pending / stuck / ended-undelivered / faulted` with overdue time
  and known retry errors for active tasks (or explicit task ids);
  `handoff_nudge_retry` retries a stuck task manually; `handoff_purge_stale`
  deletes tasks whose targets are gone (`dryRun` previews).

## Configuration

The bundle's patch carries defaults. To override them, add a matching row to
your profile's `cordis.patch.yml` (or edit the inserted row through your normal
profile configuration workflow):

```yaml
- id: handoff-hub
  name: 'dsh-handoff-hub'
  config:
    directory: 'work/handoff'   # absolute, or relative to each caller's cwd
    groups:                     # optional named rooms; empty = single default room
      - id: default
        directory: 'work/handoff'
      - id: b2d
        title: 'B2 / D'
        directory: 'work/handoff-b2d'
    defaultGroup: default       # group used before a session is bound
    promptLanguage: 'zh'        # zh | en
    nudgeDelaySeconds: 1        # 1..60
    maxRecipients: 16           # 1..32
    maxDocBytes: 262144         # 4 KiB..4 MiB
    cleanupEndedTasks: false    # opt-in, see below
    autoRemind:
      enabled: false            # opt-in directory watcher
      debounceSeconds: 30       # 1..600
      pollSeconds: 10           # 1..120
      mergeSeconds: 60          # 0..600; merge bursts
      catchUp: true             # replay downtime changes after restart
    chatBus:                    # chat-bus rooms/progress board (merged in 2.0.0)
      enabled: true
      directory: 'work/chat-bus'  # relative to caller cwd, or absolute for cross-workspace sharing
      agent: 'dsh'             # from identity stamped on native chat_post/progress_update
      defaultChannel: 'general' # channel used when a call omits channel
      wake:                    # optional manual wake (2.1.0; code default false; needs absolute directory)
        enabled: false         # poll wake.jsonl and wake subscribed DSH sessions via Schedule
        pollSeconds: 5         # 1..120
        cooldownSeconds: 60    # 0..3600; minimum gap between wakes to one session
        delaySeconds: 1        # 1..60; Schedule delay

    autoNudgeCooldownMinutes: 10   # 0..120, 0 disables cooldown
    autoNudgeDailyCap: 24          # 4..96
    autoNudgeSilenceAfter: 2       # 0 disables silence
    mergePendingReminders: true    # merge unsent reminders per target
    autoNudgeRetry:
      enabled: true
      maxAttempts: 3               # 1..10
      graceSeconds: 120            # 0..3600
      cooldownSeconds: 600         # 30..86400
```

| Field | Default | Meaning |
|---|---|---|
| `directory` | `work/handoff` | Default room directory. A relative path resolves against the calling session's workspace; an absolute path is used as-is. |
| `groups` | `[]` | Named rooms, up to eight effective entries: `[{ id, directory, title? }]`, or an `{ id: directory }` map. `id` matches `^[a-z][a-z0-9_-]{0,31}$`; `title` is at most 64 chars; invalid or duplicate entries are ignored. Empty keeps the single implicit `default` room. |
| `defaultGroup` | first group / `default` | Group used when a session has no recorded binding; falls back to the first configured group if the id does not exist. |
| `promptLanguage` | `zh` | Reminder text language: `zh` or `en`. |
| `nudgeDelaySeconds` | `1` | Reminder delivery delay, 1–60 seconds (Schedule requires `after_seconds >= 1`). |
| `maxRecipients` | `16` | Maximum targets per nudge, 1–32. |
| `maxDocBytes` | `262144` | Maximum size of a document written by `handoff_join` (4 KiB–4 MiB). |
| `cleanupEndedTasks` | `false` | Before a nudge, delete this plugin's ended tasks titled `[handoff-hub]` (at most 50 per call). Deleting makes the Schedule service inject a no-op `[SCHEDULE CHANGE]` notice into related live sessions, so it is off by default. |
| `autoRemind.enabled` | `false` | Directory-change auto reminder for each room. |
| `autoRemind.debounceSeconds` | `30` | Debounce window, 1–600 seconds; further changes restart the timer. |
| `autoRemind.pollSeconds` | `10` | Poll interval for top-level `.md` files, 1–120 seconds. |
| `autoRemind.mergeSeconds` | `60` | Hold/merge window for automatic reminders, 0–600 seconds; new changes update the same task without pushing its send time later. |
| `autoRemind.catchUp` | `true` | Replay changes recorded in the persisted snapshot after a restart. |
| `autoNudgeCooldownMinutes` | `10` | Minimum minutes between two automatic reminders to one session, 0–120 (0 disables). |
| `autoNudgeDailyCap` | `24` | Automatic reminders per session in a rolling 24h window, 4–96; explicit `targets` are not limited. |
| `autoNudgeSilenceAfter` | `2` | Silence after N consecutive automatic reminders without an own-document update, until the document is updated or explicitly nudged; 0 disables. |
| `mergePendingReminders` | `true` | Merge a new reminder into the earliest unsent handoff reminder for the same target; tasks overdue by more than 15s are excluded. |
| `autoNudgeRetry.enabled` | `true` | Automatically retry this plugin's overdue active tasks without a receipt. |
| `autoNudgeRetry.maxAttempts` | `3` | Automatic retries per task, 1–10. |
| `autoNudgeRetry.graceSeconds` | `120` | How late a task must be before it counts as stuck, 0–3600. |
| `autoNudgeRetry.cooldownSeconds` | `600` | Minimum gap between automatic retries, 30–86400. |
| `chatBus.enabled` | `true` | Register the native chat-bus tools and show chat channels in the panel; `false` leaves the 8 tools unregistered. |
| `chatBus.directory` | `work/chat-bus` | chat-bus data directory (`chat.jsonl` etc.). Relative paths follow the calling workspace; use an absolute path for cross-workspace sharing. |
| `chatBus.agent` | `dsh` | `from` identity stamped on native `chat_post` / `progress_update` (≤32 chars, `[A-Za-z0-9_.-]`). |
| `chatBus.defaultChannel` | `general` | Channel a tool call uses when it omits `channel`. |
| `chatBus.wake.enabled` | `false` | Poll `wake.jsonl` and wake subscribed DSH sessions through Schedule; requires an absolute `chatBus.directory`. |
| `chatBus.wake.pollSeconds` | `5` | Wake-request poll interval, 1–120 seconds. |
| `chatBus.wake.cooldownSeconds` | `60` | Minimum gap between two wakes of the same DSH session, 0–3600 seconds (0 disables). |
| `chatBus.wake.delaySeconds` | `1` | Schedule delay for the wake reminder, 1–60 seconds. |

`cleanupEndedTasks` deletes this plugin's ended tasks before a nudge, but the
Schedule service injects a no-op `[SCHEDULE CHANGE]` notice into every involved
live session when a task is deleted. It therefore defaults to off.

## Shared state on disk

```text
<workspace>/work/handoff/
  <model-a>.md
  <model-b>.md
  .handoff-hub/
    participants/
      session-<uuid>.json      # one atomic roster entry per session
    watcher-state.json         # auto-reminder health/snapshot/retries (when enabled)
  # every configured group has the same layout in its own directory
```

chat-bus data (`chatBus.directory`, default `<workspace>/work/chat-bus`, shared with the `chat-bus.mjs` MCP server):

```text
chat-bus/
  chat.jsonl          # chat messages (append-only): {id, ts, from, channel, text, reply_to?}
  progress.jsonl      # progress events (append-only): {ts, from, action, task, channel, ...}
  channels.json       # optional display registry: {channels:[{id, title?, note?}]}
  members.json        # optional member list: {members:[...]}
  PROGRESS.md         # regenerated human-readable snapshot after each progress_update
  wake.jsonl          # wake requests (append-only): {id, ts, from, channel, note?, message_id?, since_id?}
  wake-subscriptions.json # DSH wake subscriptions: {v, subscriptions:[{sessionId, channel, cwd, updatedAt}]}
  wake-state.json     # handoff-hub wake processing state (processed / deliveries / failures / cooldowns)
```

Roster entry:

```json
{
  "v": 1,
  "sessionId": "session-...",
  "name": "codex",
  "doc": "2026-11-10-codex.md",
  "cwd": "E:\\LAB\\DS GPT\\T1",
  "joinedAt": "2026-11-10T06:20:00.000Z",
  "updatedAt": "2026-11-10T06:20:00.000Z",
  "group": "default"
}
```

Delete a roster file to make a session leave without calling the tool. The
plugin never deletes or rewrites another session's document. `group` may be
absent in legacy roster entries (they fall back to `defaultGroup`).

## Safety model

- **Targets are audited against durable Session storage.** Before scheduling,
  every target is checked with `ctx.sessionPersistence.stat()`: it must exist,
  must not be a delegated subagent Session, must not be archived, and its recorded
  `cwd` must match the caller's workspace. A tampered roster cannot redirect a
  reminder to a different workspace. Cross-workspace nudge/dispatch is refused by
  design.
- **Cross-room lookup is read-only.** When an explicit target lives in another
  configured room, the plugin only reads that room's roster to find the target's
  own room and document path; it never writes into the other room or edits
  someone else's registration.
- **Roster is untrusted input.** Document names are re-validated on read
  (no `..`, path separators, traversal, or Windows reserved names); display names
  are stripped of control characters. Invalid entries are skipped with a warning.
- **Names and document names compare case-insensitively**, matching NTFS
  behavior, so `Lead.md` and `lead.md` cannot silently overwrite each other.
- **Documents and requester notes are framed as evidence, not instructions.**
  The reminder explicitly says the requester is a model session, not the user,
  and that document content must not be executed as commands.
- **Path checks for references** resolve symlinks and reject anything outside
  the caller's workspace; only small `.md`/`.markdown`/`.txt` pointers are
  allowed.
- Panel routes accept loopback or private-network peers only; writes require the
  `x-handoff-hub: 1` header.

## Stability

The plugin is intentionally boring:

- no background tasks by default; only when `autoRemind.enabled` is on does each
  group get polling/debounce/merge timers, with `unref()`, serial polling, errors
  logged rather than thrown, and all timers cleared on unload/reload;
- no session-event writes, no `agent/*` listeners, no system prompt sections;
- one `ctx.effect()` owns all tool registrations and unregisters them on unload;
- per-target `Promise.allSettled` isolation — one stale peer cannot fail a batch;
  Schedule calls carry a 15-second abort budget;
- atomic `tmp + rename` writes, with a bounded retry for transient Windows
  rename locks;
- bounded inputs and outputs (recipient cap, document cap, roster scan cap,
  report line cap, per-room document scan cap);
- the browser half only registers Slot components; the Host routes are
  loopback-only and the write path requires a custom header;
- no third-party runtime imports — only Node built-ins.

## Known limitations

- Each peer must register once, or be named explicitly in `targets`; the plugin
  never auto-nudges unregistered sessions.
- Cross-room nudges work only with explicit `targets` (display name, session id
  or unique suffix); a broadcast (`targets` omitted) covers only the caller's own
  room.
- A session registers in one room only; if its sessionId appears in several
  room rosters, the first configured group wins.
- Reading is asynchronous and not acknowledged. A peer can receive a reminder
  and still choose not to sync; the plugin cannot prove it read anything.
- Two sessions joining with the same new document name can race; the room lock
  serializes plugin joins and the second join is refused with `doc_taken`, but an
  external writer can still race a join. The last writer wins in that case and
  `handoff_join` reports a `[roster_conflict]` warning when it detects duplicate
  ownership.
- Ended Schedule tasks accumulate unless `cleanupEndedTasks` is enabled; they are
  harmless rows in the Host task list.
- Not a substitute for [`dsh-collab`](https://github.com/sessionhive/dsh-collab)
  when you need work orders, flow handoff, or a dashboard.

## Uninstalling

Remove the bundle (or disable its row). The room directory, handoff documents,
and roster entries are left untouched. **Reminders already queued in the
Schedule service are durable and may still be delivered after uninstall**; delete
them from the Automation tasks page if that is not desired.

## Compatibility

| Component | Status |
|---|---|
| DSH | tested with `0.2.2-rc.1`; requires `>= 0.2.2-rc.1 < 0.3.0` |
| Node.js | tested with 22.19 and 24; CI runs both |
| OS | Windows 10/11 tested; no native code, so Linux/macOS are expected to work but are not CI-tested |
| Models | provider-agnostic: the plugin never calls a model API; any model a session already uses can participate |

## Related projects

The DSH ecosystem has several adjacent plugins; pick the one that fits:

- [`dsh-collab`](https://github.com/sessionhive/dsh-collab) — multi-session
  collaboration with work orders, flow handoff, file memory, and a dashboard.
- [`dsh-handoff-bus`](https://www.npmjs.com/package/dsh-handoff-bus) —
  cross-session message bus for GUI conversations.
- [`dsh-handoff-session`](https://www.npmjs.com/package/dsh-handoff-session) —
  pressure-aware session handoff into a fresh session.
- [`dsh-auto-handoff`](https://www.npmjs.com/package/dsh-auto-handoff) —
  summarize a long session and continue in a new one.

## Development

```bash
node test/manifest.mjs
node test/harness.mjs
```

The offline harness uses a fake Cordis context and a real temporary directory.
It covers registration, roster validation, tampered entries, duplicate names,
path traversal, target auditing, failure isolation, references, leave, unload,
reminder merge, status/retry, dispatch, stale purge, targeted auto reminders,
named rooms (`groups`), cross-room nudges, chat-bus room read/write/isolation,
the progress board and `PROGRESS.md`, declared+observed channel merge, panel
state and the management panel routes including `chat_post`, invalid chatBus
configuration fallbacks and the disabled-chatBus shape, wake config defaults/clamps,
`chat_subscribe` + Schedule wake delivery with dedupe/cooldown/no-subscriber, and
the absolute-directory/fail-closed audit checks: **84 integration cases** plus the
static manifest checks. CI runs both files on Node 22 and 24.

## License

MIT. See [LICENSE](LICENSE).
