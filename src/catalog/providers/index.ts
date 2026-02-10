import type { Agent } from 'package-manager-detector'
import type { CatalogWorkspace } from '../types'
import process from 'node:process'
import { loadBunCatalogWorkspace } from './providerBun'
import { loadPnpmCatalogWorkspace } from './providerPnpm'
import { loadYarnCatalogWorkspace } from './providerYarn'

/**
 * Load catalog workspace abstraction for the detected package manager.
 */
export async function loadCatalogWorkspace(agent: Agent, cwd?: string): Promise<CatalogWorkspace | undefined> {
  const base = cwd ?? process.cwd()
  if (agent === 'pnpm')
    return loadPnpmCatalogWorkspace(base)
  if (agent === 'yarn@berry')
    return loadYarnCatalogWorkspace(base)
  if (agent === 'bun')
    return loadBunCatalogWorkspace(base)
  return undefined
}
