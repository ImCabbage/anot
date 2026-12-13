import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { orcaAppPath } from './orca-app.mjs'

const userDataPath = process.env.ORCA_USER_DATA_PATH ||
  join(homedir(), 'Library/Application Support/Orca')
const sessionDatabase = join(userDataPath, 'agent-session-domain.db')
const exec = promisify(execFile)
const appPath = orcaAppPath()
const bundledCli = appPath ? join(appPath, 'Contents/Resources/bin/orca') : 'orca'
const genericChatTitle = /^(主聊天|主对话|聊天|新聊天|新对话|主聊天室|main chat|new chat|chat)$/i

export function findActiveChat(agents, { title, workspaceId, workspaceName } = {}) {
  if (!Array.isArray(agents) || typeof title !== 'string' || !title.trim()) return null
  const chats = agents.filter((agent) => agent?.kind === 'chat' &&
    typeof agent.orcaSessionId === 'string')
  const scoped = workspaceId ? chats.filter((agent) => agent.worktreeId === workspaceId) : chats
  const exact = scoped.filter((agent) => agent.title === title)
  if (exact.length === 1) return exact[0]
  // Orca has used both folder:… and identity:… workspace ids. When a
  // non-generic tab title is unique, it still identifies the chat safely.
  if (!genericChatTitle.test(title.trim())) {
    const globalExact = chats.filter((agent) => agent.title === title)
    return globalExact.length === 1 ? globalExact[0] : null
  }
  if (exact.length > 1) return null
  const name = typeof workspaceName === 'string' ? workspaceName.trim() : ''
  if (name) {
    // Workspace ids can change shape between Orca releases. The workspace
    // name is still unique for bot main chats; require a unique match.
    const byTitle = chats.filter((agent) => agent.title === name)
    if (byTitle.length === 1) return byTitle[0]
    if (byTitle.length > 1) return null
    const byWorkspace = chats.filter((agent) => agent.workspace === name)
    if (byWorkspace.length === 1) return byWorkspace[0]
    if (byWorkspace.length > 1) return null
  }
  if (scoped.length === 1) return scoped[0]
  return null
}

function sessionKey(sessionId) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) throw new Error('Missing source session ID.')
  return "'" + sessionId.replaceAll("'", "''") + "'"
}

export async function readSessionInfo(sessionId, database = sessionDatabase) {
  const { stdout } = await exec('/usr/bin/sqlite3', ['-readonly', '-noheader', database,
    `SELECT record_json FROM agent_session_records WHERE session_id=${sessionKey(sessionId)}`])
  if (!stdout.trim()) throw new Error('The source session no longer exists.')
  return JSON.parse(stdout)
}

export async function readSessionHistory(sessionId, database = sessionDatabase, signal) {
  const id = sessionKey(sessionId)
  if (signal?.aborted) throw Object.assign(new Error('History read cancelled.'), { name: 'AbortError' })
  // shortcut: Orca 1.4.287's local journal schema, replace with public history pagination when available.
  const query = `
    SELECT json_object('epoch', s.epoch, 'id', i.item_id, 'payload', json(i.payload_json), 'root', i.root,
      'tail', (SELECT group_concat(text, '') FROM (
        SELECT text FROM journal_text_tail t
        WHERE t.session_id=i.session_id AND t.epoch=i.epoch AND t.item_id=i.item_id
          AND t.seq>i.revision ORDER BY t.seq
      )))
    FROM journal_chat_state s
    LEFT JOIN journal_items i ON i.session_id=s.session_id AND i.epoch=s.epoch
      AND i.hidden=0 AND i.kind='message' AND i.message_role IN ('user', 'assistant')
    WHERE s.session_id=${id}
    ORDER BY i.ordinal
  `
  const child = spawn('/usr/bin/sqlite3', ['-readonly', '-noheader', database, query], {
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let aborted = false
  const onAbort = () => {
    aborted = true
    child.kill()
  }
  if (signal) signal.addEventListener('abort', onAbort, { once: true })
  child.stderr.resume()
  const completed = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code) => {
      if (aborted || code === 0) resolve()
      else reject(new Error(`Could not read the full Orca conversation history (sqlite ${code}).`))
    })
  })
  void completed.catch(() => {})
  const entries = []
  let epoch
  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      const row = JSON.parse(line)
      epoch = row.epoch
      if (!row.payload) continue
      const { body } = row.payload
      if (body?.kind !== 'message' || !['user', 'assistant'].includes(body.role) || !Array.isArray(body.blocks)) {
        throw new Error("Orca's conversation store changed; the full history cannot be read.")
      }
      const text = body.blocks.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
      entries.push({ id: row.id, kind: 'message', role: body.role, text: text + (row.tail ?? ''), subagent: row.root === 0 })
    }
    await completed
  } finally {
    if (signal) signal.removeEventListener('abort', onAbort)
    child.kill()
  }
  if (aborted) throw Object.assign(new Error('History read cancelled.'), { name: 'AbortError' })
  if (epoch === undefined) throw new Error('Could not find the full source history. Select the text again.')
  return { entries }
}

