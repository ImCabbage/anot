import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

// Orca ships its CLI inside the app bundle. Allow a non-standard install
// location without hardcoding /Applications in every caller.
const candidates = [
  process.env.ORCA_APP_PATH,
  '/Applications/Orca.app',
  join(homedir(), 'Applications/Orca.app')
]

export function orcaAppPath() {
  return candidates.filter(Boolean)
    .find((path) => existsSync(join(path, 'Contents/Resources/bin/orca'))) ?? null
}
