import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { translator } from './i18n.mjs'

const exec = promisify(execFile)
const nativeSource = fileURLToPath(new URL('../native/Popup.swift', import.meta.url))
const clipboardSource = fileURLToPath(new URL('../native/SelectionClipboard.swift', import.meta.url))
const popupPage = fileURLToPath(new URL('../native/popup.html', import.meta.url))

export function createPopup({ log, onEvent, t = translator('zh-CN') }) {
  const pending = new Map()
  let compile
  let helper
  let closed = false
  let watching = false
  let watchWanted = false
  let restartTimer
  let restartAttempts = 0
  let suppressed = false

  function scheduleRestart() {
    if (restartTimer || restartAttempts >= 5 || closed || !watchWanted) return
    restartAttempts += 1
    const delay = Math.min(1000 * restartAttempts, 5000)
    restartTimer = setTimeout(async () => {
      restartTimer = undefined
      if (closed || !watchWanted) return
      try {
        await start()
        if (closed || !watchWanted || watching) return
        watching = true
        send({ type: 'suppress', enabled: suppressed })
        send({ type: 'watch', enabled: true })
        log('Anot selection monitor restarted.')
      } catch (error) {
        log('Anot popup restart: ' + error.message)
        scheduleRestart()
      }
    }, delay)
    restartTimer.unref?.()
  }

  function send(message) {
    if (!helper || helper.exitCode !== null || helper.stdin.destroyed) return
    helper.stdin.write(JSON.stringify(message) + '\n')
  }

  async function start() {
    if (closed) throw new Error(t('error.pluginUnloaded'))
    if (process.platform !== 'darwin') throw new Error(t('error.popupMacOnly'))
    if (!compile) {
      compile = (async () => {
        const dir = await mkdtemp(join(tmpdir(), 'anot-popup-'))
        try {
          const executable = join(dir, 'AnotPopup')
          await exec('/usr/bin/xcrun', ['swiftc', nativeSource, clipboardSource, '-o', executable], { timeout: 45_000 })
          return { dir, executable }
        } catch (error) {
          await rm(dir, { recursive: true, force: true })
          log('Anot Swift build: ' + (error.stderr || error.message))
          throw new Error(t('error.popupCompile'))
        }
      })().catch((error) => { compile = undefined; throw error })
    }
    const { executable } = await compile
    if (closed) throw new Error(t('error.pluginUnloaded'))
    if (helper) return
    const child = spawn(executable, [popupPage], { stdio: ['pipe', 'pipe', 'pipe'] })
    helper = child
    const stopped = () => {
      if (helper !== child) return
      helper = undefined
      watching = false
      for (const request of pending.values()) request.reject(new Error(t('error.popupExited')))
      if (watchWanted && !closed) scheduleRestart()
    }
    child.on('error', stopped)
    child.on('exit', stopped)
    child.stdin.on('error', stopped)
    child.stderr.on('data', (text) => log('Anot AppKit: ' + String(text).trim()))
    createInterface({ input: child.stdout }).on('line', (line) => {
      let event
      try { event = JSON.parse(line) } catch { return }
      const response = ['shown', 'windowError', 'dismissed'].includes(event.type) ? 'shown' : event.type
      const request = pending.get(response)
      if (request && (response !== 'shown' || request.id === event.requestId)) {
        if (event.type === 'windowError') request.reject(new Error(t('error.popupRender')))
        else request.resolve(response === 'clipboard' ? event : event.type !== 'dismissed')
        return
      }
      if (event.type === 'watchStatus') {
        if (!event.enabled) watching = false
        else restartAttempts = 0
        log(event.enabled ? 'Anot selection monitor started.' : 'Anot selection monitor unavailable.')
        return
      }
      Promise.resolve().then(() => onEvent(event)).catch((error) => {
        send({ type: 'notice', message: error.message })
        log('Anot action: ' + error.message)
      })
    })
  }

  async function request(response, message, timeout, timeoutMessage) {
    await start()
    if (pending.has(response)) throw new Error(t('error.popupBusy'))
    const id = randomUUID()
    let timer
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeout)
        pending.set(response, { id, resolve, reject })
        send({ ...message, requestId: id })
      })
    } finally {
      clearTimeout(timer)
      pending.delete(response)
    }
  }

  return {
    send,
    get opening() { return pending.has('shown') },
    suppress(enabled) {
      suppressed = enabled
      send({ type: 'suppress', enabled })
    },
    readSelection: () => request('clipboard', { type: 'capture' }, 5000, t('error.selectionTimeout')),
    show: async (record, busy, automatic, strings) => {
      try {
        return await request('shown', { type: 'state', record, busy, automatic, strings },
          8000, t('error.popupTimeout'))
      } catch (error) {
        // A late native render must not leave an orphan popup whose actions are ignored.
        send({ type: 'hide' })
        throw error
      }
    },
    async watch(enabled) {
      watchWanted = enabled
      if (enabled) restartAttempts = 0
      if (restartTimer) {
        clearTimeout(restartTimer)
        restartTimer = undefined
      }
      if (enabled) await start()
      if (watching === enabled) return
      watching = enabled
      send({ type: 'suppress', enabled: suppressed })
      send({ type: 'watch', enabled })
    },
    async dispose() {
      closed = true
      watchWanted = false
      if (restartTimer) {
        clearTimeout(restartTimer)
        restartTimer = undefined
      }
      helper?.kill()
      if (compile) {
        const result = await compile.catch(() => undefined)
        if (result) await rm(result.dir, { recursive: true, force: true })
      }
    }
  }
}
