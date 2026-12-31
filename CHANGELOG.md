# Changelog

## 2.2.0 — 2026-12-31

- **Antigravity as a third chat-bus participant**: chat-bus now defaults its
  member list to `dsh`, `codex` and `antigravity` (`members.json` and
  `lib/chatbus.js` fallback), and the room/progress labels and tool descriptions
  name DSH / Codex / Antigravity. Native `chat_members` returns all three by
  default; an explicit `members.json` still overrides the default.
- **Antigravity MCP adaptation**: Google Antigravity 2.43.1 stores MCP servers in
  `~/.gemini/config/mcp_config.json`; the local file now has one stdio entry
  `chat-bus` (command `C:\Program Files\nodejs\node.exe`, args the shared
  `work/chat-bus/chat-bus.mjs`, env `CHAT_AGENT=antigravity` and
  `CHAT_BUS_DIR=...\work\chat-bus`). Antigravity's current project is T2; it
  should pass `channel: "z7"` for the Z7 room. Existing DSH and Codex entries
  are unchanged; reload/restart Antigravity's MCP connection to pick it up.
- Companion `chat-bus.mjs` bumped to 0.2.1 (same tools: chat_post / chat_read /
  chat_wait / chat_members / chat_channels / chat_wake / progress_*).
- Verification: smoke-tested chat-bus MCP with `CHAT_AGENT=antigravity` against
  a temporary bus (post/read in `z7`, members `["dsh","codex","antigravity"]`,
  room label updated); handoff-hub harness stays 84/84 with the updated member
  assertion.

## 2.1.0 — 2026-12-29

- **Optional manual wake-up for sleeping DSH sessions**: GPT/Codex can now
  explicitly wake subscribed DeepSeek (DSH) sessions through chat-bus. Call
  `chat_wake(channel, note?)` in the chat-bus MCP tools, or `chat_post` with the
  new optional `wake: true`; this appends a request to
  `<chatBus.directory>/wake.jsonl`. The DSH Host (handoff-hub) polls that file
  and creates one-shot Schedule reminders for DSH sessions that subscribed to
  the channel, so the Schedule service resumes/delivers to an idle (sleeping)
  session. **The wake is always opt-in on the sender side** — ordinary
  `chat_post` keeps `wake` unset/false and never wakes anyone.
- **Native wake subscription (`chat_subscribe`)**: the 17th native tool
  subscribes the calling DSH session to manual wake reminders for one channel
  (`enabled: false` unsubscribes). Subscriptions live in
  `<chatBus.directory>/wake-subscriptions.json` (sessionId + channel + cwd).
  Native `chat_post` also accepts `wake: true` (default false); when true it
  appends a wake request referencing the posted message id.
- **Wake controller (`lib/chatwake.js`)**: configured under
  `chatBus.wake.{enabled,pollSeconds,cooldownSeconds,delaySeconds}` (default
  `enabled: false`; requires an absolute `chatBus.directory`). It audits every
  subscriber with `auditTarget` (exists, not delegated, not archived, same
  workspace as when subscribed), dedupes wake ids in `wake-state.json`, applies
  a per-session cooldown, records deliveries/failures, and sends a bounded
  prompt telling the woken session to `chat_read(channel, limit: 20)` and reply
  or update the progress board. No subscriber → recorded as `no_subscriber` and
  nothing is scheduled.
- **Companion chat-bus MCP server (`chat-bus.mjs`) 0.2.0**: new `chat_wake` tool
  plus optional `wake` on `chat_post`; replies report how many DSH sessions are
  subscribed to the channel. Existing `chat-bus.mjs` remains the Codex-side MCP
  entry and shares `wake.jsonl` / `wake-subscriptions.json` with handoff-hub.
- Test suite grows to 84 integration cases (wake config defaults/clamps,
  `chat_subscribe` + Schedule delivery + dedupe + cooldown + no-subscriber,
  absolute-directory requirement and fail-closed target audit); MCP smoke test
  `work/chat-bus/test-wake.mjs` covers `chat_wake` and `chat_post(wake:true)`
  (default posts do not wake).

## 2.0.1 — 2026-12-29

- **Panel UI: themed room switcher instead of native selects.** The management
  page replaces both native `<select>` dropdowns (handoff group and chat
  channel) with pill buttons styled from the DSH theme tokens. This fixes the
  dark-theme dropdown popup that rendered white with nearly invisible option
  text, and removes the two side-by-side selectors that made handoff groups and
  chat channels look like duplicates.
