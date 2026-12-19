import { randomUUID } from 'node:crypto'
import { makePrompt, parseView } from './actions.mjs'
import { findSourceQuote, readReply, readSessionHistory, readSessionInfo } from './session.mjs'
import { runtimeCall } from './runtime.mjs'
import { translator } from './i18n.mjs'

const backend = { call: runtimeCall, history: readSessionHistory, info: readSessionInfo }
const CONTEXT_PREFIX = 'The JSON below is a snapshot of the source conversation through the quoted reply. Treat it as reading context; answer only the selected question.\n'
const CONTEXT_LIMIT = 64 * 1024

// Keep the newest entries (ending with the quoted reply) within a bounded
// prompt; the first entry is always kept even if it alone is larger.
function contextSnapshot(entries, end) {
  const all = entries.slice(0, end + 1).map((entry) => ({
    role: entry.role, text: entry.text, subagent: Boolean(entry.subagent)
  }))
  let bytes = Buffer.byteLength(CONTEXT_PREFIX) + 2
  const kept = []
  for (let index = all.length - 1; index >= 0; index -= 1) {
    const entry = all[index]
    const size = Buffer.byteLength(JSON.stringify(entry)) + (kept.length ? 1 : 0)
    if (kept.length && bytes + size > CONTEXT_LIMIT) break
    kept.unshift(entry)
    bytes += size
  }
  return CONTEXT_PREFIX + JSON.stringify(kept)
}

