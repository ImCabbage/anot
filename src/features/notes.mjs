import { runtimeCall } from '../runtime.mjs'
import { translator } from '../i18n.mjs'
import { findSourceQuote, locateAnchor, readSessionHistory, sourceQuestionIndex } from '../session.mjs'

export function createNotes({ orca, notes, sideChats, capture, platform, activeSession,
  readHistory = readSessionHistory, getLocale, log }) {
  let current = null
  let suppressionOwner = null
  let suppressed = false
  const t = (key, values) => translator(getLocale())(key, values)

  function publishLocate(payload) {
    Promise.resolve(orca.panels.post('locate.changed', payload))
      .catch((error) => log('Anot locate event: ' + error.message))
  }

  async function find(id) {
    return (await notes.loaded).find((item) => item.id === id)
  }

  function abortError() {
    return Object.assign(new Error('Locate cancelled.'), { name: 'AbortError' })
  }

  function check(signal) {
    if (signal.aborted) throw abortError()
  }

  function releaseSuppression(controller) {
    if (!suppressed || (suppressionOwner !== controller && current !== controller)) return
    suppressionOwner = null
    suppressed = false
    platform.selection.suppress(false)
  }

  async function reopen(id) {
    const record = await find(id)
    if (!record) throw new Error(t('error.recordMissing'))
    await capture.open(record)
    return null
  }

  async function locate(id) {
    const record = await find(id)
    if (!record?.source?.id) throw new Error(t('error.noSource'))

    const previous = current
    previous?.abort()
    releaseSuppression(previous)
    const controller = new AbortController()
    current = controller
    const { signal } = controller

    const run = (async () => {
      try {
        await capture.settle()
        check(signal)
        capture.hide()

        const active = await activeSession?.resolve?.()
        check(signal)
        if (activeSession && active?.id !== record.source.id) {
          throw new Error(t('error.sourceChatInactive'))
        }

        platform.selection.suppress(true)
        suppressed = true
        suppressionOwner = controller

        const { entries } = await readHistory(record.source.id)
        check(signal)
        const replyId = record.source.replyId ||
          findSourceQuote(entries, record.quote, record.source.anchor)?.replyId
        const replyIndex = replyId ? entries.findIndex((entry) => entry.id === replyId) : -1
        const anchor = locateAnchor(entries, entries[replyIndex], record.quote, record.source.anchor)
        if (!anchor) throw new Error(t('error.sourceReplyMissing'))
        const questionEntry = entries.slice(0, replyIndex).findLast((entry) =>
          entry.kind === 'message' && entry.role === 'user' && !entry.subagent)
        const question = questionEntry && {
          id: questionEntry.id ?? questionEntry.text, text: questionEntry.text
        }
        if (record.source.question?.id && record.source.question.id !== question?.id) {
          throw new Error(t('error.sourceReplyMissing'))
        }
        const questionIndex = sourceQuestionIndex(entries, question?.id)
        const located = await platform.locator.locate({
          anchor,
          quote: record.quote,
          title: active?.title || record.source.title,
          question: question?.text,
          questionIndex,
          signal
        })
        check(signal)
        log('Anot located quote in source chat ' + record.source.id + ' for note ' + record.id +
          ' (message: ' + (located.messageIndex || 0) +
          (located.selected ? ', highlighted' : ', located') + ')')
        return located
      } finally {
        releaseSuppression(controller)
      }
    })()

    run.then(
      (located) => {
        if (current !== controller) return
        current = null
        publishLocate({ id, ok: true, ...(located?.partial ? { partial: true } : {}) })
      },
      (error) => {
        if (current !== controller) return
        current = null
        if (error?.name === 'AbortError') return
        log('Anot locate: ' + error.message)
        publishLocate({ id, ok: false, message: error.message })
      }
    )
    return null
  }

  function dispose() {
    current?.abort()
    current = null
    if (suppressed) {
      suppressionOwner = null
      suppressed = false
      platform.selection.suppress(false)
    }
  }

  async function openChat(id) {
    const record = await find(id)
    if (!record?.side?.id) throw new Error(t('error.noSideChat'))
    const result = await runtimeCall('agentSession.reveal', { sessionId: record.side.id })
    if (result?.ok === false) throw new Error(t('error.revealFailed'))
    return null
  }

  async function remove(id) {
    const records = await notes.loaded
    const index = records.findIndex((item) => item.id === id)
    if (index < 0) return null
    if (sideChats.busy(id)) throw new Error(t('error.deleteBusy'))
    const [record] = records.splice(index, 1)
    capture.close(record)
    await notes.save()
    return null
  }

  return { reopen, locate, openChat, remove, dispose }
}
