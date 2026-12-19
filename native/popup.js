const byId = (id) => document.getElementById(id)
const draft = byId('draft')
let record
let busy = false
let openTurn = -1
let lastTurnCount = 0
let strings = {}
let sourceNotice = ''

function tr(key, values = {}) {
  return String(strings[key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '')
}

function updatePaletteLabel() {
  byId('highlight-palette-label').textContent = record?.kind === 'highlight'
    ? tr('popup.highlightColor')
    : tr('popup.paletteLabel')
}

function applyStrings() {
  document.title = tr('popup.title')
  byId('close').setAttribute('aria-label', tr('popup.close'))
  const trigger = byId('highlight-trigger')
  trigger.title = tr('popup.highlightTooltip')
  byId('highlight-trigger-label').textContent = tr('popup.highlight')
  byId('highlight-palette').setAttribute('aria-label', tr('popup.paletteLabel'))
  byId('highlight-note').textContent = tr('popup.highlightNote')
  byId('actions').setAttribute('aria-label', tr('popup.actionsLabel'))
  for (const mode of ['explain', 'summary', 'diagram']) {
    const button = document.querySelector(`[data-mode="${mode}"]`)
    const label = byId(`action-${mode}-label`)
    if (button) button.title = tr(`popup.${mode}Title`)
    if (label) label.textContent = tr(`popup.${mode}`)
  }
  draft.setAttribute('aria-label', tr('popup.composerLabel'))
  draft.placeholder = tr('popup.composerPlaceholder')
  byId('send').textContent = tr('popup.send')
  document.querySelectorAll('[data-highlight]').forEach((button) => {
    const name = tr(`popup.color.${button.dataset.highlight}`)
    button.setAttribute('aria-label', `${name} ${tr('popup.highlight')}`)
    button.title = `${name} ${tr('popup.highlight')}`
  })
  updatePaletteLabel()
}

function post(value) {
  window.webkit.messageHandlers.anot.postMessage(value)
}

function action(name, values = {}) {
  if (record) post({ type: 'action', action: name, id: record.id, ...values })
}

function notice(text) {
  byId('notice').textContent = text
  byId('notice').hidden = !text
}

function setHighlightOpen(open) {
  byId('highlight-palette').hidden = !open
  byId('highlight-trigger').setAttribute('aria-expanded', String(open))
}

function send(mode, text = '') {
  if (busy) return
  if (!record?.source) {
    notice(record?.sourceError || tr('error.sourceChecking'))
    return
  }
  notice('')
  action('send', { mode, text })
}

function element(tag, text) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  return node
}

const svgNamespace = 'http://www.w3.org/2000/svg'
const svgBlocked = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'audio', 'video', 'canvas'])

function cleanSvg(source) {
  if (typeof source !== 'string' || !source.trim()) return null
  const xml = source
    .replace(/<svg\b(?![^>]*\bxmlns=)/i, '<svg xmlns="' + svgNamespace + '"')
    .replaceAll('&nbsp;', '&#160;')
  const doc = new DOMParser().parseFromString(xml, 'image/svg+xml')
  const root = doc.documentElement
  if (doc.querySelector('parsererror') || root?.localName !== 'svg' || root.namespaceURI !== svgNamespace) return null
  for (const node of [root, ...root.querySelectorAll('*')]) {
    if (node !== root && svgBlocked.has(node.localName.toLowerCase())) {
      node.remove()
      continue
    }
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on') || name === 'src' ||
          ((name === 'href' || name === 'xlink:href') && !attr.value.trim().startsWith('#'))) {
        node.removeAttribute(attr.name)
      }
    }
  }
  return document.importNode(root, true)
}

function diagramView(source) {
  const container = element('div')
  container.className = 'diagram'
  const svg = cleanSvg(source)
  if (!svg) {
    const message = element('p', tr('popup.drawFailed', { message: tr('popup.drawInvalid') }))
    message.className = 'answer'
    container.append(message)
    return container
  }
  const holder = element('div')
  holder.className = 'diagram-svg'
  const shadow = holder.attachShadow({ mode: 'open' })
  shadow.append(
    element('style', ':host{display:block}svg{display:block;max-width:100%;height:auto;margin:0 auto}'),
    svg
  )
  container.append(holder)
  return container
}

