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
        '你擅长把复杂概念画成清晰、可独立理解的 SVG 图。只在图形比文字更能说明关系时画。',
        '优先表现流程、结构或关键关系，不追求把所有细节塞进图里；根据内容选择布局：' +
          '流程、因果或决策用从上到下或从左到右的流程；概念关系用中心向外；交互时序用分列步骤；状态迁移用节点和箭头；时间演进用沿轴排列。',
        '节点和边标签用简短、具体的中文，让标签承载含义；关系很多时只画一条最重要的主线，' +
          '省略无关细节，确保图能独立说明核心意思，不要只用颜色传达信息。',
        '只输出一个 ```svg 代码块，里面只有一个自包含的 <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 H" width="440" height="H">，' +
          '并包含一个 <title> 简述图意。不要输出解释、标题、图片或其他文字。',
        '画布宽 440，高度 H 按内容决定；四周至少留 16 的内边距；字号 13–15，标签尽量保持一行，必要时手动换行；' +
          '节点和文字不得重叠、出界或截断，最多 6 到 8 个节点。',
        '在 SVG 开头的 <style> 中使用现有主题变量：节点填充用 fill:var(--diagram-soft)，描边用 stroke:var(--diagram-border)，' +
          '主要文字用 fill:var(--ink)，连线和次要文字用 var(--muted)，强调用 var(--diagram)，背景透明；不要写死浅色或深色配色。',
        '只用 SVG 基础图形、路径和 <text>，不要使用 HTML、foreignObject、脚本、事件、外部字体、图片或链接；确保 SVG 是合法的 XML。'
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
        'You turn complex concepts into clear, standalone SVG diagrams. Draw only when a picture explains the relationships better than prose.',
        'Show the flow, structure, or key relationships rather than every detail. Choose a layout that fits the content: top-to-bottom or left-to-right flow for process, cause, or decisions; ' +
          'center-out for concepts; columns for interactions; nodes and arrows for state changes; an axis for chronology.',
        'Use short, concrete English labels on nodes and edges so the labels carry the meaning. When the content is complex, draw one main line and omit ' +
          'unrelated details. The diagram must stand alone and must not rely on color alone.',
        'Return exactly one ```svg code block containing a single self-contained <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 H" width="440" height="H"> ' +
          'with one <title>. Do not add prose, a title, an image, or any other text.',
        'Use a 440-wide canvas and set height H to fit the content; keep at least 16 padding on every side; use font sizes 13–15 and keep labels on one line, wrapping manually ' +
          'when needed; no overlapping, clipped, or out-of-bounds nodes or text; use at most 6 to 8 nodes.',
        'In a <style> at the start of the SVG, use the existing theme variables: node fill var(--diagram-soft), node stroke var(--diagram-border), ' +
          'primary text var(--ink), edges and secondary text var(--muted), accent var(--diagram), transparent background. Do not hard-code light or dark colors.',
        'Use only basic SVG shapes, paths, and <text>. Do not use HTML, foreignObject, scripts, events, external fonts, images, or links. Ensure the SVG is valid XML.'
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

function parseDiagram(text) {
  if (!isText(text)) return null
  const fenced = [...text.matchAll(/```(?:\w+)?\s*\n?([\s\S]*?)```/g)]
    .map((match) => match[1])
    .find((block) => /<svg\b/i.test(block))
  const match = (fenced ?? text).match(/<svg\b[\s\S]*?<\/svg>/i)
  return match ? { svg: match[0].trim() } : null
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
