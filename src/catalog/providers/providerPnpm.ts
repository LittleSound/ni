import type { CatalogWorkspace } from '../types'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { findUp, isRecord, toNestedStringMap, toStringArray, toStringMap } from '../helpers'
import { DEFAULT_CATALOG_NAME } from '../types'

/**
 * Load pnpm catalog workspace with `pnpm-workspace-yaml` to preserve formatting.
 */
export async function loadPnpmCatalogWorkspace(cwd: string): Promise<CatalogWorkspace | undefined> {
  const configPath = findUp(cwd, 'pnpm-workspace.yaml')
  if (!configPath)
    return undefined

  const raw = await readFile(configPath, 'utf-8')
  const { parsePnpmWorkspaceYaml } = await import('pnpm-workspace-yaml')
  const workspaceYaml = parsePnpmWorkspaceYaml(raw)
  const workspaceJson = (workspaceYaml.toJSON() ?? {}) as Record<string, unknown>
  const defaultCatalog = toStringMap(workspaceJson.catalog)
  const namedCatalogs = toNestedStringMap(workspaceJson.catalogs)
  const hasDefaultCatalog = isRecord(workspaceJson.catalog)

  if (!hasDefaultCatalog && Object.keys(namedCatalogs).length === 0)
    return undefined

  const workspace: CatalogWorkspace = {
    root: dirname(configPath),
    workspacePatterns: toStringArray(workspaceJson.packages),
    hasDefaultCatalog,
    defaultCatalog,
    namedCatalogs,
    save: async () => {
      await writeFile(configPath, workspaceYaml.toString(), 'utf-8')
    },
    setCatalogSpec: (catalog: string, packageName: string, specifier: string) => {
      workspaceYaml.setPackage(catalog, packageName, specifier)

      if (catalog === DEFAULT_CATALOG_NAME) {
        defaultCatalog[packageName] = specifier
        workspace.hasDefaultCatalog = true
        return
      }

      const catalogMap = namedCatalogs[catalog] ||= {}
      catalogMap[packageName] = specifier
    },
  }

  return workspace
}
