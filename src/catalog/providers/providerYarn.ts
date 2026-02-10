import type { CatalogWorkspace } from '../types'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import YAML from 'yaml'
import { ensureRecord, findUp, isRecord, readJsonFile, toNestedStringMap, toStringMap } from '../helpers'
import { DEFAULT_CATALOG_NAME } from '../types'
import { getWorkspacePatterns } from '../workspace'
import { setDocumentPath } from '../yamlDocument'

/**
 * Load Yarn Berry catalog workspace from `.yarnrc.yml` while preserving format.
 */
export async function loadYarnCatalogWorkspace(cwd: string): Promise<CatalogWorkspace | undefined> {
  const configPath = findUp(cwd, '.yarnrc.yml')
  if (!configPath)
    return undefined

  const root = dirname(configPath)
  const packageJson = await readJsonFile(join(root, 'package.json'))
  return loadGenericYamlCatalogWorkspace(configPath, getWorkspacePatterns(packageJson))
}

async function loadGenericYamlCatalogWorkspace(
  configPath: string,
  workspacePatterns: string[],
): Promise<CatalogWorkspace | undefined> {
  const raw = await readFile(configPath, 'utf-8')
  const document = YAML.parseDocument(raw)
  const parsed = (document.toJSON() ?? {}) as Record<string, unknown>
  const defaultCatalog = toStringMap(parsed.catalog)
  const namedCatalogs = toNestedStringMap(parsed.catalogs)
  const hasDefaultCatalog = isRecord(parsed.catalog)

  if (!hasDefaultCatalog && Object.keys(namedCatalogs).length === 0)
    return undefined

  const workspace: CatalogWorkspace = {
    root: dirname(configPath),
    workspacePatterns,
    hasDefaultCatalog,
    defaultCatalog,
    namedCatalogs,
    save: async () => {
      const singleQuote = raw.split('\'').length >= raw.split('"').length
      await writeFile(configPath, document.toString({ singleQuote }), 'utf-8')
    },
    setCatalogSpec: (catalog: string, packageName: string, specifier: string) => {
      if (catalog === DEFAULT_CATALOG_NAME) {
        const target = ensureRecord(parsed, 'catalog')
        target[packageName] = specifier
        setDocumentPath(document, ['catalog', packageName], specifier)
        defaultCatalog[packageName] = specifier
        workspace.hasDefaultCatalog = true
        return
      }

      const catalogGroup = ensureRecord(parsed, 'catalogs')
      const target = ensureRecord(catalogGroup, catalog)
      target[packageName] = specifier
      setDocumentPath(document, ['catalogs', catalog, packageName], specifier)
      const catalogMap = namedCatalogs[catalog] ||= {}
      catalogMap[packageName] = specifier
    },
  }

  return workspace
}