function chart(points, unit) {
  const canvas = element('canvas')
  canvas.width = 384
  canvas.height = 150
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', points.map(({label, value}) => label + ' ' + value + unit).join(', '))
  const pen = canvas.getContext('2d')
  const values = points.map((point) => point.value)
  const low = Math.min(...values)
  const high = Math.max(...values)
  const x = (index) => 51 + 292 * index / (points.length - 1)
  const y = (value) => high === low ? 63 : 114 - 98 * (value - low) / (high - low)
  const theme = getComputedStyle(document.documentElement)
  pen.font = '11px system-ui'
  pen.fillStyle = theme.getPropertyValue('--muted')
  pen.fillText(String(high) + unit, 3, 18)
  if (high !== low) pen.fillText(String(low) + unit, 3, 118)
  pen.fillText(points[0].label.slice(0, 15), 49, 137)
  pen.textAlign = 'right'
  pen.fillText(points.at(-1).label.slice(0, 15), 366, 137)
  pen.strokeStyle = theme.getPropertyValue('--accent')
  pen.lineWidth = 2
  pen.beginPath()
  points.forEach((point, index) => {
    if (index === 0) pen.moveTo(x(index), y(point.value))
    else pen.lineTo(x(index), y(point.value))
  })
  pen.stroke()
  return canvas
}

function resultView(view, mode) {
  if (mode === 'diagram') return diagramView(view.svg)
  if (mode === 'timeline') {
    const list = element('ol')
    ;(Array.isArray(view.events) ? view.events : []).forEach((event) =>
      list.append(element('li', (event?.time ?? '') + ' · ' + (event?.text ?? ''))))
    return list
  }
  if (mode === 'line') {
    const points = Array.isArray(view.points) ? view.points.filter((point) =>
      point && typeof point.label === 'string' && Number.isFinite(point.value)) : []
    if (points.length >= 2) return chart(points, view.unit ?? '')
    return element('p', tr('popup.noData'))
  }
  const container = element('div')
  container.className = 'table'
  const table = element('table')
  const header = table.createTHead().insertRow()
  ;(Array.isArray(view.columns) ? view.columns : []).forEach((column) => {
    const cell = element('th', String(column))
    cell.scope = 'col'
    header.append(cell)
  })
  const body = table.createTBody()
  ;(Array.isArray(view.rows) ? view.rows : []).forEach((row) => {
    const target = body.insertRow()
    ;(Array.isArray(row) ? row : []).forEach((value) => { target.insertCell().textContent = String(value) })
  })
  container.append(table)
  return container
}

function progressRow(text) {
  const row = element('div')
  row.className = 'progress-row'
  const dots = element('span')
  dots.className = 'typing'
  dots.append(element('i'), element('i'), element('i'))
  row.append(dots, element('span', text || tr('popup.typing')))
  return row
}

function answerBubble(turn) {
  const bubble = element('div')
  bubble.className = 'answer-bubble'
  if (turn.view) {
    bubble.append(resultView(turn.view, turn.mode))
  } else if (turn.answer) {
    const answer = element('p', turn.answer)
    answer.className = 'answer'
    bubble.append(answer)
  } else if (turn.error) {
    bubble.classList.add('error')
    const error = element('p', turn.error)
    error.className = 'answer'
    bubble.append(error)
  } else if (turn.status === 'waiting') {
    bubble.append(progressRow(turn.progress))
  } else {
    const empty = element('p', tr('popup.empty'))
    empty.className = 'answer'
    bubble.append(empty)
  }
  if (!turn.view && turn.status === 'done' && turn.answer &&
      ['table', 'timeline', 'line', 'diagram'].includes(turn.mode)) {
    const missing = element('p', turn.mode === 'diagram'
      ? tr('popup.noDiagram')
      : tr('popup.noData'))
    missing.className = 'answer'
    bubble.append(missing)
  }
  if (turn.answer && turn.status === 'waiting') bubble.append(progressRow(turn.progress))
  if (turn.answer && turn.error) {
    bubble.classList.add('error')
    const error = element('p', turn.error)
    error.className = 'answer'
    bubble.append(error)
  }
  return bubble
}

