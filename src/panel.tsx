import { atom, Box, Button, Callout, EmptyState, IconButton, Input, List, ListItem, Row, Separator, Stack, Text, env, plugin, read, set, update, type PanelContext } from 'orca'
import { DEFAULT_LOCALE, resolveLocale, translator, type Locale } from './i18n.mjs'

type Turn = {
  question?: string
  answer?: string
  mode?: string
  status?: string
  error?: string
  progress?: string
  view?: {
    columns?: unknown[]
    rows?: unknown[]
    events?: unknown[]
    points?: unknown[]
    mermaid?: string
  }
}

type Record = {
  id: string
  quote: string
  draft?: string
  kind?: 'highlight'
  color?: HighlightColor
  session?: { id: string; title: string }
  source?: { id: string; title: string; question?: { id: string; text: string } }
  turns: Turn[]
}

type HighlightColor = 'warning' | 'success' | 'accent' | 'danger'

type SetupAction = {
  kind: 'open' | 'ack' | 'recheck'
  target?: string
  label: string
}

type SetupStep = {
  id: string
  title: string
  description: string
  done: boolean
  actions: SetupAction[]
}

type SetupStatus = {
  needed: boolean
  supported: boolean
  platform: string
  steps: SetupStep[]
}

declare module 'orca' {
  interface PluginRequests {
    records: { output: Record[] }
    reopen: { input: { id: string }; output: null }
    locate: { input: { id: string }; output: null }
    openChat: { input: { id: string }; output: null }
    delete: { input: { id: string }; output: null }
    auto: { output: { enabled: boolean } }
    setAuto: { input: { enabled: boolean }; output: { enabled: boolean } }
    setup: { output: SetupStatus }
    session: { output: { title: string | null; id: string | null } }
    setLocale: { input: { locale: string; persist?: boolean }; output: { locale: Locale } }
    acknowledgeSetup: { input: { step: string }; output: SetupStatus }
    openSetup: { input: { target: string }; output: null }
  }
  interface PluginPanelEvents {
    'records.changed': Record[]
    'auto.changed': { enabled: boolean }
    'setup.changed': { needed: boolean }
    'locate.changed': { id: string; ok: boolean; partial?: boolean; message?: string }
  }
}

// These requests can compile Swift helpers or page through chat history on a cold start.
const slowRequest = { timeoutMs: 120_000 }

const records = atom<Record[]>([])
const removing = atom<string | null>(null)
const selected = atom<string | null>(null)
const notice = atom('')
const autoEnabled = atom(false)
const autoBusy = atom(false)
const localeBusy = atom(false)
const setupStatus = atom<SetupStatus | null>(null)
const setupLoading = atom(true)
const activeSession = atom<{ title: string | null; id: string | null } | null>(null)
const sessionReady = atom(false)
const sessionError = atom('')
const closedGroups = atom<Record<string, boolean>>({})
const search = atom('')
const hint = atom('')
const locale = atom<Locale>(DEFAULT_LOCALE)

function t(key: string, values?: Record<string, string | number>) {
  return translator(read(locale))(key, values)
}

function highlightName(tone: HighlightColor) {
  return t('panel.color.' + tone)
}

function Slider({ name, label, left, right, value, disabled, onChange }: {
  name: string
  label: string
  left: string
  right: string
  value: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <Box shrink={false}>
      <Row align="center" gap="sm">
        <Box shrink={false}><Text size="sm">{label}</Text></Box>
        <Box shrink={false} direction="row" radius="lg" background="muted" padding="xs">
          <Button key={`${name}-off`} size="sm" variant={value ? 'ghost' : 'solid'}
            tone={value ? 'neutral' : 'accent'} disabled={disabled} onPress={() => onChange(false)}>
            {left}
          </Button>
          <Button key={`${name}-on`} size="sm" variant={value ? 'solid' : 'ghost'}
            tone={value ? 'accent' : 'neutral'} disabled={disabled} onPress={() => onChange(true)}>
            {right}
          </Button>
        </Box>
      </Row>
    </Box>
  )
}

function excerpt(value: string, length: number) {
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length > length ? text.slice(0, length) + '…' : text
}