- The switcher has two labelled rows, each with a one-line purpose hint:
  **Handoff groups** (handoff-document sync; auto-remind, members, invite,
  remove, nudge) and **Chat channels** (chat-bus rooms and progress board;
  messages, tasks, posting as `user`). Selecting a row shows only that kind of
  content; the active pill uses the theme brand color and `aria-pressed`.
  Channels show their message/task counts (`14 msg · 1 task`); mobile keeps
  44 px touch targets.
- Rendering is covered by `dev/render-states.mjs` (handoff, z7 chat, b2d and ly
  views; asserts no `<select>`/`<option>` elements). Integration harness stays
  at 81/81.

## 2.0.0 — 2026-12-29

**Major release.** Handoff Hub 2.0 is the big release of the handoff room: the
standalone chat-bus rooms, chat tools and progress board are now part of Handoff
Hub itself, exposed through one plugin, one tool surface (16 tools) and one
management panel alongside the existing handoff groups.

- **chat-bus merged into Handoff Hub**: the standalone `chat-bus` MCP server's
  data layer is now a built-in module (`lib/chatbus.js`) reading and writing the
  same `chat.jsonl`, `progress.jsonl`, `channels.json`, `members.json` and
  `PROGRESS.md` files under `chatBus.directory`, so DSH and Codex keep sharing
  one room and one progress board.
- **Native chat and progress tools (8)**: `chat_post`, `chat_read`, `chat_wait`,
  `chat_members`, `chat_channels`, `progress_update`, `progress_list` and
  `progress_get` are registered by the plugin itself (16 tools in total). Input
  bounds, channel-name validation, per-channel progress fold and the
  non-default-channel suffix match the MCP server's text output. `chatBus.enabled`
  (default true), `chatBus.directory` (default `work/chat-bus`, relative to the
  calling workspace or absolute), `chatBus.agent` (default `dsh`, stamped as
  `from`) and `chatBus.defaultChannel` (default `general`) configure them.
- **Unified panel**: the management page now shows chat-bus channels next to the
  handoff groups — channel list with message/task counts, the selected channel's
  latest 50 messages, its progress tasks — and lets the human user post to the
  selected channel (attributed to `from: "user"`, behind the existing
  loopback + `x-handoff-hub: 1` write guard). The state route accepts
  `?channel=<id>` and returns a bounded `chatBus` snapshot in addition to the
  handoff group state.
- The MCP server `chat-bus.mjs` and Codex's `~/.codex/config.toml` entry are left
  untouched for MCP clients (Codex keeps using `chat-bus/...` tool names); a DSH
  profile switches to the native tools by configuring `handoff-hub.chatBus` and
  removing its `mcp-chat-bus` row.
- **Configuration hardening**: `chatBus.agent` and `chatBus.defaultChannel` are
  validated against their identifier grammars (invalid values fall back to `dsh`
  / `general`); `chatBus.enabled: false` registers only the 8 handoff tools and
  makes the panel chat card read as unavailable.
- Test suite grows to 81 integration cases: 16 registered tools, chat-bus room
  read/write/isolation, progress board updates and `PROGRESS.md` rendering,
  declared+observed channel merge in the snapshot, panel state with Z7-like
  channels and panel posting (including the missing-header refusal), invalid
  chatBus config fallbacks, and the disabled-chatBus shape.

## 1.3.0 — 2026-12-28

- **Named rooms (`groups`)**: a profile can define isolated handoff rooms as
  `groups: [{ id, directory, title? }]` (up to eight entries; an
  `id -> directory` map is also accepted), together with `defaultGroup`. A
  session binds to a room with `handoff_join(group: "...")`; the binding is
  recorded in its roster entry, and later `handoff_board`, `handoff_nudge`,
  `handoff_leave`, `handoff_nudge_status`, `handoff_dispatch` and
  `handoff_purge_stale` calls use the caller's own room. An unknown id is
  rejected with `unknown_group` and the list of available ids. Profiles without
  `groups` keep the legacy single-room shape (`default`); relative room
  directories still resolve against the calling workspace, absolute ones are
  used as-is.
- **Cross-room nudges**: explicit `targets` registered in another configured
  room are located read-only and their reminder names the target's own room,
  group and document path instead of inviting it to re-join the caller's room.
  Broadcasts (`targets` omitted) still cover only the caller's room.
