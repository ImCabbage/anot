import { createMacPlatform } from './macos.mjs'
import { createUnsupportedPlatform } from './unsupported.mjs'

/*
 * Platform contract:
 * - id, supported, capabilities
 * - selection: opening, show(record, busy, automatic, strings), send, hide, suppress, watch,
 *   readSelection, dispose
 * - locator: check, currentTitle, locate({ anchor, quote, title, question, questionIndex, signal }), dispose
 * - setup: specifications [{ id, order, title, description, actions }], probe(), open(target)
 * Add an adapter here when porting to another OS; the worker and UI stay platform-neutral.
 */
export function createPlatform({ log, onEvent, t }) {
  if (process.platform === 'darwin') return createMacPlatform({ log, onEvent, t })
  return createUnsupportedPlatform({ platform: process.platform })
}