function groupTitle(group: Record[]) {
  const question = group.find((record) => record.source?.question?.text)?.source?.question?.text
  return question ? excerpt(question, 100) : t('panel.unresolvedQuestion')
}

function answerPreview(turn: Turn | undefined) {
  if (turn?.error) return excerpt(turn.error, 60)
  if (turn?.status === 'waiting') return excerpt(turn.progress || t('panel.answering'), 60)
  if (turn?.view) {
    if (turn.mode === 'table') return t('panel.tableSummary', {
      columns: turn.view.columns?.length ?? 0, rows: turn.view.rows?.length ?? 0
    })
    if (turn.mode === 'timeline') return t('panel.timelineSummary', { count: turn.view.events?.length ?? 0 })
    if (turn.mode === 'line') return t('panel.lineSummary', { count: turn.view.points?.length ?? 0 })
    if (turn.mode === 'diagram') return t('panel.diagramSummary')
  }
  return turn?.answer ? excerpt(turn.answer, 60) : t('panel.notSubmitted')
}

function toggleGroup(key: string) {
  update(closedGroups, (current) => ({ ...current, [key]: !current[key] }))
}

function matches(record: Record, query: string) {
  const tone = record.color && ['warning', 'success', 'accent', 'danger'].includes(record.color)
    ? record.color
    : 'warning'
  const text = [
    record.quote,
    record.source?.question?.text,
    record.draft,
    record.kind === 'highlight' ? highlightName(tone) + t('panel.highlightTerm') : '',
    ...(record.turns ?? []).flatMap((turn) => [turn.question, turn.answer, turn.error])  ].filter(Boolean).join('\n').toLowerCase()
  return text.includes(query)
}

export function setup(context: PanelContext) {
  const selectedLocale = resolveLocale(env.locale)
  set(locale, selectedLocale)
  set(search, '')
  set(closedGroups, {})
  set(selected, null)
  set(removing, null)
  set(notice, '')
  set(hint, '')
  set(autoBusy, false)
  set(localeBusy, false)
  set(setupStatus, null)
  set(setupLoading, true)
  set(activeSession, null)
  set(sessionReady, false)
  set(sessionError, '')
  context.subscriptions.push(
    plugin.on('records.changed', (value) => {
      if (Array.isArray(value)) set(records, value)
    }),
    plugin.on('auto.changed', ({ enabled }) => set(autoEnabled, enabled)),
    plugin.on('setup.changed', ({ needed }) => {
      if (!needed) {
        set(setupStatus, null)
        set(setupLoading, false)
      } else {
        void loadSetup()
      }
    }),
    plugin.on('locate.changed', ({ id, ok, message }) => {
      set(hint, '')
      if (ok) {
        set(selected, id)
        set(notice, '')
      } else {
        showError(message || t('error.generic'))
      }
    })
  )
  void plugin.request('records', undefined, slowRequest).then((value) => set(records, value)).catch(showError)
  void plugin.request('auto', undefined, slowRequest).then(({ enabled }) => {
    set(autoEnabled, enabled)
  }).catch(showError)
  void plugin.request('setLocale', { locale: selectedLocale }, slowRequest)
    .then(({ locale: current }) => set(locale, current))
    .catch(() => {})
    .finally(() => {
      void loadSetup()
      void loadSession()
    })
  const sessionTimer = setInterval(() => {
    if (read(context.visible)) void loadSession()
  }, 3000)
  context.signal.addEventListener('abort', () => clearInterval(sessionTimer), { once: true })
}

let fetchingSession = false

async function loadSession() {
  if (fetchingSession) return
  fetchingSession = true
  try {
    const value = await plugin.request('session', undefined, slowRequest)
    set(activeSession, value)
    set(sessionError, '')
  } catch (error) {
    set(activeSession, null)
    set(sessionError, error instanceof Error ? error.message : String(error))
  } finally {
    fetchingSession = false
    set(sessionReady, true)
  }
}

async function loadSetup() {
  set(setupLoading, true)
  try {
    set(setupStatus, await plugin.request('setup', undefined, slowRequest))
  } catch {
    set(setupStatus, null)
  } finally {
    set(setupLoading, false)
  }
}

