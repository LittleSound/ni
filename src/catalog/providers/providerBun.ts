import type { CatalogWorkspace } from '../types'
import { existsSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { ensureRecord, isRecord, readJsonFile, toNestedStringMap, toStringMap } from '../helpers'
import { DEFAULT_CATALOG_NAME } from '../types'
import { getWorkspacePatterns } from '../workspace'

/**
 * Load Bun catalog workspace from root `package.json`.
 */
export async function loadBunCatalogWorkspace(cwd: string): Promise<CatalogWorkspace | undefined> {
  const rootPackagePath = findBunWorkspaceRoot(cwd)
  if (!rootPackagePath)
    return undefined

  const packageJson = await readJsonFile(rootPackagePath)
  if (!packageJson)
    return undefined

  const workspaces = isRecord(packageJson.workspaces) ? packageJson.workspaces : undefined
  const defaultCatalog = toStringMap(workspaces?.catalog ?? packageJson.catalog)
  const namedCatalogs = toNestedStringMap(workspaces?.catalogs ?? packageJson.catalogs)
  const hasDefaultCatalog = isRecord(workspaces?.catalog) || isRecord(packageJson.catalog)

  if (!hasDefaultCatalog && Object.keys(namedCatalogs).length === 0)
    return undefined

  const workspace: CatalogWorkspace = {
    root: dirname(rootPackagePath),
    workspacePatterns: getWorkspacePatterns(packageJson),
    hasDefaultCatalog,
    defaultCatalog,
    namedCatalogs,
    save: async () => {
      await writeFile(
        rootPackagePath,
        `${JSON.stringify(packageJson, null, 2)}\n`,
        'utf-8',
      )
    },
    setCatalogSpec: (catalog: string, packageName: string, specifier: string) => {
      if (catalog === DEFAULT_CATALOG_NAME) {
        if (isRecord(packageJson.workspaces)) {
          const target = ensureRecord(packageJson.workspaces, 'catalog')
          target[packageName] = specifier
        }
        else {
          const target = ensureRecord(packageJson, 'catalog')
          target[packageName] = specifier
        }
        defaultCatalog[packageName] = specifier
        workspace.hasDefaultCatalog = true
        return
      }

      if (isRecord(packageJson.workspaces)) {
        const catalogs = ensureRecord(packageJson.workspaces, 'catalogs')
        const target = ensureRecord(catalogs, catalog)
        target[packageName] = specifier
      }
      else {
        const catalogs = ensureRecord(packageJson, 'catalogs')
        const target = ensureRecord(catalogs, catalog)
        target[packageName] = specifier
      }

      const catalogMap = namedCatalogs[catalog] ||= {}
      catalogMap[packageName] = specifier
    },
  }

  return workspace
}

/**
 * Locate Bun workspace root by traversing upward to the first package.json that
 * defines a `workspaces` field.
 */
function findBunWorkspaceRoot(cwd: string): string | undefined {
  let current = resolve(cwd)
  while (true) {
    const packageJsonPath = join(current, 'package.json')
    if (existsSync(packageJsonPath)) {
      try {
        const raw = readFileSync(packageJsonPath, 'utf-8')
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed.workspaces) || isRecord(parsed.workspaces))
          return packageJsonPath
      }
      catch {
      }
    }

    const parent = dirname(current)
    if (parent === current)
      return undefined
    current = parent
  }
}
