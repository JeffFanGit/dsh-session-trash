/**
 * Browser half of the Session trash bundle: a Session-row menu action, a
 * Settings page under `settings.section`, and one frame-wide overlay for the
 * confirmation dialog and toasts.
 *
 * Plain JavaScript: the module registers a lazy factory with the browser module
 * table and reads React from it, so no build step or extra dependency is
 * required.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-trash',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Locale namespace owned by this plugin. */
    const NS = 'session-trash'
    /** Browser-relative route; resolved against the document base so a path-prefixing proxy keeps working. */
    const API = 'api/session-trash'

    /** Locale dictionaries; `meta.*` lives in the package's locale JSON files. */
    const zh = {
      nav: '会话回收站',
      title: '会话回收站',
      intro: '这些会话已从侧栏移出并归档，日志完整保存在本地 trash 目录中。还原会放回原位置；永久删除不可恢复。',
      empty: '回收站是空的。',
      emptyHint: '在侧栏会话行的「更多」菜单里选择「移入回收站」。',
      menuTrash: '移入回收站',
      confirmTrashTitle: '移入回收站？',
      confirmTrashBody: '「{title}」将被归档并移出侧栏。你可以在 设置 → 会话回收站 还原。',
      confirmTrashAction: '移入回收站',
      restore: '还原',
      purge: '永久删除',
      confirmPurgeTitle: '永久删除？',
      confirmPurgeBody: '「{title}」的会话日志将被永久删除，无法恢复。',
      confirmPurgeAction: '永久删除',
      cancel: '取消',
      busy: '处理中…',
      trashed: '已移入回收站',
      restored: '已还原',
      purged: '已永久删除',
      failed: '操作失败',
      created: '创建于',
      trashedAt: '移入于',
      size: '日志',
      count: '个会话',
      loadFailed: '回收站读取失败',
      retry: '重试',
      note: '移入或还原后页面会自动刷新，侧栏才会同步。',
      refresh: '刷新',
      restoreReload: '已还原，正在刷新…',
    }

    const en = {
      nav: 'Session trash',
      title: 'Session trash',
      intro: 'These Sessions were moved out of the sidebar and archived; their logs stay intact in the local trash directory. Restore puts them back; permanent deletion cannot be undone.',
      empty: 'The trash is empty.',
      emptyHint: 'Choose “Move to trash” from a Session row’s “More” menu.',
      menuTrash: 'Move to trash',
      confirmTrashTitle: 'Move to trash?',
      confirmTrashBody: '“{title}” will be archived and removed from the sidebar. You can restore it in Settings → Session trash.',
      confirmTrashAction: 'Move to trash',
      restore: 'Restore',
      purge: 'Delete permanently',
      confirmPurgeTitle: 'Delete permanently?',
      confirmPurgeBody: 'The session log for “{title}” will be deleted permanently. This cannot be undone.',
      confirmPurgeAction: 'Delete permanently',
      cancel: 'Cancel',
      busy: 'Working…',
      trashed: 'Moved to trash',
      restored: 'Restored',
      purged: 'Deleted permanently',
      failed: 'Operation failed',
      created: 'Created',
      trashedAt: 'Trashed',
      size: 'Log',
      count: 'Sessions',
      loadFailed: 'Could not read the trash',
      retry: 'Retry',
      note: 'Moving or restoring reloads the page so the sidebar stays in sync.',
      refresh: 'Refresh',
      restoreReload: 'Restored; reloading…',
    }

    /** Bound translate function, replaced when the plugin applies. */
    let t = key => key

    // --- frame-wide overlay state -------------------------------------------------

    let overlay = null
    const overlayListeners = new Set()

    function setOverlay(next) {
      overlay = next
      for (const listener of overlayListeners) listener()
    }

    function closeOverlay() {
      setOverlay(null)
    }

    /** React hook over the module-level overlay store. */
    function useOverlay() {
      const [, force] = React.useState(0)
      React.useEffect(() => {
        const listener = () => force(value => value + 1)
        overlayListeners.add(listener)
        return () => { overlayListeners.delete(listener) }
      }, [])
      return overlay
    }

    /**
     * Show the confirmation dialog.
     * @param {{ title: string, body: string, confirmLabel: string, danger?: boolean, action: () => Promise<void> }} request
     */
    function confirm(request) {
      setOverlay({ kind: 'confirm', token: Math.random().toString(36).slice(2), ...request })
    }

    /** Show a short toast that dismisses itself. */
    function toast(text, tone = 'info') {
      setOverlay({ kind: 'toast', token: Math.random().toString(36).slice(2), text, tone })
    }

    // --- transport ----------------------------------------------------------------

    /**
     * Call one trash operation over the owner-only exact route.
     * @param {string} op - operation name.
     * @param {Record<string, unknown>} [payload] - extra fields.
     * @returns {Promise<{ ok: boolean, error?: { code: string, message: string } }>}
     */
    async function call(op, payload) {
      const url = new URL(API, document.baseURI).toString()
      const init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op, ...payload }),
        credentials: 'same-origin',
      }
      const carrier = globalThis.__DSH_TRANSPORT__?.fetch
      const response = typeof carrier === 'function' ? await carrier(url, init) : await fetch(url, init)
      const text = await response.text()
      let answer
      try {
        answer = JSON.parse(text)
      } catch {
        throw new Error(`HTTP ${response.status}`)
      }
      if (answer === null || typeof answer !== 'object') throw new Error(`HTTP ${response.status}`)
      return answer
    }

    /** Turn a refused answer into one readable line. */
    function failureOf(answer) {
      const message = answer?.error?.message
      return typeof message === 'string' ? message : t('failed')
    }

    // --- styles -------------------------------------------------------------------

    const labelPrimary = 'var(--dsw-alias-label-primary)'
    const labelSecondary = 'var(--dsw-alias-label-secondary)'
    const border = 'var(--dsw-alias-border-l1)'
    const layer = 'var(--dsw-alias-bg-layer-1)'
    const overlayBg = 'var(--dsw-alias-bg-overlay)'

    function button(kind) {
      const base = {
        font: 'inherit', fontSize: 12, lineHeight: '18px', padding: '5px 10px', borderRadius: 6,
        border: `1px solid var(--dsw-alias-border-l2)`, background: 'transparent', color: labelPrimary, cursor: 'pointer',
      }
      if (kind === 'danger') return { ...base, color: 'var(--dsw-alias-state-error-primary)', borderColor: 'var(--dsw-alias-state-error-primary)' }
      if (kind === 'primary') return { ...base, color: overlayBg, background: 'var(--dsw-alias-brand-primary)', borderColor: 'var(--dsw-alias-brand-primary)' }
      return base
    }

    // --- views --------------------------------------------------------------------

    /** Confirmation dialog; keeps its own busy/error state so the request stays local. */
    function ConfirmDialog({ state }) {
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      React.useEffect(() => { setBusy(false); setError(null) }, [state.token])
      const run = async () => {
        setBusy(true)
        setError(null)
        const current = overlay
        try {
          await state.action()
          // The action may have replaced this dialog with a toast; close only while it still owns the overlay.
          if (overlay === current) closeOverlay()
        } catch (problem) {
          setError(problem instanceof Error ? problem.message : String(problem))
        } finally {
          setBusy(false)
        }
      }
      return h('div', {
        role: 'presentation',
        style: {
          position: 'fixed', inset: 0, zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center',
          background: 'rgba(0,0,0,0.32)', padding: 24, fontFamily: 'inherit',
        },
        onClick: event => { if (event.target === event.currentTarget && !busy) closeOverlay() },
      }, h('div', {
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': state.title,
        style: {
          width: 420, maxWidth: '100%', background: overlayBg, border: `1px solid ${border}`, borderRadius: 12,
          padding: 20, display: 'flex', flexDirection: 'column', gap: 12,
          boxShadow: '0 18px 48px rgba(0,0,0,0.28)', color: labelPrimary,
        },
      },
      h('div', { style: { fontSize: 15, fontWeight: 600 } }, state.title),
      h('div', { style: { fontSize: 13, lineHeight: '20px', color: labelSecondary } }, state.body),
      error !== null && h('div', { role: 'alert', style: { fontSize: 12, color: 'var(--dsw-alias-state-error-primary)' } }, error),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 } },
        h('button', { type: 'button', style: button(), disabled: busy, onClick: () => { if (!busy) closeOverlay() } }, t('cancel')),
        h('button', {
          type: 'button',
          style: { ...button(state.danger ? 'danger' : 'primary'), opacity: busy ? 0.6 : 1 },
          disabled: busy,
          onClick: () => { if (!busy) void run() },
        }, busy ? t('busy') : state.confirmLabel),
      )))
    }

    /** Auto-dismissing toast. */
    function Toast({ state }) {
      React.useEffect(() => {
        const timer = setTimeout(() => { if (overlay?.token === state.token) closeOverlay() }, 3600)
        return () => clearTimeout(timer)
      }, [state.token])
      const tone = state.tone === 'error' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-state-success-primary)'
      return h('div', {
        role: 'status',
        style: {
          position: 'fixed', zIndex: 81, left: '50%', bottom: 96, transform: 'translateX(-50%)',
          maxWidth: 520, padding: '8px 14px', borderRadius: 999, background: overlayBg, color: tone,
          border: `1px solid ${border}`, fontSize: 13, boxShadow: '0 10px 30px rgba(0,0,0,0.22)', fontFamily: 'inherit',
        },
      }, state.text)
    }

    /** Frame-wide overlay host registered into `shell.overlay`. */
    function Overlay() {
      const state = useOverlay()
      if (state === null) return null
      return state.kind === 'toast' ? h(Toast, { state }) : h(ConfirmDialog, { state })
    }

    /** Session-row menu action; trashes the captured Session after confirmation. */
    function TrashMenuItem({ sessionId, displayTitle, useMenuOpenState }) {
      const [, setMenuOpen] = useMenuOpenState()
      return h('button', {
        type: 'button',
        role: 'menuitem',
        style: {
          display: 'block', width: '100%', padding: '6px 10px', border: 0, borderRadius: 6,
          background: 'transparent', color: labelPrimary, font: 'inherit', fontSize: 13, lineHeight: '18px',
          textAlign: 'left', cursor: 'pointer',
        },
        onClick: () => {
          setMenuOpen(false)
          confirm({
            title: t('confirmTrashTitle'),
            body: t('confirmTrashBody').replace('{title}', displayTitle || sessionId),
            confirmLabel: t('confirmTrashAction'),
            danger: true,
            action: async () => {
              const answer = await call('trash', { sessionId, title: displayTitle })
              if (answer.ok !== true) throw new Error(failureOf(answer))
              toast(t('trashed'))
              setTimeout(() => window.location.reload(), 900)
            },
          })
        },
      }, t('menuTrash'))
    }

    /** Format one timestamp for the list rows. */
    function formatTime(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
      return new Date(value).toLocaleString()
    }

    /** Format one byte count for the list rows. */
    function formatSize(value) {
      if (typeof value !== 'number' || value <= 0) return '—'
      if (value < 1024) return `${value} B`
      if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
      return `${(value / 1024 / 1024).toFixed(1)} MB`
    }

    /** One trash row. */
    function TrashRow({ entry, onChanged }) {
      const [busy, setBusy] = React.useState(false)
      const run = async operation => {
        setBusy(true)
        try {
          const answer = await operation()
          if (answer.ok !== true) throw new Error(failureOf(answer))
          await onChanged()
        } catch (problem) {
          toast(`${t('failed')}: ${problem instanceof Error ? problem.message : String(problem)}`, 'error')
        } finally {
          setBusy(false)
        }
      }
      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', gap: 8, padding: 12,
          border: `1px solid ${border}`, borderRadius: 10, background: layer,
        },
      },
      h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 } },
        h('div', { style: { fontSize: 14, fontWeight: 600, color: labelPrimary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, entry.title),
        h('div', { style: { fontSize: 11, color: labelSecondary, flexShrink: 0 } }, `${entry.count} ${t('count')}`),
      ),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '4px 14px', fontSize: 12, color: labelSecondary } },
        h('span', null, `${t('created')} ${formatTime(entry.createdAt)}`),
        h('span', null, `${t('trashedAt')} ${formatTime(entry.trashedAt)}`),
        h('span', null, `${t('size')} ${formatSize(entry.sizeBytes)}`),
        entry.cwd ? h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 320, whiteSpace: 'nowrap' } }, entry.cwd) : null,
      ),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
        h('button', {
          type: 'button', style: { ...button(), opacity: busy ? 0.6 : 1 }, disabled: busy,
          onClick: () => { if (!busy) void run(async () => {
            const answer = await call('restore', { id: entry.id })
            if (answer.ok === true) {
              toast(t('restored'))
              setTimeout(() => window.location.reload(), 900)
            }
            return answer
          }) },
        }, t('restore')),
        h('button', {
          type: 'button', style: { ...button('danger'), opacity: busy ? 0.6 : 1 }, disabled: busy,
          onClick: () => {
            if (busy) return
            confirm({
              title: t('confirmPurgeTitle'),
              body: t('confirmPurgeBody').replace('{title}', entry.title),
              confirmLabel: t('confirmPurgeAction'),
              danger: true,
              action: async () => {
                const answer = await call('purge', { id: entry.id })
                if (answer.ok !== true) throw new Error(failureOf(answer))
                toast(t('purged'))
                await onChanged()
              },
            })
          },
        }, t('purge')),
      ))
    }

    /** Settings section content. */
    function TrashSection() {
      const [state, setState] = React.useState({ loading: true, entries: [], error: null })
      const load = React.useCallback(async () => {
        setState(current => ({ ...current, loading: true, error: null }))
        try {
          const answer = await call('list')
          if (answer.ok !== true) throw new Error(failureOf(answer))
          setState({ loading: false, entries: Array.isArray(answer.entries) ? answer.entries : [], error: null })
        } catch (problem) {
          setState({ loading: false, entries: [], error: problem instanceof Error ? problem.message : String(problem) })
        }
      }, [])
      React.useEffect(() => { void load() }, [load])
      return h('div', {
        style: { display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 720, fontFamily: 'inherit', padding: '4px 0' },
      },
      h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 } },
        h('h2', { style: { margin: 0, fontSize: 16, fontWeight: 600, color: labelPrimary } }, t('title')),
        h('button', { type: 'button', style: button(), onClick: () => { void load() } }, t('refresh')),
      ),
      h('p', { style: { margin: 0, fontSize: 13, lineHeight: '20px', color: labelSecondary } }, t('intro')),
      state.error !== null
        ? h('div', { role: 'alert', style: { fontSize: 13, color: 'var(--dsw-alias-state-error-primary)' } }, `${t('loadFailed')}: ${state.error}`)
        : null,
      state.loading
        ? h('div', { style: { fontSize: 13, color: labelSecondary } }, t('busy'))
        : state.entries.length === 0
          ? h('div', {
            style: { border: `1px dashed ${border}`, borderRadius: 10, padding: 20, textAlign: 'center', color: labelSecondary, fontSize: 13 },
          }, h('div', null, t('empty')), h('div', { style: { marginTop: 6, fontSize: 12 } }, t('emptyHint')))
          : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
            ...state.entries.map(entry => h(TrashRow, { key: entry.id, entry, onChanged: load }))),
      h('div', { style: { fontSize: 12, color: labelSecondary } }, t('note')),
      )
    }

    // --- plugin -------------------------------------------------------------------

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-trash: dictionaries')

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'session-trash-overlay', order: 900,
        }, Overlay))

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'session-trash', order: 900, label: () => t('nav'),
        }, TrashSection))

        ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item', id: 'session-trash', order: 550,
        }, TrashMenuItem))
      },
    }
  },
})
