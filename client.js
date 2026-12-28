// Browser half of Handoff Hub: a sidebar entry and a full management page.
// Plain __ModuleLoader__ CJS, same shape as the shipped client plugins; React
// comes from the browser module table and every visible string goes through the
// Client locale service. The Host routes are same-origin and loopback-only.
//
// The loader id must match this package's name. The public release sync rewrites
// the local `@local/dsh-handoff-hub` id to `dsh-handoff-hub`.
window.__ModuleLoader__.load({
  id: 'dsh-handoff-hub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'handoff-hub'
    const API = '/handoff-hub'
    const REFRESH_MS = 5000
    const FALLBACK_LOCALE = Object.freeze({ active: 'zh', revision: 0 })
    const fallbackSubscribe = () => () => {}
    const fallbackSnapshot = () => FALLBACK_LOCALE
    let translate = (key) => key
    let localeService = null
    let pluginCtx = null

    const DICT_ZH = {
      nav: '对话组',
      title: '对话组',
      subtitle: '交接文档、群聊频道与进度板，统一在一个面板里。',
      handoffGroups: '交接组',
      handoffGroupsHint: '模型会话用交接文档互相同步：自动提醒、邀请、移出都作用于选中的交接组。',
      chatChannels: '群聊频道',
      chatChannelsHint: 'DSH 与 Codex 的聊天室和进度板（chat-bus）；与交接组互不影响。',
      chatEmptyChannels: '还没有可用的群聊频道（未找到 chat-bus 数据目录）。',
      room: '交接室',
      group: '会话组',
      refresh: '刷新',
      nudgeAll: '提醒全部',
      autoTitle: '目录变更自动提醒',
      autoHint: '文档变化后去抖 30 秒，只提醒交接文档较旧的会话；短时间多批变更合并为一条。开关仅本次运行生效。',
      on: '开启',
      off: '关闭',
      members: '已登记会话',
      memberCount: (count) => `${count} 个`,
      empty: '还没有会话登记。让模型调用 handoff_join，或从下方邀请活跃会话。',
      unregistered: '同工作区的未登记会话',
      invite: '邀请加入',
      nudge: '提醒',
      remove: '移出',
      confirmRemove: '确认移出',
      cancel: '取消',
      live: '活跃',
      idle: '未运行',
      missingDoc: '文档未创建',
      updated: (time) => `更新于 ${time}`,
      warnings: '警告',
      loadFailed: '加载失败',
      retry: '重试',
      nudged: (count) => `已提醒 ${count} 个会话`,
      nudgedPartial: (ok, failed) => `${ok} 个已提醒，${failed} 个失败`,
      removed: '已移出（交接文档保留）',
      invited: '邀请已发送',
      autoChanged: (state) => `自动提醒已${state}`,
      noUnregistered: '没有未登记的同工作区会话',
      doc: '文档',
      session: '会话',
      working: '处理中…',
      close: '关闭',
      loadErrorHint: '确认插件已启用，或刷新页面后重试。',
      chatTitle: '群聊与进度板',
      chatChannelCounts: (messages, tasks) => `${messages} 条 · ${tasks} 任务`,
      chatChannel: '频道',
      chatEmpty: '这个频道还没有消息。',
      chatNoTasks: '这个频道还没有进度任务。',
      chatPost: '发送',
      chatPlaceholder: '以 user 身份在当前频道发言…（Ctrl+Enter 发送）',
      chatSent: '已发送',
      chatTasks: '进度板',
      chatUnavailable: '未找到 chat-bus 数据目录（可在配置 chatBus.directory 指定）。',
      chatHint: '当前频道：与 DSH / Codex 共享的聊天室；下方显示最近消息与进度任务。'
    }

    const DICT_EN = {
      nav: 'Sessions',
      title: 'Session group',
      subtitle: 'Handoff documents, chat channels and the progress board in one panel.',
      handoffGroups: 'Handoff groups',
      handoffGroupsHint: 'Sessions sync handoff documents here: auto-remind, invite and remove apply to the selected group.',
      chatChannels: 'Chat channels',
      chatChannelsHint: 'DSH ↔ Codex chat rooms and progress board (chat-bus); independent from handoff groups.',
      chatEmptyChannels: 'No chat channel available (chat-bus directory not found).',
      room: 'Handoff room',
      group: 'Group',
      refresh: 'Refresh',
      nudgeAll: 'Nudge all',
      autoTitle: 'Auto reminder on directory changes',
      autoHint: 'After a document change, debounce 30s, notify only sessions whose handoff document is stale, and merge short bursts into one reminder; the switch lasts until reload.',
      on: 'On',
      off: 'Off',
      members: 'Registered sessions',
      memberCount: (count) => `${count}`,
      empty: 'No session is registered yet. Ask a model to call handoff_join, or invite a live session below.',
      unregistered: 'Live sessions not in the group',
      invite: 'Invite',
      nudge: 'Nudge',
      remove: 'Remove',
      confirmRemove: 'Confirm remove',
      cancel: 'Cancel',
      live: 'Live',
      idle: 'Idle',
      missingDoc: 'Document not created',
      updated: (time) => `updated ${time}`,
      warnings: 'Warnings',
      loadFailed: 'Could not load the group',
      retry: 'Retry',
      nudged: (count) => `Nudged ${count} session(s)`,
      nudgedPartial: (ok, failed) => `${ok} delivered, ${failed} failed`,
      removed: 'Removed from the group (document kept)',
      invited: 'Invitation sent',
      autoChanged: (state) => `Auto reminder is now ${state}`,
      noUnregistered: 'No live unregistered session in this workspace',
      doc: 'Document',
      session: 'Session',
      working: 'Working…',
      close: 'Close',
      loadErrorHint: 'Check that the plugin is enabled, then refresh the page and retry.',
      chatTitle: 'Chat & progress board',
      chatChannelCounts: (messages, tasks) => `${messages} msg · ${tasks} task`,
      chatChannel: 'Channel',
      chatEmpty: 'No messages in this channel yet.',
      chatNoTasks: 'No progress tasks in this channel yet.',
      chatPost: 'Send',
      chatPlaceholder: 'Post as user to the selected channel… (Ctrl+Enter to send)',
      chatSent: 'Sent',
      chatTasks: 'Progress board',
      chatUnavailable: 'chat-bus data directory not found (set chatBus.directory in the config).',
      chatHint: 'Selected channel: a shared DSH / Codex room; recent messages and progress tasks below.'
    }

    const CSS = `
      .hh-page { box-sizing: border-box; height: 100%; min-height: 0; width: 100%; overflow-x: hidden;
        overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain;
        touch-action: pan-y; padding: 28px 32px 48px;
        color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);
        font: 14px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .hh-inner { max-width: 980px; min-height: min-content; margin: 0 auto; }
      .hh-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
      .hh-title { margin: 0; font-size: 20px; font-weight: 650; letter-spacing: -0.01em; }
      .hh-subtitle { margin: 5px 0 0; font-size: 13px; color: var(--dsw-alias-label-secondary); }
      .hh-actions { display: flex; gap: 8px; flex: 0 0 auto; }
      .hh-room { margin-top: 14px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .hh-room code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px;
        color: var(--dsw-alias-label-primary); word-break: break-all; }
      .hh-card { margin-top: 16px; padding: 16px 18px; border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 12px; background: var(--dsw-alias-bg-layer-1); }
      .hh-card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .hh-card-title { margin: 0; font-size: 14px; font-weight: 600; }
      .hh-muted { color: var(--dsw-alias-label-secondary); font-size: 12px; }
      .hh-row { display: flex; align-items: flex-start; justify-content: space-between; gap: 14px;
        padding: 12px 0; border-top: 1px solid var(--dsw-alias-border-l1); }
      .hh-row:first-of-type { border-top: 0; }
      .hh-main { min-width: 0; flex: 1; }
      .hh-name { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-weight: 600; font-size: 13px; }
      .hh-sid { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-weight: 400;
        font-size: 11px; color: var(--dsw-alias-label-secondary); }
      .hh-doc { margin-top: 4px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
      .hh-path { margin-top: 2px; font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
        font-size: 11px; color: var(--dsw-alias-label-secondary); overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap; }
      .hh-badge { display: inline-flex; align-items: center; height: 18px; padding: 0 7px;
        border-radius: 999px; font-size: 11px; font-weight: 500; }
      .hh-badge-live { color: var(--dsw-alias-state-success-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); }
      .hh-badge-idle { color: var(--dsw-alias-state-idle-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-idle-primary) 14%, transparent); }
      .hh-badge-warn { color: var(--dsw-alias-state-warn-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent); }
      .hh-row-actions { display: flex; gap: 6px; flex: 0 0 auto; padding-top: 2px; }
      .hh-btn { appearance: none; cursor: pointer; height: 28px; padding: 0 11px; border-radius: 7px;
        border: 1px solid var(--dsw-alias-border-l2); background: transparent;
        color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; font-weight: 500; }
      .hh-btn:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 6%, transparent); }
      .hh-btn:disabled { cursor: default; opacity: 0.5; }
      .hh-btn-primary { border-color: var(--dsw-alias-brand-primary);
        color: var(--dsw-alias-brand-primary); }
      .hh-btn-danger { border-color: var(--dsw-alias-state-error-primary);
        color: var(--dsw-alias-state-error-primary); }
      .hh-btn-ghost { border-color: transparent; color: var(--dsw-alias-label-secondary); }
      .hh-switch { position: relative; width: 38px; height: 22px; flex: 0 0 auto; padding: 0;
        border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; background: transparent;
        cursor: pointer; transition: background 0.15s ease, border-color 0.15s ease; }
      .hh-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px;
        border-radius: 50%; background: var(--dsw-alias-label-secondary);
        transition: transform 0.15s ease, background 0.15s ease; }
      .hh-switch.hh-on { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
      .hh-switch.hh-on::after { transform: translateX(16px); background: var(--dsw-alias-bg-base); }
      .hh-switch:disabled { cursor: default; opacity: 0.5; }
      .hh-auto-line { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .hh-notice { margin-top: 14px; padding: 9px 12px; border-radius: 8px; font-size: 12px; }
      .hh-notice-ok { color: var(--dsw-alias-state-success-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }
      .hh-notice-error { color: var(--dsw-alias-state-error-primary);
        background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
      .hh-empty { padding: 18px 0 8px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
      .hh-warn { margin-top: 8px; color: var(--dsw-alias-state-warn-primary); font-size: 12px; }
      .hh-error { margin-top: 16px; padding: 18px; border: 1px solid var(--dsw-alias-state-error-primary);
        border-radius: 12px; color: var(--dsw-alias-state-error-primary); font-size: 13px; }
      .hh-error p { margin: 4px 0 12px; color: var(--dsw-alias-label-secondary); }
      .hh-switcher { display: flex; flex-direction: column; gap: 14px; }
      .hh-switch-row { display: flex; align-items: flex-start; gap: 16px; }
      .hh-switch-label { flex: 0 0 240px; min-width: 0; }
      .hh-switch-label .hh-muted { margin-top: 4px; line-height: 1.45; }
      .hh-pills { display: flex; flex-wrap: wrap; gap: 8px; flex: 1 1 auto; min-width: 0; align-items: center; }
      .hh-pill { appearance: none; cursor: pointer; display: inline-flex; align-items: baseline; gap: 6px;
        min-height: 32px; padding: 4px 12px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2);
        background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.3; }
      .hh-pill:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent); }
      .hh-pill:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
      .hh-pill-active { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary);
        background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); font-weight: 600; }
      .hh-pill-count { font-size: 11px; font-weight: 400; color: var(--dsw-alias-label-secondary); }
      .hh-pill-active .hh-pill-count { color: var(--dsw-alias-brand-primary); opacity: 0.85; }
      .hh-switch-divider { height: 1px; background: var(--dsw-alias-border-l1); }
      .hh-chat-list { margin-top: 12px; max-height: 360px; overflow-y: auto; border-top: 1px solid var(--dsw-alias-border-l1); }
      .hh-chat-msg { padding: 10px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); }
      .hh-chat-meta { display: flex; gap: 6px; align-items: baseline; font-size: 12px; }
      .hh-chat-text { margin-top: 4px; white-space: pre-wrap; word-break: break-word; font-size: 13px; line-height: 1.45; }
      .hh-chat-compose { display: flex; gap: 8px; margin-top: 12px; align-items: flex-end; }
      .hh-chat-input { flex: 1 1 auto; min-height: 44px; max-height: 140px; resize: vertical; padding: 8px 10px;
        border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: inherit;
        font: inherit; font-size: 13px; box-sizing: border-box; }
      .hh-chat-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 1; }
      .hh-page { font-size: var(--dsh-content-font-size, 14px); overscroll-behavior: contain; }
      .hh-mobile-entry { display: none; }
      .hh-mobile-chip { appearance: none; cursor: pointer; min-height: 44px; padding: 0 14px;
        border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2);
        background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
        font: inherit; font-size: 13px; font-weight: 500; }
      @media (max-width: 640px) {
        .hh-mobile-entry { display: flex; justify-content: flex-end; padding: 0 12px 6px; }
      }
      @media (max-width: 640px), (pointer: coarse) {
        .hh-page { position: absolute; inset: 0; height: auto; padding: 16px 14px calc(28px + env(safe-area-inset-bottom)); }
        .hh-inner { max-width: 100%; }
        .hh-head { flex-direction: column; align-items: stretch; gap: 10px; }
        .hh-title { font-size: 18px; }
        .hh-subtitle { font-size: 12px; }
        .hh-actions { width: 100%; }
        .hh-actions .hh-btn { flex: 1 1 auto; }
        .hh-card { padding: 14px; margin-top: 12px; }
        .hh-card-head { flex-wrap: wrap; }
        .hh-row { flex-direction: column; align-items: stretch; gap: 10px; padding: 14px 0; }
        .hh-main { width: 100%; }
        .hh-row-actions { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
          width: 100%; gap: 8px; }
        .hh-btn { min-height: 44px; padding: 0 14px; }
        .hh-row-actions .hh-btn { width: 100%; }
        .hh-switch { width: 52px; height: 44px; border-radius: 22px; }
        .hh-switch::after { width: 36px; height: 36px; top: 4px; left: 4px; }
        .hh-switch.hh-on::after { transform: translateX(8px); }
        .hh-switch-row { flex-direction: column; gap: 8px; }
        .hh-switch-label { flex: none; }
        .hh-pill { min-height: 44px; padding: 8px 14px; }
        .hh-chat-compose { flex-direction: column; align-items: stretch; }
        .hh-chat-input { width: 100%; }
        .hh-name { font-size: 14px; }
        .hh-path { white-space: normal; overflow: visible; word-break: break-all; }
        .hh-room code { word-break: break-all; }
        .hh-empty { font-size: 13px; }
      }
      @media (max-width: 360px) {
        .hh-row-actions { grid-template-columns: minmax(0, 1fr); }
      }
      @media (prefers-reduced-motion: reduce) {
        .hh-switch, .hh-switch::after { transition: none; }
      }
    `

    function dictFor(language) {
      return language === 'en' ? DICT_EN : DICT_ZH
    }

    function tr(key, ...args) {
      let language = 'zh'
      try {
        language = localeService?.getSnapshot?.()?.active || 'zh'
      } catch {
        /* locale is optional; fall back to Chinese */
      }
      const dict = dictFor(language)
      const value = dict[key]
      if (typeof value === 'function') return value(...args)
      if (typeof value === 'string') return value
      return key
    }

    function shortId(value) {
      const text = String(value || '')
      return text.length > 10 ? `…${text.slice(-8)}` : text
    }

    function formatBytes(bytes) {
      if (!Number.isFinite(bytes) || bytes < 0) return ''
      if (bytes < 1024) return `${bytes} B`
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    }

    function formatTime(ms) {
      if (!Number.isFinite(ms)) return ''
      try {
        return new Date(ms).toLocaleString()
      } catch {
        return ''
      }
    }

    function Icon({ size = 16, active = false }) {      return h(
        'svg',
        {
          viewBox: '0 0 32 32',
          width: size,
          height: size,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.7,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
          style: { display: 'block', opacity: active ? 1 : 0.78 }
        },
        h('path', { d: 'M6 7.5h20v13.5H16l-6.5 5v-5H6z' }),
        h('path', { d: 'M11 12.5h10M11 16.5h6', opacity: 0.75 })
      )
    }

    async function readState(group, channel) {
      const params = new URLSearchParams()
      if (group) params.set('group', group)
      if (channel) params.set('channel', channel)
      const query = params.toString() ? `?${params.toString()}` : ''
      const response = await fetch(`${API}/state${query}`, { headers: { accept: 'application/json' } })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data?.ok !== true) {
        throw new Error(data?.error?.message || `HTTP ${response.status}`)
      }
      return data
    }

    async function runAction(action, payload, group) {
      const response = await fetch(`${API}/action`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-handoff-hub': '1'
        },
        body: JSON.stringify({ action, ...(group ? { group } : {}), ...payload })
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok || data?.ok !== true) {
        throw new Error(data?.error?.message || `HTTP ${response.status}`)
      }
      return data
    }

    function Panel() {
      return h(PanelBoundary, null, h(Page))
    }

    class PanelBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: null }
      }
      static getDerivedStateFromError(error) {
        return { error }
      }
      componentDidCatch(error, info) {
        try {
          console.error('handoff-hub panel crashed', error, info)
        } catch {
          /* console is best effort */
        }
      }
      render() {
        if (!this.state.error) return this.props.children
        const message = String(this.state.error?.message || this.state.error || 'unknown error')
        return h('div', {
          style: {
            boxSizing: 'border-box',
            minHeight: '100%',
            padding: '24px 18px',
            color: 'var(--dsw-alias-label-primary)',
            background: 'var(--dsw-alias-bg-base)',
            font: '14px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif'
          }
        }, h('div', {
          style: {
            maxWidth: '640px',
            margin: '0 auto',
            padding: '16px',
            border: '1px solid var(--dsw-alias-state-error-primary)',
            borderRadius: '12px'
          }
        },
        h('div', { style: { fontWeight: 600, marginBottom: '6px' } }, '对话组加载失败'),
        h('div', { style: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', wordBreak: 'break-word' } }, message),
        h('button', {
          type: 'button',
          style: {
            marginTop: '12px',
            minHeight: '44px',
            padding: '0 14px',
            borderRadius: '8px',
            border: '1px solid var(--dsw-alias-border-l2)',
            background: 'transparent',
            color: 'inherit',
            font: 'inherit'
          },
          onClick: () => this.setState({ error: null })
        }, '重试')))
      }
    }

    function PanelHost({ renderSlot }) {
      const child = typeof renderSlot === 'function' ? renderSlot('handoff-hub.page', {}) : null
      if (child !== null && child !== undefined) return child
      return h('div', {
        style: {
          padding: '24px 18px',
          color: 'var(--dsw-alias-label-secondary)',
          font: '14px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif'
        }
      }, '对话组页面未挂载')
    }

    function MobileEntry() {
      const open = () => {
        try {
          pluginCtx?.get?.('layout')?.selectPanel?.('handoff-hub')
        } catch {
          /* the layout service may not be ready on a non-standard shell */
        }
      }
      return h('div', { className: 'hh-mobile-entry' },
        h('button', {
          type: 'button',
          className: 'hh-mobile-chip',
          'aria-label': tr('nav'),
          onClick: open
        }, tr('nav'))
      )
    }

    function Page() {
      const subscribe = useCallback((onChange) => {
        try {
          const off = localeService?.subscribe?.(onChange)
          return typeof off === 'function' ? off : () => {}
        } catch {
          return () => {}
        }
      }, [])
      const getSnapshot = useCallback(() => {
        try {
          const snapshot = localeService?.getSnapshot?.()
          return snapshot && typeof snapshot === 'object' ? snapshot : FALLBACK_LOCALE
        } catch {
          return FALLBACK_LOCALE
        }
      }, [])
      const locale = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
      const localeActive = locale && typeof locale === 'object' ? locale.active : 'zh'
      const [state, setState] = useState({ status: 'loading', data: null, error: null })
      const [view, setView] = useState('handoff')
      const [group, setGroup] = useState('')
      const [channel, setChannel] = useState('')
      const [draft, setDraft] = useState('')
      const [busy, setBusy] = useState('')
      const [notice, setNotice] = useState(null)
      const [confirmId, setConfirmId] = useState(null)
      const alive = useRef(true)

      const load = useCallback(async (quiet) => {
        if (!quiet) setState((current) => ({ ...current, status: current.data ? current.status : 'loading' }))
        try {
          const data = await readState(group, channel)
          if (alive.current) setState({ status: 'ready', data, error: null })
        } catch (error) {
          if (alive.current) setState((current) => ({ status: 'error', data: current.data, error: error.message || String(error) }))
        }
      }, [group, channel])

      useEffect(() => {
        alive.current = true
        void load(false)
        const timer = setInterval(() => {
          void load(true)
        }, REFRESH_MS)
        return () => {
          alive.current = false
          clearInterval(timer)
        }
      }, [load])

      useEffect(() => {
        if (!confirmId) return undefined
        const timer = setTimeout(() => setConfirmId(null), 5000)
        return () => clearTimeout(timer)
      }, [confirmId])

      const data = state.data
      const autoOn = data?.autoRemind?.enabled === true

      const act = useCallback(async (name, payload, busyKey) => {
        setBusy(busyKey)
        setNotice(null)
        try {
          const result = await runAction(name, payload, group)
          if (name === 'nudge') {
            const delivered = Array.isArray(result.delivered) ? result.delivered.length : 0
            const failed = Array.isArray(result.failed) ? result.failed.length : 0
            setNotice({
              kind: failed > 0 && delivered === 0 ? 'error' : 'ok',
              text: failed > 0 ? tr('nudgedPartial', delivered, failed) : tr('nudged', delivered)
            })
          } else if (name === 'remove') {
            setNotice({ kind: 'ok', text: tr('removed') })
            setConfirmId(null)
          } else if (name === 'invite') {
            setNotice({ kind: 'ok', text: tr('invited') })
          } else if (name === 'auto') {
            setNotice({ kind: 'ok', text: tr('autoChanged', result.autoRemind?.enabled ? tr('on') : tr('off')) })
          } else if (name === 'chat_post') {
            setNotice({ kind: 'ok', text: tr('chatSent') })
            setDraft('')
          }
          await load(true)
        } catch (error) {
          setNotice({ kind: 'error', text: error.message || String(error) })
        } finally {
          setBusy('')
        }
      }, [load, group])

      const members = data?.participants || []
      const groups = Array.isArray(data?.groups) ? data.groups : []
      const unregistered = data?.unregistered || []
      const warnings = data?.warnings || []
      const chat = data?.chatBus
      const chatReady = chat?.available === true
      const chatChannels = Array.isArray(chat?.channels) ? chat.channels : []
      const chatMessages = Array.isArray(chat?.messages) ? chat.messages : []
      const chatTasks = Array.isArray(chat?.tasks) ? chat.tasks : []
      const activeView = view === 'chat' ? 'chat' : 'handoff'
      const selectedGroup = group || data?.group || groups.find((entry) => entry.id === 'default')?.id || groups[0]?.id || ''
      const selectedChat = channel || chat?.selected || chatChannels[0]?.channel || ''
      const chatPending = activeView === 'chat' && chatReady && chat?.selected !== selectedChat

      if (state.status === 'loading' && !data) {
        return h('div', { className: 'hh-page' }, h('style', null, CSS), h('div', { className: 'hh-inner' },
          h('p', { className: 'hh-muted' }, tr('working'))
        ))
      }

      if (state.status === 'error' && !data) {
        return h('div', { className: 'hh-page' }, h('style', null, CSS), h('div', { className: 'hh-inner' },
          h('div', { className: 'hh-error' },
            h('strong', null, tr('loadFailed')),
            h('p', null, state.error || tr('loadErrorHint')),
            h('button', { type: 'button', className: 'hh-btn', onClick: () => void load(false) }, tr('retry'))
          )
        ))
      }

      return h('div', { className: 'hh-page', 'data-locale': localeActive }, h('style', null, CSS), h('div', { className: 'hh-inner' },
        h('header', { className: 'hh-head' },
          h('div', null,
            h('h1', { className: 'hh-title' }, tr('title')),
            h('p', { className: 'hh-subtitle' }, tr('subtitle'))
          ),
          h('div', { className: 'hh-actions' },
            h('button', {
              type: 'button',
              className: 'hh-btn',
              disabled: Boolean(busy),
              onClick: () => void load(false)
            }, tr('refresh'))
          )
        ),
        notice ? h('div', {
          className: `hh-notice ${notice.kind === 'error' ? 'hh-notice-error' : 'hh-notice-ok'}`,
          role: 'status'
        }, notice.text) : null,
        h('section', { className: 'hh-card hh-switcher' },
          h('div', { className: 'hh-switch-row' },
            h('div', { className: 'hh-switch-label' },
              h('h2', { className: 'hh-card-title' }, tr('handoffGroups')),
              h('div', { className: 'hh-muted' }, tr('handoffGroupsHint'))
            ),
            h('div', { className: 'hh-pills', role: 'group', 'aria-label': tr('handoffGroups') },
              groups.length === 0
                ? h('span', { className: 'hh-muted' }, '—')
                : groups.map((entry) => {
                    const active = activeView === 'handoff' && selectedGroup === entry.id
                    return h('button', {
                      key: `handoff:${entry.id}`,
                      type: 'button',
                      className: `hh-pill${active ? ' hh-pill-active' : ''}`,
                      'aria-pressed': active,
                      onClick: () => {
                        setGroup(entry.id)
                        setView('handoff')
                      }
                    }, entry.title ? `${entry.title} (${entry.id})` : entry.id)
                  })
            )
          ),
          h('div', { className: 'hh-switch-divider' }),
          h('div', { className: 'hh-switch-row' },
            h('div', { className: 'hh-switch-label' },
              h('h2', { className: 'hh-card-title' }, tr('chatChannels')),
              h('div', { className: 'hh-muted' }, tr('chatChannelsHint'))
            ),
            h('div', { className: 'hh-pills', role: 'group', 'aria-label': tr('chatChannels') },
              chatChannels.length === 0
                ? h('span', { className: 'hh-muted' }, tr('chatEmptyChannels'))
                : chatChannels.map((entry) => {
                    const active = activeView === 'chat' && selectedChat === entry.channel
                    return h('button', {
                      key: `chat:${entry.channel}`,
                      type: 'button',
                      className: `hh-pill${active ? ' hh-pill-active' : ''}`,
                      'aria-pressed': active,
                      onClick: () => {
                        setChannel(entry.channel)
                        setView('chat')
                      }
                    },
                      h('span', null, entry.title ? `${entry.title} (${entry.channel})` : entry.channel),
                      h('span', { className: 'hh-pill-count' }, tr('chatChannelCounts', entry.messages, entry.tasks))
                    )
                  })
            )
          )
        ),
        activeView === 'handoff'
          ? [
              data?.room ? h('div', { key: 'room', className: 'hh-room' }, `${tr('room')}: `, h('code', null, data.room)) : null,
              h('section', { key: 'auto', className: 'hh-card' },
                h('div', { className: 'hh-auto-line' },
                  h('div', null,
                    h('h2', { className: 'hh-card-title' }, tr('autoTitle')),
                    h('div', { className: 'hh-muted', style: { marginTop: 4 } }, tr('autoHint'))
                  ),
                  h('button', {
                    type: 'button',
                    role: 'switch',
                    'aria-checked': autoOn,
                    'aria-label': tr('autoTitle'),
                    className: `hh-switch${autoOn ? ' hh-on' : ''}`,
                    disabled: Boolean(busy),
                    onClick: () => void act('auto', { enabled: !autoOn }, 'auto')
                  })
                )
              ),
              h('section', { key: 'members', className: 'hh-card' },
                h('div', { className: 'hh-card-head' },
                  h('h2', { className: 'hh-card-title' }, `${tr('members')} · ${tr('memberCount', members.length)}`),
                  h('button', {
                    type: 'button',
                    className: 'hh-btn hh-btn-primary',
                    disabled: Boolean(busy) || members.length === 0,
                    onClick: () => void act('nudge', {}, 'nudge-all')
                  }, tr('nudgeAll'))
                ),
                members.length === 0
                  ? h('div', { className: 'hh-empty' }, tr('empty'))
                  : members.map((member) => h('div', { className: 'hh-row', key: member.sessionId },
                    h('div', { className: 'hh-main' },
                      h('div', { className: 'hh-name' },
                        h('span', null, member.name),
                        h('span', { className: `hh-badge ${member.live ? 'hh-badge-live' : 'hh-badge-idle'}` },
                          member.live ? tr('live') : tr('idle')),
                        h('span', { className: 'hh-sid' }, shortId(member.sessionId))
                      ),
                      h('div', { className: 'hh-doc' },
                        member.doc,
                        member.meta?.exists
                          ? ` · ${formatBytes(member.meta.bytes)} · ${tr('updated', formatTime(member.meta.mtimeMs))}`
                          : ` · ${tr('missingDoc')}`
                      ),
                      h('div', { className: 'hh-path', title: member.absolute }, member.absolute)
                    ),
                    h('div', { className: 'hh-row-actions' },
                      h('button', {
                        type: 'button',
                        className: 'hh-btn',
                        disabled: Boolean(busy),
                        onClick: () => void act('nudge', { targetSessionId: member.sessionId }, `nudge:${member.sessionId}`)
                      }, tr('nudge')),
                      h('button', {
                        type: 'button',
                        className: `hh-btn ${confirmId === member.sessionId ? 'hh-btn-danger' : 'hh-btn-ghost'}`,
                        disabled: Boolean(busy),
                        onClick: () => {
                          if (confirmId === member.sessionId) void act('remove', { targetSessionId: member.sessionId }, `remove:${member.sessionId}`)
                          else setConfirmId(member.sessionId)
                        }
                      }, confirmId === member.sessionId ? tr('confirmRemove') : tr('remove'))
                    )
                  ))
              ),
              h('section', { key: 'unregistered', className: 'hh-card' },
                h('div', { className: 'hh-card-head' },
                  h('h2', { className: 'hh-card-title' }, `${tr('unregistered')} · ${tr('memberCount', unregistered.length)}`)
                ),
                unregistered.length === 0
                  ? h('div', { className: 'hh-empty' }, tr('noUnregistered'))
                  : unregistered.map((entry) => h('div', { className: 'hh-row', key: entry.sessionId },
                    h('div', { className: 'hh-main' },
                      h('div', { className: 'hh-name' },
                        h('span', null, entry.title || shortId(entry.sessionId)),
                        h('span', { className: 'hh-sid' }, shortId(entry.sessionId)),
                        entry.running ? h('span', { className: 'hh-badge hh-badge-live' }, tr('live')) : null
                      )
                    ),
                    h('div', { className: 'hh-row-actions' },
                      h('button', {
                        type: 'button',
                        className: 'hh-btn hh-btn-primary',
                        disabled: Boolean(busy),
                        onClick: () => void act('invite', { targetSessionId: entry.sessionId }, `invite:${entry.sessionId}`)
                      }, tr('invite'))
                    )
                  ))
              ),
              warnings.length > 0
                ? h('div', { key: 'warnings', className: 'hh-warn' }, `${tr('warnings')}: ${warnings.slice(0, 3).join('; ')}`)
                : null
            ]
          : [
              h('section', { key: 'chat', className: 'hh-card' },
                h('div', { className: 'hh-card-head' },
                  h('h2', { className: 'hh-card-title' }, tr('chatTitle')),
                  selectedChat ? h('span', { className: 'hh-muted' }, `#${selectedChat}`) : null
                ),
                !chatReady
                  ? h('div', { className: 'hh-empty' }, tr('chatUnavailable'))
                  : chatPending
                    ? h('div', { className: 'hh-empty' }, tr('working'))
                    : h('div', null,
                        h('div', { className: 'hh-muted', style: { marginTop: 6 } }, tr('chatHint')),
                        h('div', { className: 'hh-chat-list' },
                          chatMessages.length === 0
                            ? h('div', { className: 'hh-empty' }, tr('chatEmpty'))
                            : chatMessages.map((message, index) => h('div', { className: 'hh-chat-msg', key: message.id || index },
                                h('div', { className: 'hh-chat-meta' },
                                  h('strong', null, message.from),
                                  h('span', { className: 'hh-muted' }, ` · ${formatTime(message.ts)}`)
                                ),
                                h('div', { className: 'hh-chat-text' }, message.text)
                              ))
                        ),
                        h('div', { className: 'hh-chat-compose' },
                          h('textarea', {
                            className: 'hh-chat-input',
                            rows: 2,
                            value: draft,
                            placeholder: tr('chatPlaceholder'),
                            onChange: (event) => setDraft(event.target.value),
                            onKeyDown: (event) => {
                              if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && draft.trim() && !busy) {
                                event.preventDefault()
                                void act('chat_post', { channel: selectedChat, text: draft }, 'chat_post')
                              }
                            }
                          }),
                          h('button', {
                            type: 'button',
                            className: 'hh-btn hh-btn-primary',
                            disabled: Boolean(busy) || !draft.trim() || !selectedChat,
                            onClick: () => void act('chat_post', { channel: selectedChat, text: draft }, 'chat_post')
                          }, tr('chatPost'))
                        ),
                        h('div', { className: 'hh-card-head', style: { marginTop: 16 } },
                          h('h3', { className: 'hh-card-title' }, `${tr('chatTasks')} · ${chatTasks.length}`)
                        ),
                        chatTasks.length === 0
                          ? h('div', { className: 'hh-empty' }, tr('chatNoTasks'))
                          : chatTasks.map((task) => h('div', { className: 'hh-row', key: task.task },
                              h('div', { className: 'hh-main' },
                                h('div', { className: 'hh-name' },
                                  h('span', null, task.task),
                                  h('span', { className: 'hh-badge hh-badge-idle' }, task.status),
                                  task.owner ? h('span', { className: 'hh-sid' }, task.owner) : null
                                ),
                                task.title ? h('div', { className: 'hh-doc' }, task.title) : null,
                                task.note ? h('div', { className: 'hh-doc' }, task.note) : null,
                                h('div', { className: 'hh-muted' }, `${formatTime(task.updatedAt)} · ${task.updatedBy || ''}`)
                              )
                            ))
                      )
              )
            ]
      ))
    }
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        pluginCtx = ctx
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT_ZH, en: DICT_EN }), 'handoff-hub: panel copy')
        translate = ctx.locale.bind(NS)
        localeService = ctx.locale

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'handoff-hub',
          order: 5,
          locale: NS,
          label: () => translate('nav')
        }, Icon))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'handoff-hub',
          locale: NS,
          children: {
            'handoff-hub.page': { kind: 'single', scope: 'root' }
          }
        }, PanelHost))

        // Mirror the shipped page pattern: the main cell owns one child slot,
        // so the page is mounted through renderSlot rather than assumed direct.
        ctx.slots.inject('handoff-hub.page', () => ctx.slots.register({
          name: 'handoff-hub.page',
          locale: NS
        }, Panel))

        // A phone-width shortcut beside the composer; CSS hides it on wide
        // screens. It is a view action only and opens the same main panel.
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'handoff-hub-entry',
          order: 20,
          locale: NS
        }, MobileEntry))
      }
    }
  }
})