async function acknowledgeStep(step: string) {
  set(setupLoading, true)
  try {
    set(setupStatus, await plugin.request('acknowledgeSetup', { step }, slowRequest))
    set(notice, '')
  } catch (error) {
    showError(error)
  } finally {
    set(setupLoading, false)
  }
}

function activeSessionState(records: Record[], session: { id: string | null; title: string | null } | null) {
  if (!session?.id) return []
  return records.filter((record) => {
    const source = record.source ?? record.session
    return Boolean(source?.id && source.id === session.id)
  })
}

function showError(error: unknown) {
  set(notice, error instanceof Error ? error.message : String(error))
}

function runSetupAction(action: SetupAction) {
  if (action.kind === 'open') return openSetup(action.target ?? '')
  if (action.kind === 'ack') return acknowledgeStep(action.target ?? '')
  return loadSetup()
}

async function toggleAuto(enabled: boolean) {
  set(autoBusy, true)
  set(autoEnabled, enabled)
  try {
    const result = await plugin.request('setAuto', { enabled }, slowRequest)
    set(autoEnabled, result.enabled)
    if (result.enabled) {
      set(setupStatus, null)
      set(setupLoading, false)
    }
    set(notice, '')
  } catch (error) {
    set(autoEnabled, !enabled)
    showError(error)
  } finally {
    set(autoBusy, false)
  }
}

async function toggleLocale(english: boolean) {
  const previous = read(locale)
  const next: Locale = english ? 'en' : 'zh-CN'
  set(localeBusy, true)
  set(locale, next)
  try {
    const result = await plugin.request('setLocale', { locale: next, persist: true }, slowRequest)
    set(locale, result.locale)
    set(notice, '')
    set(hint, '')
    await loadSetup()
    void loadSession()
  } catch (error) {
    set(locale, previous)
    showError(error)
  } finally {
    set(localeBusy, false)
  }
}

async function openSetup(target: string) {
  try {
    await plugin.request('openSetup', { target }, slowRequest)
    set(notice, '')
  } catch (error) {
    showError(error)
  }
}

async function openNote(id: string) {
  try {
    await plugin.request('reopen', { id }, slowRequest)
    set(selected, id)
    set(notice, '')
    set(hint, '')
  } catch (error) {
    showError(error)
  }
}

async function openChatNote(id: string) {
  try {
    await plugin.request('openChat', { id }, slowRequest)
    set(notice, '')
  } catch (error) {
    showError(error)
  }
}

async function locateNote(id: string) {
  set(hint, t('panel.locating'))
  try {
    await plugin.request('locate', { id }, slowRequest)
    set(notice, '')
  } catch (error) {
    set(hint, '')
    showError(error)
  }
}