function showTurns(turns) {
  const list = byId('turns')
  if (!turns.length) {
    openTurn = -1
    lastTurnCount = 0
    list.replaceChildren()
    return
  }
  if (turns.length !== lastTurnCount) {
    openTurn = turns.length - 1
    lastTurnCount = turns.length
  }
  if (openTurn >= turns.length) openTurn = turns.length - 1
  list.replaceChildren(...turns.map((turn, index) => {
    const item = element('section')
    item.className = 'turn' + (index === openTurn ? ' open' : '')
    const toggle = element('button')
    toggle.type = 'button'
    toggle.className = 'turn-toggle'
    toggle.setAttribute('aria-expanded', String(index === openTurn))
    const question = element('span', turn.question || tr('popup.noQuestion'))
    question.className = 'turn-question'
    const chevron = element('span')
    chevron.className = 'chevron'
    toggle.append(question, chevron)
    toggle.addEventListener('click', () => {
      openTurn = openTurn === index ? -1 : index
      list.querySelectorAll('.turn').forEach((node, position) => {
        const isOpen = position === openTurn
        node.classList.toggle('open', isOpen)
        const button = node.querySelector('.turn-toggle')
        if (button) button.setAttribute('aria-expanded', String(isOpen))
      })
    })
    const body = element('div')
    body.className = 'turn-body'
    const inner = element('div')
    inner.className = 'turn-body-inner'
    inner.append(answerBubble(turn))
    body.append(inner)
    item.append(toggle, body)
    return item
  }))
}

window.receiveAnot = (message) => {
  if (message.type === 'notice') {
    notice(message.message)
    return
  }
  if (!message.record || typeof message.record.id !== 'string') return
  const changed = record?.id !== message.record.id
  record = message.record
  record.turns = Array.isArray(record.turns) ? record.turns : []
  busy = message.busy === true
  strings = message.strings ?? strings
  applyStrings()
  document.body.classList.toggle('highlight-record', record.kind === 'highlight')
  document.body.classList.toggle('asked-record', record.turns.length > 0)
  const trigger = byId('highlight-trigger')
  if (record.kind === 'highlight' && record.color) trigger.dataset.color = record.color
  else delete trigger.dataset.color
  updatePaletteLabel()
  document.querySelectorAll('[data-highlight]').forEach((button) => {
    button.setAttribute('aria-pressed',
      String(record.kind === 'highlight' && button.dataset.highlight === record.color))
  })
  if (record.turns.length > 0) setHighlightOpen(false)
  if (changed || message.show) {
    openTurn = -1
    lastTurnCount = 0
    setHighlightOpen(record.kind === 'highlight')
    if (message.show && document.activeElement instanceof HTMLElement) document.activeElement.blur()
    notice('')
    window.scrollTo(0, 0)
  }
  if (document.activeElement !== draft || message.show || busy) draft.value = record.draft ?? ''
  byId('quote').textContent = record.quote
  if (!record.source) {
    sourceNotice = record.sourceError || tr('popup.checkingSource')
    notice(sourceNotice)
  } else if (byId('notice').textContent === sourceNotice) {
    notice('')
  }
  document.querySelectorAll('button:not(#close):not(.turn-toggle), textarea').forEach((control) => {
    control.disabled = busy
  })
  showTurns(record.turns)
  if (changed || message.show) {
    requestAnimationFrame(() => window.scrollTo(0, 0))
    setTimeout(() => window.scrollTo(0, 0), 360)
  }
}

byId('close').addEventListener('click', () => post({ type: 'hide' }))
byId('highlight-trigger').addEventListener('click', () => {
  if (busy) return
  setHighlightOpen(byId('highlight-palette').hidden)
})
document.querySelectorAll('[data-mode]').forEach((button) => {
  button.addEventListener('click', () => send(button.dataset.mode))
})
document.querySelectorAll('[data-highlight]').forEach((button) => {
  button.addEventListener('click', () => {
    if (busy) return
    notice('')
    action('highlight', { color: button.dataset.highlight })
  })
})
draft.addEventListener('input', () => action('draft', { text: draft.value }))
byId('composer').addEventListener('submit', (event) => {
  event.preventDefault()
  if (draft.value.trim()) send('ask', draft.value)
})
new ResizeObserver(([entry]) => {
  post({ type: 'resize', height: entry.borderBoxSize[0].blockSize })
}).observe(document.querySelector('main'))
