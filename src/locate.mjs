import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { translator } from './i18n.mjs'

const exec = promisify(execFile)
const nativeSource = fileURLToPath(new URL('../native/Locate.swift', import.meta.url))

let build

function parsed(stdout) {
  const line = String(stdout ?? '').trim().split('\n').reverse().find((value) => value.startsWith('{'))
  if (!line) return null
  try { return JSON.parse(line) } catch { return null }
}

async function compile(log, t) {
  if (!build) {
    build = (async () => {
      const dir = await mkdtemp(join(tmpdir(), 'anot-locate-'))
      try {
        const executable = join(dir, 'AnotLocate')
        await exec('/usr/bin/xcrun', ['swiftc', nativeSource, '-o', executable], { timeout: 45_000 })
        return { dir, executable }
      } catch (error) {
        await rm(dir, { recursive: true, force: true })
        log('Anot locator build: ' + (error.stderr || error.message))
        throw new Error(t('error.locatorCompile'))
      }
    })().catch((error) => { build = undefined; throw error })
  }
  return build
}

export async function disposeLocator() {
  const result = build && await build.catch(() => undefined)
  build = undefined
  if (result) await rm(result.dir, { recursive: true, force: true })
}

export async function checkLocatorSupport({ log = () => {}, t = translator('zh-CN') } = {}) {
  if (process.platform !== 'darwin') {
    return { ok: false, accessibility: false, error: t('error.locatorMacOnly') }
  }
  const { executable } = await compile(log, t)
  let stdout
  try {
    ;({ stdout } = await exec(executable, ['--check'], { timeout: 20_000, maxBuffer: 100_000 }))
  } catch (error) {
    throw new Error(t('error.locatorCheck'))
  }
  const result = parsed(stdout)
  if (!result?.ok) throw new Error(t('error.locatorInvalid'))
  return { ok: true, accessibility: result.accessibility === true }
}

export async function currentChatTitle({ log = () => {}, t = translator('zh-CN') } = {}) {
  if (process.platform !== 'darwin') return { title: null }
  const { executable } = await compile(log, t)
  let stdout
  try {
    ;({ stdout } = await exec(executable, ['--current-title'], { timeout: 10_000, maxBuffer: 100_000 }))
  } catch (error) {
    throw new Error(t('error.currentChatUnreadable'))
  }
  const result = parsed(stdout)
  if (!result?.ok) throw new Error(t('error.currentChatUnreadable'))
  return { title: typeof result.title === 'string' && result.title ? result.title : null }
}

// A native chat renders each paragraph as its own Accessibility text element.
// Locate the first substantial paragraph instead of a quote that spans several
// elements, which the AX range API cannot measure or select as one unit.
export function locatorQuote(quote) {
  const text = String(quote ?? '').trim()
  if (!text) return ''
  const paragraphs = text.split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean)
  const units = paragraphs.length > 1
    ? paragraphs
    : text.split('\n').map((part) => part.trim()).filter(Boolean)
  const unit = units.find((part) => part.length >= 12) ??
    units.reduce((best, part) => part.length > best.length ? part : best, units[0] ?? text)
  return unit.slice(0, 300)
}

export async function locateInOrca({ anchor, quote, title, question, questionIndex, signal,
  log = () => {}, t = translator('zh-CN') }) {
  if (process.platform !== 'darwin') throw new Error(t('error.locatorMacOnly'))
  if (typeof quote !== 'string' || !quote.trim()) throw new Error(t('error.noteQuoteMissing'))
  if (signal?.aborted) throw Object.assign(new Error('Locate cancelled.'), { name: 'AbortError' })
  const target = locatorQuote(quote)
  const { executable } = await compile(log, t)
  let stdout
  try {
    ;({ stdout } = await exec(executable,
      [anchor || target, target, title || '', question || '', String(questionIndex || 0)],
      { timeout: 45_000, maxBuffer: 1_000_000, signal }))
  } catch (error) {
    if (error.name === 'AbortError' || signal?.aborted) throw error
    const detail = parsed(error.stdout)
    log('Anot locator exit ' + (error.code ?? error.signal ?? '?') +
      (detail?.error ? ': ' + detail.error : ''))
    if (error.killed || error.signal) throw new Error(t('error.locateTimeout'))
    if (error.code === 7) throw new Error(t('error.locateFailed'))
    if (error.code === 5) throw new Error(t('error.sourceChatInactive'))
    if (error.code === 4) throw new Error(t('error.notFoundInSource'))
    if (error.code === 3) throw new Error(t('error.locateChatMissing'))
    if (error.code === 2) throw new Error(t('error.orcaNotRunning'))
    throw new Error(t('error.locateFailed'))
  }
  const result = parsed(stdout)
  if (!result) throw new Error(t('error.locateInvalid'))
  if (!result.ok) throw new Error(t('error.notFoundInSource'))
  return result
}
