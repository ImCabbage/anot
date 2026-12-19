import { findSourceQuote, readSessionHistory } from './session.mjs'

// Ephemeral fields can be large (a full source-chat snapshot) and are rebuilt
// when needed, so never persist them in the 256 KB-limited storage value.
function storedTurn(turn) {
  if (!turn || typeof turn !== 'object') return {}
  if (!('requestText' in turn)) return turn
  const { requestText, ...rest } = turn
  return rest
}

function storedRecord(record) {
  const turns = Array.isArray(record.turns) ? record.turns.map(storedTurn) : []
  if (!record.side || !('context' in record.side)) return { ...record, turns }
  const { context, ...side } = record.side
  return { ...record, side, turns }
}

export function historyRecords(value) {
  if (!Array.isArray(value)) return []
  return value.filter((record) => record && (record.kind === 'highlight' || record.turns?.length > 0 ||
    (typeof record.draft === 'string' && record.draft.trim().length > 0)))
    .map(storedRecord)
}

async function loadRecords(orca) {
  let lastError
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return historyRecords(await orca.storage.get('records'))
    } catch (error) {
      lastError = error
      orca.log('Anot records load: ' + error.message)
      if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)))
    }
  }
  throw lastError
}

export function createRecordStore(orca, { readHistory = readSessionHistory } = {}) {
  const loaded = loadRecords(orca)
  loaded.catch(() => {})
  let writes = Promise.resolve()

  async function save() {
    const records = await loaded
    // Untouched previews stay in memory for the open popup but never reach the
    // sidebar or storage, so selecting and dismissing text leaves no empty card.
    const snapshot = structuredClone(historyRecords(records))
    const write = writes.catch(() => {}).then(() => orca.storage.set('records', snapshot))
    writes = write
    await write
    await Promise.resolve(orca.panels.post('records.changed', snapshot))
      .catch((error) => orca.log('Anot records event: ' + error.message))
  }

  async function list() {
    const records = await loaded
    const histories = new Map()
    let changed = false
    for (const record of records) {
      if (!record.source?.id) continue
      const needsQuestion = !record.source.question
      const needsAnchor = !record.source.anchor || /[`\n]/.test(record.source.anchor)
      if (record.source.replyId && !needsQuestion && !needsAnchor) continue
      const id = record.source.id
      if (!histories.has(id)) {
        try { histories.set(id, await readHistory(id)) } catch (error) {
          histories.set(id, null)
          orca.log('Anot saved question lookup: ' + error.message)
        }
      }
      const history = histories.get(id)
      const source = record.source
      const match = history && findSourceQuote(history.entries, record.quote, source.anchor, source.replyId)
      if (!match || (source.question?.id && source.question.id !== match.question?.id)) continue
      if (!source.replyId && match.replyId) {
        source.replyId = match.replyId
        changed = true
      }
      if (match.question && (source.question?.id !== match.question.id ||
        source.question?.text !== match.question.text)) {
        source.question = match.question
        changed = true
      }
      if (needsAnchor && match.anchor && source.anchor !== match.anchor) {
        source.anchor = match.anchor
        changed = true
      }
    }
    if (changed) await save()
    return historyRecords(records)
  }

  return { loaded, save, list }
}
