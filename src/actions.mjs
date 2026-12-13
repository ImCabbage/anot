import { resolveLocale } from './i18n.mjs'

// Prompt adaptations are documented in README.md and THIRD_PARTY_NOTICES.md.
// Sources: pstack skills/teach and skills/bro (MIT). grill-me has no matching one-shot skill.
const recipes = {
  'zh-CN': {
    explain: {
      question: '请用通俗的话解释这段内容。',
      instructions: [
        '你是一位善于把复杂事物讲清楚的资深工程师。只依据选段和当前会话提供的信息。',
        '先用一句平实的话说明它是什么，再说明它怎么运作、为什么这样设计；从对方最可能关心的地方开始。',
        '先给出最小完整答案，一到两句就够，再按需展开必要的层次。不要写“核心洞察”“一句话总结”“TL;DR”等框架标签，' +
          '不要用隐喻代替具体机制，不要堆砌函数、变量或空泛长文。',
        '术语第一次出现时用一句话解释；直接输出解释，不要报告你做了什么，也不要向用户提问。'
      ].join('')
    },
    summary: {
      question: '请用一句话总结这段内容。',
      instructions: [
        '用平实、清楚的中文，把选段的核心意思重述成一个句子，像一个人对另一个人说话一样。',
        '只保留最关键的结论、对象和必要限定，不加入选段没有的信息；不要分点、标题、解释、前后缀或警告。',
        '尽量不超过 60 个汉字；必须保留的术语可以保留，但不要用不必要的行话。'
      ].join('')
    },
    diagram: {
      question: '请把选区内容画成一张图。',
      structured: true,
      instructions: [
        '你擅长把复杂概念画成清晰、可独立理解的 Mermaid 图。只在图形比文字更能说明关系时画。',
        '优先表现流程、结构或关键关系，不追求把所有细节塞进图里；根据内容选择类型：' +
          '流程、因果或决策用 flowchart TD/LR；概念关系用 mindmap；交互时序用 sequenceDiagram；' +
          '状态迁移用 stateDiagram-v2；时间演进用 timeline。',
        '节点和边标签用简短、具体的中文，让标签承载含义；关系很多时只画一条最重要的主线，' +
          '省略无关细节，确保图能独立说明核心意思，不要只用颜色传达信息。',
        '只输出一个 ```mermaid 代码块，不要输出解释、标题、VISUAL EXPLANATION、图片或其他文字。',
        '确保 Mermaid 语法有效；不要使用 HTML、点击事件或不受支持的特性。'
      ].join('')
    },
    table: {
      question: '请把选区内容整理成表格。',
      structured: true,
      instructions: '只返回 JSON，格式为 {"columns":["列名"],"rows":[["单元格"]]}。'
    },
    timeline: {
      question: '请把选区内容整理成时间线。',
      structured: true,
      instructions: '只返回 JSON，格式为 {"events":[{"time":"日期或阶段","text":"事件"}]}。按实际顺序排列。'
    },
    line: {
      question: '请把选区中的数据画成折线图。',
      structured: true,
      instructions: '只返回 JSON，格式为 {"unit":"单位","points":[{"label":"横轴标签","value":10}]}。至少要有两个明确数值。'
    }
  },
  en: {
    explain: {
      question: 'Explain this passage in plain language.',
      instructions: [
        'You are a senior engineer who explains complex things clearly. Use only the passage and the current conversation.',
        'Start with one plain sentence that says what it is, then explain how it works and why it is designed that way. Start where the reader likely cares.',
        'Give the smallest complete answer first, one or two sentences, then add only the layers that are needed. ' +
          'Do not use framing labels such as "key insight", "TL;DR", or "the one thing"; do not substitute a metaphor for the concrete mechanism, ' +
          'and do not produce a wall of functions, variables, or filler.',
        'Define a term in one sentence the first time it appears. Output the explanation directly; do not report what you did and do not ask questions.'
      ].join(' ')
    },
    summary: {
      question: 'Summarize this passage in one sentence.',
      instructions: [
        'Restate the passage core meaning in one plain, clear English sentence, as one person speaking to another.',
        'Keep only the key conclusion, subjects, and necessary qualifiers. Do not add facts not in the passage. Do not use lists, headings, explanations, ' +
          'preambles, or warnings.',
        'Use at most 30 words. Keep necessary technical terms, but remove unnecessary jargon.'
      ].join(' ')
    },
    diagram: {
      question: 'Draw the selected content as one diagram.',
      structured: true,
      instructions: [
        'You turn complex concepts into clear, standalone Mermaid diagrams. Draw only when a picture explains the relationships better than prose.',
        'Show the flow, structure, or key relationships rather than every detail. Choose the best type: use flowchart TD/LR for process, cause, or decisions; ' +
          'mindmap for concepts; sequenceDiagram for interactions; stateDiagram-v2 for state changes; timeline for chronology.',
        'Use short, concrete English labels on nodes and edges so the labels carry the meaning. When the content is complex, draw one main line and omit ' +
          'unrelated details. The diagram must stand alone and must not rely on color alone.',
        'Return exactly one ```mermaid code block. Do not add prose, a title, a VISUAL EXPLANATION, an image, or any other text.',
        'Use valid Mermaid syntax. Do not use HTML, click handlers, or unsupported features.'
      ].join(' ')
    },
    table: {
      question: 'Format the selected content as a table.',
      structured: true,
      instructions: 'Return only JSON: {"columns":["name"],"rows":[["cell"]]}.'
    },
    timeline: {
      question: 'Format the selected content as a timeline.',
      structured: true,
      instructions: 'Return only JSON: {"events":[{"time":"date or phase","text":"event"}]}. Use the actual order.'
    },
    line: {
      question: 'Draw the data in the selected content as a line chart.',
      structured: true,
      instructions: 'Return only JSON: {"unit":"unit","points":[{"label":"x label","value":10}]}. Include at least two explicit values.'
    }
  }
}