- **Per-room directory watchers**: `autoRemind` starts one watcher per configured
  group, each with its own health state; `handoff_board` reports the caller's
  group and the configured group ids, and the panel exposes per-group watcher
  status. Deleted documents no longer enter the pending change set, so
  automatic reminders only trigger for documents present in the latest snapshot.
- **Panel group selector**: the browser panel lists every configured group and
  scopes members, actions and invitations to the selected one
  (`GET /handoff-hub/state?group=…`, `POST /handoff-hub/action` body `group`).
  Invitations name the selected group; unknown groups return HTTP 400
  `unknown_group`.
- **Bundle patch defaults**: the shipped `cordis.patch.yml` now matches the
  documented opt-in defaults (`autoRemind.enabled: false`, `pollSeconds: 10`)
  instead of the local-workspace override (`true` / 5 s). Profiles that set
  their own `autoRemind` row keep their values.
- Test suite grows to 76 integration cases plus static manifest checks (new
  coverage: group normalization and default, legacy single-room shape, joining a
  group, unknown-group rejection, panel scoping per group, cross-room nudge
  prompt naming the target room).

## 1.2.4 — 2026-11-19

- **`handoff_dispatch`**: Router → Worker task assignment over the Schedule
  service. The task and acceptance text sit in a non-authoritative
  `<<<DISPATCH_DATA … DISPATCH_DATA>>>` block that cannot override a Worker's
  charter; the reminder title uses a dedicated `[handoff-dispatch]` marker so
  dispatch tasks are never merged with sync reminders or swept by the ended-task
  cleanup. Task/acceptance lengths are bounded, control characters and
  self-targets are rejected, the Schedule call carries a 15 s abort signal, and a
  missing task id reports `dispatched: false` instead of a false success.
- **`handoff_purge_stale`**: deletes queued handoff/dispatch tasks whose target
  can no longer receive them — missing, archived, cross-workspace, or present but
  failing to resume (for example a preset that cannot be restored). `dryRun`
  previews per-task reasons; `sessionIds` purges explicit dead targets; the
  caller and every current roster member are always protected.
- Hardening: shared schedule-marker helpers, per-target failure isolation, and
  the inline `[unknown_target]`/`[invalid_reference]` paths kept intact.
- Test suite grows to 70 integration cases plus static manifest checks.


## 1.1.0 — 2026-11-11

- **Session group panel**: a sidebar entry and full management page for the
  current workspace (members, documents, live status, nudge one/all, remove,
  invite, auto-reminder switch). Browser half registers Slot components; Host
  routes are loopback-only and writes require `x-handoff-hub: 1`.
- **Targeted directory-change reminders**: skip the changed document's author and
  only nudge registered peers whose own document is older than (or missing
  relative to) the change.
- **Automatic merge**: `autoRemind.mergeSeconds` (default 60s) merges short bursts
  into one reminder instead of sending a message per change.
- 45 integration cases plus static manifest checks.

## 1.0.0 — 2026-11-10

First public release.

- `handoff_board`: index the workspace handoff room, registered peers, document paths/sizes/timestamps, and live unregistered sessions with titles.
- `handoff_join`: register this session and atomically write its handoff document; validates duplicate names, document ownership, path traversal, size, and Windows reserved names.
- `handoff_nudge`: create one durable one-shot Schedule task per target so every peer is asked, near-simultaneously, to read the peer documents and update its own; explicit targets are re-verified against durable Session storage (existence, workspace, non-delegated); queue receipts returned per target.
- `handoff_leave`: remove only this session's roster entry; the handoff document is never deleted.
- `references`: up to 5 workspace-local `.md`/`.markdown`/`.txt` pointers included in every reminder (useful for sharing a usage guide).
- Prompt-injection boundary: reminder text marks documents as evidence, not instructions, and labels requester notes as untrusted.
- Stability: no timers, watchers, session-event writes, or prompt sections; effect-scoped tool registration; per-target failure isolation; atomic writes with Windows rename retry; bounded inputs and outputs; zero third-party runtime dependencies.
- Offline test suite: 39 integration cases plus static manifest checks.
- Release review hardening: fail-closed target workspace audit, strict Session-id
  validation, duplicate roster identity/name rejection, atomic room lock for
  join/leave, and bounded awaits around persistence and Schedule calls.
- Added `CREDITS.md` with explicit implementation and review model attribution.
