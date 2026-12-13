import { translator } from '../i18n.mjs'

export function createSetup({ orca, platform, getLocale, log }) {
  let autoEnabled = false
  let setupDone = false
  const t = (key, values) => translator(getLocale())(key, values)

  async function updateStatusBar(enabled) {
    await orca.host.call('statusBar.update', {
      id: 'autopopup',
      text: enabled ? t('status.enabled') : t('status.disabled'),
      tone: enabled ? 'accent' : 'neutral',
      tooltip: enabled ? t('status.enabledTooltip') : t('status.disabledTooltip')
    }).catch((error) => log('Anot status bar: ' + error.message))
  }

  function publish(event, payload) {
    Promise.resolve(orca.panels.post(event, payload))
      .catch((error) => log('Anot setup event: ' + error.message))
  }

  function publishAuto(enabled) {
    publish('auto.changed', { enabled })
  }

  function publishSetup() {
    publish('setup.changed', { needed: !setupDone })
  }

  async function applyAuto(enabled) {
    await platform.selection.watch(enabled)
    autoEnabled = enabled
    await updateStatusBar(enabled)
    publishAuto(enabled)
  }

  async function isAcknowledged(id) {
    const key = id === 'copy' ? 'copyOnSelectAcknowledged' : 'setupAck.' + id
    return orca.storage.get(key).then((value) => value === true).catch(() => false)
  }

  async function snapshot() {
    if (!platform.supported) {
      return { needed: !setupDone, supported: false, platform: platform.id, steps: [] }
    }
    const checks = await platform.setup.probe()
    const steps = platform.setup.specifications
      .map((spec) => ({
        id: spec.id,
        order: spec.order,
        title: t(spec.title),
        description: t(spec.description),
        done: checks[spec.id] === true,
        actions: spec.actions.map((action) => ({
          kind: action.kind,
          ...(action.target === undefined ? {} : { target: action.target }),
          label: t(action.label)
        }))
      }))
    steps.push({
      id: 'copy', order: 20,
      title: t('setup.copy.title'), description: t('setup.copy.description'),
      done: await isAcknowledged('copy'),
      actions: [{ kind: 'ack', target: 'copy', label: t('setup.copy.ack') }]
    })
    steps.sort((a, b) => a.order - b.order)
    return {
      needed: !setupDone || steps.some((step) => !step.done),
      supported: true,
      platform: platform.id,
      steps
    }
  }

  // A failed probe or build is an environment problem, not a user preference:
  // keep persisted state so the next start can recover on its own.
  async function fail(error) {
    autoEnabled = false
    await updateStatusBar(false)
    publishAuto(false)
    throw error
  }

  async function enable() {
    let state
    try {
      state = await snapshot()
    } catch (error) {
      await fail(error)
    }
    if (!state.supported) await fail(new Error(t('error.unsupportedPlatform')))
    const pending = state.steps.filter((step) => !step.done)
    if (pending.length > 0) {
      // Surface the step list again without discarding the saved onboarding state.
      publish('setup.changed', { needed: true })
      await fail(new Error(t('error.pendingSetup', { steps: pending.map((step) => step.title).join(', ') })))
    }
    await applyAuto(true)
    setupDone = true
    await orca.storage.set('autoSelection', true)
    await orca.storage.set('setupDone', true)
    publishSetup()
    return autoEnabled
  }

  async function disable() {
    await applyAuto(false)
    await orca.storage.set('autoSelection', false)
    return autoEnabled
  }

  async function acknowledge(id) {
    const state = await snapshot()
    const step = state.steps.find((item) => item.id === id)
    if (!step?.actions.some((action) => action.kind === 'ack')) {
      throw new Error(t('error.unknownSetupStep'))
    }
    await orca.storage.set(id === 'copy' ? 'copyOnSelectAcknowledged' : 'setupAck.' + id, true)
    return snapshot()
  }

  async function openTarget(target) {
    if (!platform.supported) throw new Error(t('error.unsupportedPlatform'))
    const allowed = new Set(platform.setup.specifications.flatMap((spec) =>
      spec.actions.filter((action) => action.kind === 'open').map((action) => action.target)))
    if (!allowed.has(target)) throw new Error(t('error.unknownSetupTarget'))
    try {
      await platform.setup.open(target)
    } catch (error) {
      log('Anot setup open: ' + error.message)
      throw new Error(target === 'toolchain' ? t('error.openToolchain') : t('error.generic'))
    }
  }

  async function initialize() {
    try {
      const [enabled, done] = await Promise.all([
        orca.storage.get('autoSelection').catch(() => false),
        orca.storage.get('setupDone').catch(() => false)
      ])
      setupDone = done === true
      await applyAuto(setupDone && enabled === true)
      publishSetup()
    } catch (error) {
      log('Anot automatic selection: ' + error.message)
      await fail(error).catch(() => {})
    }
  }

  return {
    get enabled() { return autoEnabled },
    get setupDone() { return setupDone },
    snapshot,
    enable,
    disable,
    acknowledge,
    openTarget,
    initialize,
    async setAuto(enabled) {
      return enabled ? enable() : disable()
    },
    async refreshStatusBar() {
      await updateStatusBar(autoEnabled)
    }
  }
}