export const actionModes = new Set(['ask', 'explain', 'summary', 'diagram', 'table', 'timeline', 'line'])

export function makePrompt(action, quote, draft, requestKey, locale = 'zh-CN') {
  if (!actionModes.has(action)) throw new Error('Unknown action.')
  const recipe = action === 'ask' ? null : recipes[resolveLocale(locale)][action]
  const question = action === 'ask' ? draft?.trim() : recipe?.question
  if (!question) throw new Error('A question is required.')
  const instructions = recipe?.instructions ?? ''
  const viewNote = recipe?.structured
    ? (resolveLocale(locale) === 'en'
      ? 'Use only the passage and explicit conversation information. If data is missing, say what is missing.'
      : '只使用选段和明确的会话信息。数据不足时，说明缺少什么。')
    : ''
  const quoteBlock = quote.split('\n').map((line) => '> ' + line).join('\n')
  return {
    question,
    prompt: [`[Anot ${requestKey}]`, (resolveLocale(locale) === 'en' ? 'Quoted passage' : '原文引用') + '\n' + quoteBlock, question, instructions, viewNote]
      .filter(Boolean).join('\n\n')
  }
}

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0
}

const mermaidTypes = /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|quadrantChart|mindmap|timeline|gitGraph|block-beta|xychart-beta|sankey-beta|packet-beta|architecture-beta|kanban|C4Context|C4Container|C4Component)\b/

function isMermaid(value) {
  const first = value.split('\n').map((line) => line.trim()).find(Boolean) ?? ''
  return mermaidTypes.test(first)
}

function parseDiagram(text) {
  if (!isText(text)) return null
  const tagged = text.match(/```mermaid\s*\n?([\s\S]*?)```/i)
  let code = tagged?.[1]?.trim()
  if (!code) {
    const fences = [...text.matchAll(/```(?:\w+)?\s*\n?([\s\S]*?)```/g)]
    code = fences.map((match) => match[1].trim()).find(isMermaid)
  }
  code = (code ?? text).trim()
  return isMermaid(code) ? { mermaid: code } : null
}

export function parseView(type, text) {
  if (type === 'diagram') return parseDiagram(text)
  let data
  try {
    data = JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1'))
  } catch {
    return null
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (type === 'table') {
    const { columns, rows } = data
    if (Array.isArray(columns) && columns.length > 0 && columns.every(isText) &&
      Array.isArray(rows) && rows.length > 0 &&
      rows.every((row) => Array.isArray(row) && row.length === columns.length &&
        row.every((cell) => typeof cell === 'string' || Number.isFinite(cell)))) return { columns, rows }
  } else if (type === 'timeline') {
    const { events } = data
    if (Array.isArray(events) && events.length > 0 &&
      events.every((event) => isText(event?.time) && isText(event?.text))) return { events }
  } else if (type === 'line') {
    const { unit, points } = data
    if (isText(unit) && Array.isArray(points) && points.length >= 2 &&
      points.every((point) => isText(point?.label) && Number.isFinite(point?.value))) return { unit, points }
  }
  return null
}