function renderNote(record: Record) {
  const confirming = read(removing) === record.id
  const current = read(selected) === record.id
  const highlight = record.kind === 'highlight'
  const tone = record.color && ['warning', 'success', 'accent', 'danger'].includes(record.color)
    ? record.color
    : 'warning'
  const turn = (record.turns ?? []).at(-1)
  const asked = turn?.question?.trim() || record.draft?.trim() || ''
  const question = asked || t('panel.unrecordedQuestion')
  return (
    <Box key={`note:${record.id}`} paddingX="sm" paddingY={highlight ? 'sm' : 'md'} gap="sm" radius="lg"
      background={highlight ? tone : current ? 'muted' : 'card'} border={highlight ? tone : true}>
      <Row align="stretch" gap="sm">
        <Box width={2} shrink={false} border={highlight ? tone : 'accent'} radius="full" />
        <Box grow minWidth={0}>
          <List key={`list:${record.id}`}>
            <ListItem key={`open:${record.id}`} onPress={() => openNote(record.id)}>
              <Box grow minWidth={0} gap="xs">
                <Text size="sm" weight="medium" truncate>{excerpt(record.quote, highlight ? 120 : 80)}</Text>
                {!highlight && (
                  <>
                    <Text size="xs" truncate tone={asked ? 'accent' : 'neutral'} muted={!asked}>
                      {excerpt(question, 80)}
                    </Text>
                    <Text size="xs" muted={!turn?.error} tone={turn?.error ? 'danger' : 'neutral'}>
                      {answerPreview(turn)}
                    </Text>
                  </>
                )}
              </Box>
            </ListItem>
          </List>
        </Box>
        <Box direction="column" justify="center" align="stretch" shrink={false} gap={highlight ? 'none' : 'xs'}>
          <IconButton key={`locate:${record.id}`} icon="open-external" label={t('panel.locate')}
            size={highlight ? 'sm' : 'md'} variant="ghost" onPress={() => locateNote(record.id)} />
          {!highlight && (record.turns?.length ?? 0) > 0 && (
            <IconButton key={`chat:${record.id}`} icon="agent" label={t('panel.openChat')}
              size="md" variant="ghost" onPress={() => openChatNote(record.id)} />
          )}
          <IconButton key={`delete:${record.id}`} icon="delete" label={highlight ? t('panel.deleteHighlight') : t('panel.delete')}
            size={highlight ? 'sm' : 'md'} variant="ghost" onPress={() => set(removing, record.id)} />
        </Box>
      </Row>
      {confirming && (
        <Box paddingX="sm">
          <Row gap="sm">
            <Button size="sm" tone="danger" variant="ghost" onPress={async () => {
              try {
                await plugin.request('delete', { id: record.id })
                if (read(selected) === record.id) set(selected, null)
                set(removing, null)
                set(notice, '')
              } catch (error) { showError(error) }
            }}>{highlight ? t('panel.deleteHighlightConfirm') : t('panel.deleteNoteConfirm')}</Button>
            <Button size="sm" variant="ghost" onPress={() => set(removing, null)}>{t('panel.cancel')}</Button>
          </Row>
        </Box>
      )}
    </Box>
  )
}

