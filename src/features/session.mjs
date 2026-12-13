import { cli, findActiveChat } from '../session.mjs'
import { translator } from '../i18n.mjs'

export function createSession({ platform, orca, getLocale, log }) {
  const t = (key, values) => translator(getLocale())(key, values)

  async function resolve() {
    if (!platform.supported) return { title: null, id: null }
    let title = null
    try {
      ;({ title } = await platform.locator.currentTitle())
    } catch (error) {
      log('Anot current chat: ' + error.message)
      throw new Error(t('error.sessionUnreadable'))
    }
    if (!title) throw new Error(t('error.sessionUnreadable'))
    let context = null
    try {
      context = await orca.host.call('workspace.readContext')
    } catch (error) {
      log('Anot current chat workspace: ' + error.message)
    }
    let id = null
    try {
      const list = await cli(['agent', 'list'])
      const match = findActiveChat(list.agents, {
        title, workspaceId: context?.workspaceId, workspaceName: context?.displayName
      })
      if (match) {
        id = match.orcaSessionId
      } else {
        log('Anot current chat unresolved: title=' + title +
          ', workspace=' + (context?.workspaceId ?? 'none') + ', title matches=' +
          list.agents.filter((agent) => agent.kind === 'chat' && agent.title === title).length)
      }
    } catch (error) {
      log('Anot current chat list: ' + error.message)
    }
    return { title, id }
  }

  return { resolve }
}
