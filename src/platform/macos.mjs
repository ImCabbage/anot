import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createPopup } from '../popup.mjs'
import { checkLocatorSupport, currentChatTitle, disposeLocator, locateInOrca } from '../locate.mjs'

const exec = promisify(execFile)

// The mac adapter owns every native interaction. The rest of the app only sees this contract.
export function createMacPlatform({ log, onEvent, t }) {
  const popup = createPopup({ log, onEvent, t })

  async function toolchainAvailable() {
    try {
      await exec('/usr/bin/xcrun', ['--find', 'swiftc'], { timeout: 10_000 })
      return true
    } catch {
      return false
    }
  }

  return {
    id: 'macos',
    supported: true,
    capabilities: { popup: true, locator: true },
    selection: {
      get opening() { return popup.opening },
      show: (record, busy, automatic, strings) => popup.show(record, busy, automatic, strings),
      send: popup.send,
      hide: () => popup.send({ type: 'hide' }),
      suppress: popup.suppress,
      watch: popup.watch,
      readSelection: popup.readSelection,
      dispose: popup.dispose
    },
    locator: {
      check: () => checkLocatorSupport({ log, t }),
      currentTitle: () => currentChatTitle({ log, t }),
      locate: (input) => locateInOrca({ ...input, log, t }),
      dispose: disposeLocator
    },
    setup: {
      specifications: [
        {
          id: 'toolchain', order: 10,
          title: 'setup.toolchain.title', description: 'setup.toolchain.description',
          actions: [
            { kind: 'open', target: 'toolchain', label: 'setup.toolchain.install' },
            { kind: 'recheck', label: 'setup.recheck' }
          ]
        },
        {
          id: 'accessibility', order: 30,
          title: 'setup.accessibility.title', description: 'setup.accessibility.description',
          actions: [
            { kind: 'open', target: 'accessibility', label: 'setup.accessibility.open' },
            { kind: 'recheck', label: 'setup.recheck' }
          ]
        }
      ],
      async probe() {
        const toolchain = await toolchainAvailable()
        let accessibility = false
        if (toolchain) {
          try {
            accessibility = (await checkLocatorSupport({ log, t })).accessibility
          } catch (error) {
            log('Anot locator probe: ' + error.message)
          }
        }
        return { toolchain, accessibility }
      },
      async open(target) {
        if (target === 'accessibility') {
          await exec('/usr/bin/open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'])
        } else if (target === 'toolchain') {
          try {
            await exec('/usr/bin/xcode-select', ['--install'], { timeout: 15_000 })
          } catch (error) {
            if (!/already installed/i.test(String(error.stderr || error.message))) throw error
          }
        } else {
          throw new Error('Unknown setup target: ' + target)
        }
      }
    }
  }
}
