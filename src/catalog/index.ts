import type { Agent } from 'package-manager-detector'
import type { RunnerContext } from '../runner'
import { fetchNpmLatestVersion } from '../fetch'
import { isAddCommand, parseSpec, splitInstallArgs } from './args'
import { promptSelectCatalog, shouldPrompt, warnCatalogResolveFailed } from './interaction'
import { findCatalogForPackage, formatSpec, getCatalogEntry, toCatalogReference } from './lookup'
import { loadCatalogWorkspace } from './providers'
import { CatalogResolutionCancelled } from './types'
import { loadWorkspacePackageNames } from './workspace'

export { CatalogResolutionCancelled, parseSpec }

/**
 * Rewrite install args with workspace/catalog protocol when safely applicable.
 */
export async function resolveCatalogInstallArgs(
  agent: Agent,
  args: string[],
  ctx?: RunnerContext,
): Promise<string[]> {
  if (!['pnpm', 'yarn@berry', 'bun'].includes(agent))
    return args
  if (!isAddCommand(args))
    return args

  const parsedArgs = splitInstallArgs(args)
  if (!parsedArgs.safe || parsedArgs.dependencies.length === 0)
    return args

  const workspace = await loadCatalogWorkspace(agent, ctx?.cwd)
  if (!workspace)
    return args

  const workspacePackages = await loadWorkspacePackageNames(workspace)
  const canPrompt = shouldPrompt(ctx)
  let lastSelectedCatalog: string | undefined
  let hasCatalogChanges = false

  for (const dependency of parsedArgs.dependencies) {
    if (dependency.specifier)
      continue

    if (workspacePackages.has(dependency.name)) {
      args[dependency.index] = formatSpec(dependency.name, 'workspace:*')
      continue
    }

    const existingCatalog = findCatalogForPackage(workspace, dependency.name)
    if (existingCatalog) {
      args[dependency.index] = formatSpec(dependency.name, toCatalogReference(existingCatalog))
      continue
    }

    if (!canPrompt)
      continue

    const catalog = await promptSelectCatalog(workspace, dependency.name, lastSelectedCatalog)
    if (!catalog)
      continue
    lastSelectedCatalog = catalog

    const existingVersion = getCatalogEntry(workspace, catalog, dependency.name)
    if (!existingVersion) {
      const latest = await fetchNpmLatestVersion(dependency.name)
      if (!latest) {
        warnCatalogResolveFailed(dependency.name, ctx)
        continue
      }
      workspace.setCatalogSpec(catalog, dependency.name, `^${latest}`)
      hasCatalogChanges = true
    }

    args[dependency.index] = formatSpec(dependency.name, toCatalogReference(catalog))
  }

  if (hasCatalogChanges)
    await workspace.save()

  return args
}
