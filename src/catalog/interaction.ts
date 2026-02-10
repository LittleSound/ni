import type { CatalogResolutionContext, CatalogWorkspace } from './types'
import process from 'node:process'
import prompts from '@posva/prompts'
import { listCatalogNames } from './lookup'
import { CatalogResolutionCancelled, CREATE_CATALOG_VALUE, SKIP_CATALOG_VALUE } from './types'

/**
 * Determine whether interactive catalog selection can be shown safely.
 */
export function shouldPrompt(ctx?: CatalogResolutionContext): boolean {
  if (ctx?.programmatic)
    return false
  if (process.env.CI)
    return false
  return Boolean(process.stdout?.isTTY)
}

/**
 * Ask user to select or create a catalog when auto-detection is not possible.
 */
export async function promptSelectCatalog(
  workspace: CatalogWorkspace,
  packageName: string,
  lastSelectedCatalog?: string,
): Promise<string | undefined> {
  const catalogNames = listCatalogNames(workspace)
  if (catalogNames.length === 0)
    return undefined
  if (catalogNames.length === 1)
    return catalogNames[0]

  const choices = [
    ...(lastSelectedCatalog && catalogNames.includes(lastSelectedCatalog)
      ? [{ title: `${lastSelectedCatalog} (last selected)`, value: lastSelectedCatalog }]
      : []),
    ...catalogNames.map(name => ({ title: name, value: name })),
    { title: '<new catalog>', value: CREATE_CATALOG_VALUE },
    { title: '<skip catalog>', value: SKIP_CATALOG_VALUE },
  ]

  const { catalog } = await prompts({
    type: 'select',
    name: 'catalog',
    message: `select catalog for ${packageName}`,
    choices,
  })

  if (catalog === undefined)
    throw new CatalogResolutionCancelled()
  if (catalog === SKIP_CATALOG_VALUE)
    return undefined

  if (catalog === CREATE_CATALOG_VALUE) {
    const { name } = await prompts({
      type: 'text',
      name: 'name',
      message: `enter catalog name for ${packageName}`,
    })
    if (!name || typeof name !== 'string')
      throw new CatalogResolutionCancelled()
    return name
  }

  return catalog
}

/**
 * Notify users when catalog assignment is skipped due to network lookup failure.
 */
export function warnCatalogResolveFailed(packageName: string, ctx?: CatalogResolutionContext): void {
  if (ctx?.programmatic)
    return
  console.warn(`[ni] Failed to resolve latest version for "${packageName}" from npm. Skipped catalog assignment.`)
}