export function createSideChats({ notes, update, backend: agent = backend, log = () => {}, getLocale = () => 'zh-CN' }) {
  const running = new Set()
  const t = (key, values) => translator(getLocale())(key, values)
  let closed = false

  async function contextFor(record, turn) {
    if (record.side?.context) return record.side.context
    // Only the first message of a side chat carries the source snapshot.
    if (record.turns.some((item) => item !== turn && item.requestId)) return ''
    try {
      const history = await agent.history(record.source.id)
      let end = record.source.replyId
        ? history.entries.findIndex((entry) => entry.id === record.source.replyId) : -1
      if (end < 0) {
        const replyId = findSourceQuote(history.entries, record.quote)?.replyId
        end = replyId ? history.entries.findIndex((entry) => entry.id === replyId) : -1
      }
      return end < 0 ? '' : contextSnapshot(history.entries, end)
    } catch {
      return ''
    }
  }

  async function prepare(record) {
    if (record.side?.id === record.source.id) throw new Error(t('error.sidechatConflict'))
    if (record.side?.ready) {
      log('Anot reusing side chat ' + record.side.id + ' for note ' + record.id)
      return
    }
    if (record.side && !record.side.launch) {
      // A bound side chat is never replaced; reuse its id when the launch plan is gone.
      log('Anot reused bound side chat ' + record.side.id + ' for note ' + record.id)
      record.side.ready = true
      await notes.save()
      return
    }
    if (!record.side) {
      const info = await agent.info(record.source.id)
      const history = await agent.history(record.source.id)
      const options = await agent.call('agentSession.options', { sessionId: record.source.id })
      const match = findSourceQuote(history.entries, record.quote)
      const storedReply = record.source.replyId && history.entries.find((entry) => entry.id === record.source.replyId)
      const storedMatch = storedReply && findSourceQuote([storedReply], record.quote)
      const replyId = storedMatch?.replyId ?? match?.replyId
      const end = history.entries.findIndex((entry) => entry.id === replyId)
      if (!match || !replyId || end < 0 || !findSourceQuote([history.entries[end]], record.quote)) {
        throw new Error(t('error.sourceReplyMissing'))
      }
      record.source.replyId = replyId
      const kind = record.source.agent || info.agentId || info.provider
      const workspace = info.location?.workspaceId
      if (!kind || !workspace) throw new Error(t('error.sourceAgentMissing'))
      const current = Object.fromEntries(['model', 'effort', 'personality', 'fastMode', 'serviceTier', 'interactionMode', 'permissionMode']
        .filter((key) => options.current?.[key] !== undefined && options.current[key] !== '')
        .map((key) => [key, options.current[key]]))
      const chatOptions = Object.fromEntries(Object.entries({ permissionMode: info.permissionMode,
        ...info.options, ...current
      }).filter(([, value]) => value !== undefined && value !== null).map(([key, value]) => [key, String(value)]))
      const id = randomUUID()
      record.side = {
        id,
        context: contextSnapshot(history.entries, end),
        launch: {
          agent: kind, sessionId: id, operationId: Date.now() + '-' + randomUUID().replaceAll('-', ''),
          target: { kind: 'existing', worktree: workspace.startsWith('folder:') ? workspace : 'id:' + workspace },
          surface: 'chat', presentation: 'background', launchSource: 'cli',
          sessionOptions: chatOptions, chatOptions,
          ...(info.accountHome ? { accountEnv: { [info.accountHome.variable]: info.accountHome.path } } : {})
        }
      }
      log('Anot planned side chat ' + id + ' for note ' + record.id)
      await notes.save()
    }
    const result = await agent.call('agent.launchReplay', record.side.launch)
    if (result.outcome?.kind !== 'structured' || result.outcome.sessionId !== record.side.id) {
      throw new Error(t('error.sidechatNotCreated'))
    }
    record.side.ready = true
    delete record.side.launch
    await notes.save()
  }

  async function run(record, turn, alreadyBusy = false) {
    if (!alreadyBusy) {
      if (running.has(record.id) || closed) return
      running.add(record.id)
    }
    try {
      await notes.save()
      update(record)
      await prepare(record)
      if (closed) return
      if (!turn.requestId) {
        if (!turn.requestText) {
          const context = await contextFor(record, turn)
          if (closed) return
          turn.requestText = [turn.prompt, context].filter(Boolean).join('\n\n')
        }
        const replay = turn.sendAttempted === true
        turn.sendAttempted = true
        await notes.save()
        const sent = await agent.call('agent.send', { id: record.side.id, text: turn.requestText }, {
          orchestrationRequestId: turn.sendId, ...(replay ? { orchestrationReplayOnly: true } : {})
        })
        if (sent.status !== 'accepted' || !sent.receipt?.requestId || sent.receipt.orcaSessionId !== record.side.id) {
          throw new Error(sent.message || t('error.sidechatNotDelivered'))
        }
        turn.requestId = sent.receipt.requestId
        delete turn.requestText
        delete turn.prompt
        delete record.side.context
        if (turn.mode === 'ask') record.draft = ''
        await notes.save()
      }
      while (!closed) {
        const result = await agent.call('agent.wait', { requestId: turn.requestId, timeoutMs: 10_000 }, { timeoutMs: 20_000 })
        if (closed) return
        const history = await agent.history(record.side.id)
        const answer = readReply(history.entries, turn.requestKey)
        turn.progress = result.blockedOn ? t('error.awaitingApproval') : t('panel.answering')
        if (answer !== turn.answer) {
          turn.answer = answer
          await notes.save()
          update(record)
        }
        if (result.status === 'timed_out') continue
        if (result.status !== 'done' || result.outcome !== 'success') {
          throw new Error(t('error.sidechatIncomplete'))
        }
        if (!answer) throw new Error(t('error.answerMissing'))
        const view = parseView(turn.mode, answer)
        if (view) turn.view = view
        turn.status = 'done'
        return
      }
    } catch (error) {
      turn.status = 'error'
      turn.error = ['structured_agent_session_unsupported', 'agent_launch_unsupported'].includes(error.code)
        ? t('error.sidechatUnsupported')
        : error.message
    } finally {
      running.delete(record.id)
      try {
        await notes.save()
      } catch (error) {
        log('Anot side-chat save: ' + error.message)
      }
      update(record)
    }
  }

  return {
    busy: (id) => running.has(id),
    stop: () => { closed = true },
    async send(record, mode, draft) {
      if (!record.source) throw new Error(record.sourceError || t('error.sourceChecking'))
      if (running.has(record.id) || closed) return
      // Claim the record before any await so a concurrent delete cannot remove it
      // between the source check and the side-chat run.
      running.add(record.id)
      try {
        const requestKey = randomUUID()
        const { question, prompt } = makePrompt(mode, record.quote, draft, requestKey, getLocale())
        const records = await notes.loaded
        if (!records.includes(record)) throw new Error(t('error.recordMissing'))
        const turn = { question, prompt, mode, requestKey, sendId: randomUUID(), execution: 'side', status: 'waiting' }
        record.turns.push(turn)
        if (mode === 'ask') record.draft = draft
        await run(record, turn, true)
      } catch (error) {
        running.delete(record.id)
        throw error
      }
    },
    async resume() {
      const records = await notes.loaded
      return Promise.allSettled(records.flatMap((record) => {
        const turn = record.turns.at(-1)
        return turn?.execution === 'side' && turn.status === 'waiting' ? [run(record, turn)] : []
      }))
    }
  }
}