export default function Panel() {
  const all = read(records)
  const query = read(search).trim().toLowerCase()
  const session = read(activeSession)
  const scoped = activeSessionState(all, session)
  const visible = query ? scoped.filter((record) => matches(record, query)) : scoped
  const groups = Map.groupBy(visible, (record) => record.source?.question?.id ?? '')
  const onboarding = read(setupStatus)
  const setupSteps = onboarding?.steps ?? []
  const pendingSetup = setupSteps.filter((step) => !step.done)
  const doneSetup = setupSteps.filter((step) => step.done)
  const setupUnsupported = onboarding !== null && onboarding.supported === false
  const showSwitch = !read(setupLoading) && onboarding?.needed !== true
  return (
    <Stack gap="lg">
      <Stack gap="md">
        <Stack gap="sm">
          <Row justify="between" align="center" gap="sm" wrap>
            <Box>
              {showSwitch && (
                <Slider name="auto-slider" label={t('panel.autoShort')} left="Off" right="On"
                  value={read(autoEnabled)} disabled={read(autoBusy) || setupUnsupported} onChange={toggleAuto} />
              )}
            </Box>
            <Slider name="language-slider" label={t('panel.language')} left="中文" right="English"
              value={read(locale) === 'en'} disabled={read(localeBusy)} onChange={toggleLocale} />
          </Row>
          <Input label={t('panel.searchLabel')} labelHidden type="search" placeholder={t('panel.searchPlaceholder')}
            value={read(search)} onChange={(value) => set(search, value)} />
        </Stack>
        <Separator />
      </Stack>
      {read(setupLoading) && <Text size="xs" muted>{t('panel.checking')}</Text>}
      {setupUnsupported && (
        <Box padding="sm" background="muted" radius="md" gap="xs">
          <Text size="sm" weight="semibold">{t('panel.unsupportedTitle')}</Text>
          <Text size="xs" muted>{t('panel.unsupportedBody', { platform: onboarding?.platform ?? '' })}</Text>
        </Box>
      )}
      {onboarding?.needed && onboarding.supported && (
        <Box padding="sm" background="card" border={true} radius="md" gap="sm">
          <Row justify="between" align="center" gap="sm">
            <Text size="sm" weight="semibold">{t('panel.setupTitle')}</Text>
            <Text size="xs" muted>{t('panel.setupProgress', { done: doneSetup.length, total: setupSteps.length })}</Text>
          </Row>
          <Stack gap="sm">
            {setupSteps.map((step, index) => (
              <Row key={step.id} align="stretch" gap="sm">
                <Box direction="column" align="center" width={24} shrink={false} gap="xs">
                  {step.done ? (
                    <Box width={22} height={22} radius="full" background="success" border="success" align="center" justify="center">
                      <Text size="xs" weight="semibold" tone="success">✓</Text>
                    </Box>
                  ) : (
                    <Box width={20} height={20} radius="full" border="neutral" align="center" justify="center">
                      <Text size="xs" muted>{index + 1}</Text>
                    </Box>
                  )}
                  {index < setupSteps.length - 1 && <Box width={1} grow background="muted" />}
                </Box>
                <Box grow minWidth={0} gap="xs" paddingY="xs">
                  <Text size="sm" weight="semibold" muted={step.done}>{step.title}</Text>
                  {!step.done && (
                    <>
                      <Text size="xs">{step.description}</Text>
                      <Row gap="sm">
                        {step.actions.map((action) => (
                          <Button key={`${step.id}:${action.kind}:${action.target ?? ''}`} size="sm"
                            variant={action.kind === 'recheck' ? 'ghost' : 'solid'}
                            onPress={() => { void runSetupAction(action) }}>{action.label}</Button>
                        ))}
                      </Row>
                    </>
                  )}
                </Box>
              </Row>
            ))}
          </Stack>
          {pendingSetup.length === 0 && (
            <>
              <Row justify="center">
                <Text size="xs" muted>{t('panel.allReady')}</Text>
              </Row>
              <Row justify="center">
                <Button size="sm" onPress={() => toggleAuto(true)}>{t('panel.enableAuto')}</Button>
              </Row>
            </>
          )}
        </Box>
      )}
      {read(notice) && <Callout tone="danger" icon="warning">{read(notice)}</Callout>}
      {read(hint) && <Text size="xs" tone="success">{read(hint)}</Text>}
      {!read(sessionReady) && <Text size="xs" muted>{t('panel.sessionLoading')}</Text>}
      {read(sessionReady) && !session && (
        <Box padding="sm" background="muted" radius="md" gap="xs">
          <Text size="xs" tone="danger">{t('panel.sessionReadError')}</Text>
          {read(sessionError) && <Text size="xs" muted>{read(sessionError)}</Text>}
          <Button size="sm" variant="ghost" onPress={loadSession}>{t('panel.retry')}</Button>
        </Box>
      )}
      {read(sessionReady) && session && !session.id && (
        <Box padding="sm" background="muted" radius="md" gap="xs">
          <Text size="xs" tone="danger">{t('panel.sessionAmbiguous')}</Text>
          <Button size="sm" variant="ghost" onPress={loadSession}>{t('panel.retry')}</Button>
        </Box>
      )}
      {read(sessionReady) && session?.id && scoped.length === 0 && (
        <EmptyState icon="edit" title={t('panel.emptyTitle')} description={t('panel.emptyBody')} />
      )}
      {scoped.length > 0 && visible.length === 0 && (
        <EmptyState icon="search" title={t('panel.noMatchTitle')} description={t('panel.noMatchBody')} />
      )}
      {visible.length > 0 && (
        <Stack gap="lg">
          {Array.from(groups, ([questionId, group]) => {
            const key = questionId || 'unresolved'
            const closed = read(closedGroups)[key] === true
            return (
              <Stack key={key} gap="sm">
                <Box padding="sm" background="muted" radius="md">
                  <Row align="center" gap="sm">
                    <Box width={2} height={16} shrink={false} border="accent" radius="full" />
                    <Box grow minWidth={0}>
                      <Text size="sm" weight="semibold" truncate>{groupTitle(group)}</Text>
                    </Box>
                    <Box shrink={false}>
                      <IconButton icon={closed ? 'expand' : 'collapse'} label={closed ? t('panel.expandQuestion') : t('panel.collapseQuestion')}
                        size="sm" variant="ghost" onPress={() => toggleGroup(key)} />
                    </Box>
                  </Row>
                </Box>
                {!closed && (
                  <Box grow minWidth={0} gap="sm">
                    {group.map(renderNote)}
                  </Box>
                )}
              </Stack>
            )
          })}
        </Stack>
      )}
    </Stack>
  )
}
