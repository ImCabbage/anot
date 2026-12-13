import { resolveLocale, translator } from './i18n.mjs'
import { createRecordStore } from './records.mjs'
import { createSideChats } from './sidechat.mjs'
import { createPlatform } from './platform/index.mjs'
import { createSetup } from './features/setup.mjs'
import { createCapture } from './features/capture.mjs'
import { createNotes } from './features/notes.mjs'
import { createSession } from './features/session.mjs'

let stop

export default function activate(orca) {
  const log = (message) => orca.log(message)
  const notes = createRecordStore(orca)
  let locale = resolveLocale(Intl.DateTimeFormat().resolvedOptions().locale)
  let localeStored = false
  const t = (key, values) => translator(locale)(key, values)
  let capture
  let setup

  const platform = createPlatform({
    log,
    t,
    onEvent: (event) => capture?.handle(event)
  })
  const sideChats = createSideChats({
    notes,
    log,
    getLocale: () => locale,
    update: (record) => capture?.update(record)
  })
  capture = createCapture({
    orca, platform, notes, sideChats,
    getAutoEnabled: () => setup?.enabled === true,
    getLocale: () => locale,
    log
  })
  setup = createSetup({ orca, platform, getLocale: () => locale, log })
  const activeSession = createSession({ platform, orca, getLocale: () => locale, log })
  const recordActions = createNotes({
    orca, notes, sideChats, capture, platform, activeSession,
    getLocale: () => locale, log
  })
  const ready = orca.storage.get('locale').catch(() => null).then((stored) => {
    if (typeof stored === 'string' && stored) {
      locale = resolveLocale(stored)
      localeStored = true
    }
    return setup.initialize()
  })

  async function notify(error) {
    log('Anot error: ' + error.message)
    await orca.host.call('notifications.show', {
      title: t('app.notificationTitle'), body: error.message
    }).catch((notifyError) => log('Anot notification: ' + notifyError.message))
  }

  orca.commands.register('anot.capture', async () => {
    await ready
    try { await capture.capture() } catch (error) { await notify(error) }
  })
  orca.commands.register('anot.toggle', async () => {
    await ready
    try { await setup.setAuto(!setup.enabled) } catch (error) { await notify(error) }
  })

  orca.panels.handle('setLocale', async ({ locale: next, persist }) => {
    await ready
    if (!persist && localeStored) return { locale }
    const resolved = resolveLocale(next)
    if (persist) {
      localeStored = true
      await orca.storage.set('locale', resolved)
    }
    if (resolved !== locale) {
      locale = resolved
      await setup.refreshStatusBar()
      capture.refresh()
    }
    return { locale }
  })
  orca.panels.handle('records', notes.list)
  orca.panels.handle('auto', async () => {
    await ready
    return { enabled: setup.enabled }
  })
  orca.panels.handle('session', activeSession.resolve)
  orca.panels.handle('setup', async () => {
    await ready
    return setup.snapshot()
  })
  orca.panels.handle('acknowledgeSetup', async ({ step }) => {
    await ready
    return setup.acknowledge(step)
  })
  orca.panels.handle('setAuto', async ({ enabled }) => {
    await ready
    return { enabled: await setup.setAuto(Boolean(enabled)) }
  })
  orca.panels.handle('openSetup', async ({ target }) => {
    await ready
    return setup.openTarget(target)
  })
  orca.panels.handle('reopen', ({ id }) => recordActions.reopen(id))
  orca.panels.handle('locate', ({ id }) => recordActions.locate(id))
  orca.panels.handle('openChat', ({ id }) => recordActions.openChat(id))
  orca.panels.handle('delete', ({ id }) => recordActions.remove(id))

  stop = async () => {
    sideChats.stop()
    recordActions.dispose()
    await capture.dispose()
    await platform.selection.dispose()
    await platform.locator.dispose()
  }
  void ready.then(() => sideChats.resume())
    .catch((error) => log('Anot side-chat recovery: ' + error.message))
}

export async function deactivate() {
  await stop?.()
}
