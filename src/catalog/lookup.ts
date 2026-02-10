import type { CatalogWorkspace } from './types'
import { DEFAULT_CATALOG_NAME } from './types'

export function findCatalogForPackage(workspace: CatalogWorkspace, packageName: string): string | undefined {
  if (workspace.defaultCatalog[packageName])
    return DEFAULT_CATALOG_NAME

  for (const name of Object.keys(workspace.namedCatalogs).sort()) {
    if (workspace.namedCatalogs[name]?.[packageName])
      return name
  }
}

export function getCatalogEntry(
  workspace: CatalogWorkspace,
  catalog: string,
  packageName: string,
): string | undefined {
  if (catalog === DEFAULT_CATALOG_NAME)
    return workspace.defaultCatalog[packageName]
  return workspace.namedCatalogs[catalog]?.[packageName]
}

export function listCatalogNames(workspace: CatalogWorkspace): string[] {
  const names = new Set<string>()
  if (workspace.hasDefaultCatalog)
    names.add(DEFAULT_CATALOG_NAME)
  Object.keys(workspace.namedCatalogs)
    .sort()
    .forEach(name => names.add(name))
  return [...names]
}

export function toCatalogReference(catalog: string): string {
  return `catalog:${catalog}`
}

export function formatSpec(name: string, specifier: string): string {
  return `${name}@${specifier}`
}
