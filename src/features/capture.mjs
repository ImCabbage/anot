import { randomUUID } from 'node:crypto'
import { actionModes } from '../actions.mjs'
import { catalogFor, translator } from '../i18n.mjs'
import { cli, inferSourceChat, readSessionHistory } from '../session.mjs'

const HIGHLIGHT_COLORS = new Set(['warning', 'success', 'accent', 'danger'])

export function createCapture({ orca, platform, notes, sideChats, getAutoEnabled, getLocale, log,
  readHistory = readSessionHistory, listChats = (options) => cli(['agent', 'list'], options) }) {
  let activeRecord
  let lastCount
  let capturing = false
  let pendingAuto
  let processingAuto = false
  let draftTimer
  let closed = false
  const sourceControllers = new Set()
  const t = (key, values) => translator(getLocale())(key, values)

  function strings() {
    return catalogFor(getLocale())
  }

  function update(record) {
    if (record === activeRecord) {
      platform.selection.send({
        type: 'state', record, busy: sideChats.busy(record.id), strings: strings()
      })
    }
  }

  async function open(record, automatic) {
    if (platform.selection.opening) throw new Error(t('error.popupBusy'))
    activeRecord = record
    return platform.selection.show(record, sideChats.busy(record.id), automatic, strings())
  }

  async function resolveSource(record, context, signal) {
    const aborted = () => closed || signal?.aborted
    // Match replies in the focused workspace. If the workspace id matches no
    // agent (Orca changed its format), inference may search all chats; a
    // unique reply match is still required, so it cannot bind arbitrarily.
    try {
      const workspace = await context
      if (aborted()) return
      if (!workspace?.workspaceId) throw new Error('The active workspace is unknown.')
      const list = await listChats({ signal })
      if (aborted()) return
      const records = await notes.loaded
      if (aborted()) return
      const sideIds = new Set(records.map((note) => note.side?.id).filter(Boolean))
      const source = await inferSourceChat(list, record.quote,
        readHistory, workspace.workspaceId, sideIds, signal)
      if (aborted()) return
      if (source) {
        record.source = source
        log('Anot resolved the selected reply to its source chat.')
      } else {
        record.sourceError = t('error.sourceUnresolved')
      }
    } catch (error) {
      if (aborted() || error.name === 'AbortError') return
      log('Anot source lookup: ' + error.message)
      record.sourceError = t('error.sourceUnresolved')
    }
    if (aborted()) return
    try {
      const records = await notes.loaded
      if (aborted()) return
      if (records.includes(record)) await notes.save()
    } catch (error) {
      log('Anot source save: ' + error.message)
    }
    if (!aborted()) update(record)
  }

  async function capture(automatic) {
    if (capturing || platform.selection.opening) throw new Error(t('error.popupBusy'))
    capturing = true
    try {
      await platform.selection.watch(getAutoEnabled())
      const clipboard = automatic ?? await platform.selection.readSelection()
      if (typeof clipboard.text !== 'string' || !clipboard.text.trim() || clipboard.changeCount === lastCount) {
        throw new Error(t('error.copyOnSelect'))
      }
      const record = { id: randomUUID(), quote: clipboard.text, draft: '', turns: [] }
      const context = orca.host.call('workspace.readContext').catch((error) => {
        log('Anot workspace context: ' + error.message)
        return null
      })
      const placement = automatic && {
        generation: automatic.generation, appPID: automatic.appPID, x: automatic.x, y: automatic.y
      }
      let displayed
      try {
        displayed = await open(record, placement)
      } catch (error) {
        if (activeRecord === record) activeRecord = undefined
        throw error
      }
      if (displayed === false) {
        if (activeRecord === record) activeRecord = undefined
        return null
      }
      lastCount = clipboard.changeCount
      const records = await notes.loaded
      // The popup can send or save a draft before source resolution finishes, so
      // the new record must join the store as soon as it is displayed.
      if (!records.includes(record)) records.push(record)
      log('Anot rendered and opened its popup.')
      const controller = new AbortController()
      sourceControllers.add(controller)
      void resolveSource(record, context, controller.signal)
        .finally(() => sourceControllers.delete(controller))
      return { id: record.id, characters: record.quote.length }
    } finally {
      capturing = false
      if (pendingAuto) void startAuto()
    }
  }

  async function saveHighlight(record, value) {
    if (record.turns?.length) throw new Error(t('error.highlightHasTurns'))
    record.kind = 'highlight'
    record.color = HIGHLIGHT_COLORS.has(value) ? value : 'warning'
    record.draft = ''
    const records = await notes.loaded
    if (!records.includes(record)) records.push(record)
    await notes.save()
    platform.selection.hide()
    if (activeRecord === record) activeRecord = undefined
    log('Anot saved a standalone highlight in ' + record.color + '.')
  }

  async function startAuto() {
    if (processingAuto || capturing || platform.selection.opening || closed) return
    processingAuto = true
    try {
      // Keep the latest selection instead of dropping it while a popup is opening.
      while (pendingAuto && getAutoEnabled() && !closed) {
        const event = pendingAuto
        pendingAuto = undefined
        try {
          await capture(event)
        } catch (error) {
          log('Anot automatic capture: ' + error.message)
        }
      }
    } finally {
      processingAuto = false
    }
  }

  async function handle(event) {
    if (event.type === 'autoSelection') {
      log('Anot received a new clipboard selection.')
      if (getAutoEnabled()) {
        pendingAuto = event
        void startAuto()
      }
      return
    }
    const record = activeRecord
    if (event.type !== 'action' || !record || record.id !== event.id) return
    if (event.action === 'draft') {
      record.draft = typeof event.text === 'string' ? event.text : ''
      clearTimeout(draftTimer)
      draftTimer = setTimeout(async () => {
        try {
          if (!closed && (await notes.loaded).includes(record)) await notes.save()
        } catch (error) {
          log('Anot draft save: ' + error.message)
        }
      }, 250)
      return
    }
    if (event.action === 'highlight') {
      await saveHighlight(record, event.color)
      return
    }
    if (sideChats.busy(record.id)) return
    if (event.action === 'send' && actionModes.has(event.mode)) {
      await sideChats.send(record, event.mode, event.text)
    }
  }

  return {
    get active() { return activeRecord },
    get opening() { return platform.selection.opening },
    open,
    update,
    capture,
    handle,
    async settle() {
      while (platform.selection.opening) await new Promise((resolve) => setTimeout(resolve, 50))
    },
    hide: () => platform.selection.hide(),
    close(record) {
      if (activeRecord !== record) return
      platform.selection.hide()
      activeRecord = undefined
    },
    refresh() {
      if (!activeRecord) return
      if (activeRecord.sourceError) activeRecord.sourceError = t('error.sourceUnresolved')
      update(activeRecord)
    },
    async dispose() {
      closed = true
      for (const controller of sourceControllers) controller.abort()
      sourceControllers.clear()
      clearTimeout(draftTimer)
      pendingAuto = undefined
      activeRecord = undefined
    }
  }
}