export async function cli(args, { signal } = {}) {
  const executable = process.env.ORCA_CLI_COMMAND || bundledCli
  const options = { maxBuffer: 8 * 1024 * 1024, timeout: 55_000, signal }
  let stdout
  try {
    ;({ stdout } = await exec(executable, [...args, '--environment', 'local', '--json'], options))
  } catch (error) {
    if (error.name === 'AbortError' || signal?.aborted) throw error
    if (!error.stdout) throw new Error(`Orca returned no result (${error.code ?? 'unknown'}).`)
    stdout = error.stdout
  }
  let payload
  try { payload = JSON.parse(stdout) } catch { throw new Error('Orca returned invalid JSON.') }
  if (!payload.ok) throw new Error(`Orca request failed (${payload.error?.code ?? 'unknown'}).`)
  return payload.result
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function matchText(text) {
  return text.normalize('NFC').replace(/\s+/g, ' ').trim()
}

function uniqueIndex(text, target) {
  if (!target) return -1
  const first = text.indexOf(target)
  if (first < 0) return -1
  return text.indexOf(target, first + 1) < 0 ? first : -2
}

function renderedText(text) {
  return matchText(text
    .replace(/^[ \t]*```[^\n]*$/gm, '')
    .replace(/^[ \t]*(?:(?:#{1,6}|[-+*]|[0-9]+[.)])[ \t]+|>[ \t]?)+/gm, '')
    .replace(/!?\[([^\]\n]+)\]\([^\n)]*\)/g, '$1')
    .replace(/(`+)([^\n]+?)\1|(\*{1,3}|~~|(?<![\p{L}\p{N}])_{1,3})(?=\S)([^\n]+?)(?<=\S)\3/gu,
      (_, _code, code, _emphasis, emphasized) => code ?? emphasized))
}

export async function inferSourceChat(list, quote, readHistory, workspaceId, sideIds = new Set(), signal) {
  const agents = list?.agents
  if (!Array.isArray(agents) || list?.truncated || list?.hostScope?.omittedHostIds?.length ||
      !isText(quote) || signal?.aborted) return null
  const chats = agents.filter((agent) => agent.kind === 'chat' && !sideIds.has(agent.orcaSessionId))
  const scoped = workspaceId ? chats.filter((agent) => agent.worktreeId === workspaceId) : chats
  // If Orca changed the workspace id format it can match no agent. Fall back
  // to all chats; the unique reply match below still decides the source.
  const candidates = workspaceId && scoped.length === 0 ? chats : scoped
  // With no workspace context, only infer when every candidate belongs to one workspace.
  if (!workspaceId && new Set(candidates.map((agent) => agent.worktreeId ?? '')).size !== 1) return null
  const read = signal
    ? (id) => readHistory(id, undefined, signal)
    : (id) => readHistory(id)
  const sources = await Promise.all(candidates.filter((chat) => isText(chat.orcaSessionId)).map(async (chat) => {
    try {
      const history = await read(chat.orcaSessionId)
      const match = findSourceQuote(history.entries, quote)
      return match?.replyId ? { id: chat.orcaSessionId, title: chat.title || chat.agent || 'Orca chat',
        ...(chat.agent ? { agent: chat.agent } : {}), ...match } : null
    } catch {
      return null
    }
  }))
  const matched = sources.filter(Boolean)
  return matched.length === 1 ? matched[0] : null
}

