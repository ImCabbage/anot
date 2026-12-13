import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { orcaAppPath } from './orca-app.mjs'

const require = createRequire(import.meta.url)
let client

export async function runtimeCall(method, params, options) {
  if (!client) {
    // shortcut: Orca 1.4.287's authenticated CLI client, replace when plugins expose background chat creation.
    const app = orcaAppPath()
    const clientPath = app &&
      join(app, 'Contents/Resources/app.asar.unpacked/out/cli/runtime/client.js')
    if (!clientPath || !existsSync(clientPath)) {
      throw new Error('Could not find the Orca runtime client. Set ORCA_APP_PATH to the Orca app bundle.')
    }
    const { RuntimeClient } = require(clientPath)
    const userData = process.env.ORCA_USER_DATA_PATH || join(homedir(), 'Library/Application Support/Orca')
    client = new RuntimeClient(userData, 60_000, null, null)
  }
  const response = await client.call(method, params, options)
  return response.result
}
