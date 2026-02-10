import type { RunnerContext } from '../runner'

export const DEFAULT_CATALOG_NAME = 'default'
export const CREATE_CATALOG_VALUE = '__create_catalog__'
export const SKIP_CATALOG_VALUE = '__skip_catalog__'

export interface StringMap {
  [key: string]: string
}

export interface CatalogWorkspace {
  root: string
  workspacePatterns: string[]
  hasDefaultCatalog: boolean
  defaultCatalog: StringMap
  namedCatalogs: Record<string, StringMap>
  save: () => Promise<void>
  setCatalogSpec: (catalog: string, packageName: string, specifier: string) => void
}

export interface ParsedSpec {
  name: string
  specifier?: string
}

export interface ParsedArgSpec extends ParsedSpec {
  index: number
}

export interface SplitInstallArgsResult {
  safe: boolean
  dependencies: ParsedArgSpec[]
}

export class CatalogResolutionCancelled extends Error {
  constructor() {
    super('Catalog resolution was cancelled by user')
  }
}

export interface CatalogResolutionContext extends RunnerContext {
  cwd?: string
}