export function findSourceQuote(entries, quote, savedAnchor, savedReplyId) {
  if (!isText(quote)) return null
  const selection = matchText(quote)
  const renderedSelection = renderedText(quote)
  const replies = []
  let question
  for (const entry of entries) {
    if (entry.kind !== 'message' || !isText(entry.text)) continue
    if (entry.role === 'user' && !entry.subagent) {
      question = { id: entry.id ?? entry.text, text: entry.text }
    }
    if (entry.role === 'assistant' &&
        (!savedReplyId || entry.id === savedReplyId) &&
        (matchText(entry.text).includes(selection) ||
         (renderedSelection && renderedText(entry.text).includes(renderedSelection)))) {
      replies.push({ entry, question })
    }
  }
  if (!replies.length) return null
  // Repeated words still identify a reply for follow-ups. Only a saved context can break a tie.
  const saved = isText(savedAnchor) ? matchText(savedAnchor) : ''
  const anchored = uniqueIndex(saved, selection) >= 0
    ? replies.filter(({ entry }) => renderedText(entry.text).includes(saved)) : []
  const candidates = anchored.length ? anchored : replies
  const reply = candidates.length === 1 ? candidates[0].entry : null
  const firstQuestion = candidates[0].question
  const sameQuestion = firstQuestion && candidates.every((item) => item.question === firstQuestion)
  const anchor = reply && (anchored.length && uniqueIndex(renderedText(reply.text), saved) >= 0
    ? saved : quoteContext(reply.text, quote)?.anchor)
  return { ...(sameQuestion ? { question: firstQuestion } : {}),
    ...(isText(reply?.id) ? { replyId: reply.id } : {}),
    ...(anchor ? { anchor } : {}) }
}

export function quoteContext(text, quote, radius = 12) {
  if (!isText(text) || !isText(quote)) return null
  const target = matchText(quote)
  const normalized = renderedText(text)
  const index = uniqueIndex(normalized, target)
  if (index === -2) return null
  if (index >= 0) {
    return { offset: index, anchor: normalized.slice(Math.max(0, index - radius),
      Math.min(normalized.length, index + target.length + radius)).trim() }
  }
  const raw = uniqueIndex(text, quote)
  if (raw < 0) return null
  const start = text.lastIndexOf('\n\n', raw)
  const end = text.indexOf('\n\n', raw + quote.length)
  const paragraph = text.slice(start >= 0 ? start + 2 : 0, end >= 0 ? end : text.length)
  const clean = renderedText(paragraph)
  const cleanIndex = uniqueIndex(clean, target)
  if (cleanIndex === -2) return null
  if (cleanIndex >= 0) {
    return { offset: raw, anchor: clean.slice(Math.max(0, cleanIndex - radius),
      Math.min(clean.length, cleanIndex + target.length + radius)).trim() }
  }
  const context = renderedText(text.slice(Math.max(0, raw - radius),
    Math.min(text.length, raw + quote.length + radius))).trim()
  return context ? { offset: raw, anchor: context } : null
}

export function locateAnchor(entries, reply, quote, savedAnchor) {
  if (reply?.kind !== 'message' || reply.role !== 'assistant' || !isText(reply.text) || !isText(quote)) return null
  const source = renderedText(reply.text)
  const target = matchText(quote)
  const saved = isText(savedAnchor) ? matchText(savedAnchor) : ''
  const anchor = uniqueIndex(source, saved) >= 0 && uniqueIndex(saved, target) >= 0
    ? saved : quoteContext(reply.text, quote)?.anchor
  if (!anchor || !anchor.includes(target)) return null
  // AX only sees mounted messages. An identical context elsewhere could be the only visible match.
  if (entries.some((entry) => entry !== reply && entry.kind === 'message' && isText(entry.text) &&
    renderedText(entry.text).includes(anchor))) return null
  return anchor
}

export function sourceQuestionIndex(entries, questionId) {
  if (!isText(questionId)) return 0
  const users = entries.filter((entry) => entry.kind === 'message' &&
    entry.role === 'user' && !entry.subagent)
  const index = users.findIndex((entry) => entry.id === questionId)
  return index < 0 ? 0 : index + 1
}

export function readReply(entries, requestKey) {
  const messages = entries.filter((entry) => entry.kind === 'message' && !entry.subagent)
  const start = messages.findIndex((entry) => entry.role === 'user' &&
    entry.text?.startsWith(`[Anot ${requestKey}]`))
  if (start < 0) return ''
  const replies = []
  for (const message of messages.slice(start + 1)) {
    if (message.role === 'user') break
    if (message.role === 'assistant' && isText(message.text)) replies.push(message.text)
  }
  return replies.join('\n\n')
}
