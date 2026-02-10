import type { Agent } from 'package-manager-detector'
import type { RunnerContext } from './runner'
import { existsSync, readFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import process from 'node:process'
import prompts from '@posva/prompts'
import { globSync } from 'tinyglobby'
import YAML from 'yaml'
import { fetchNpmLatestVersion } from './fetch'
import { IGNORE_PATHS } from './monorepo'

const DEFAULT_CATALOG_NAME = 'default'
const CREATE_CATALOG_VALUE = '__create_catalog__'
const SKIP_CATALOG_VALUE = '__skip_catalog__'

const SAFE_BOOLEAN_FLAGS = new Set([
  '-d',
  '--dev',
  '--save-dev',
  '-D',
  '-O',
  '--optional',
  '--save-optional',
  '-E',
  '--exact',
  '-T',
  '--tilde',
  '--save-peer',
  '--peer',
  '--prefer-offline',
  '--prefer-online',
  '--offline',
  '--ignore-scripts',
  '--no-optional',
  '--audit',
  '--no-audit',
])

interface StringMap {
  [key: string]: string
}

interface CatalogWorkspace {
  root: string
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

interface ParsedArgSpec extends ParsedSpec {
  index: number
}

interface SplitArgsResult {
  safe: boolean
  dependencies: ParsedArgSpec[]
}

export class CatalogResolutionCancelled extends Error {
  constructor() {
    super('Catalog resolution was cancelled by user')
  }
}

/**
 * Parse a dependency token into package name and explicit specifier.
 *
 * This keeps support for scoped packages and compound specifiers such as
 * `npm:foo@1`, where splitting at the last meaningful `@` is required.
 */
export function parseSpec(raw: string): ParsedSpec {
  const value = raw.trim()
  if (!value)
    return { name: value }

  const slashIndex = value.indexOf('/')
  const splitIndex = value.startsWith('@')
    ? value.indexOf('@', slashIndex + 1)
    : value.indexOf('@')

  if (splitIndex <= 0)
    return { name: value }

  const name = value.slice(0, splitIndex)
  const specifier = value.slice(splitIndex + 1)
  return specifier
    ? { name, specifier }
    : { name }
}

/**
 * Resolve install arguments to prefer workspace and catalog protocols.
 *
 * The logic is intentionally conservative: when arguments are not safely
 * interpretable as plain install specs, it falls back to the original args.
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

  const workspacePackages = await loadWorkspacePackageNames(workspace.root)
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
      if (!latest)
        continue
      workspace.setCatalogSpec(catalog, dependency.name, `^${latest}`)
      hasCatalogChanges = true
    }

    args[dependency.index] = formatSpec(dependency.name, toCatalogReference(catalog))
  }

  if (hasCatalogChanges)
    await workspace.save()

  return args
}

/**
 * Keep catalog resolution limited to explicit add flows and avoid mutating
 * install/frozen/global commands that should preserve existing behavior.
 */
function isAddCommand(args: string[]): boolean {
  if (args.length === 0)
    return false
  if (args.includes('-g'))
    return false
  if (args.includes('--frozen') || args.includes('--frozen-if-present'))
    return false
  if (args.every(arg => arg.startsWith('-')))
    return false
  return true
}

/**
 * Extract install specs only when every flag is a known boolean switch.
 *
 * This avoids misclassifying option values like `--filter foo` as package
 * names, which would lead to incorrect catalog rewrites.
 */
function splitInstallArgs(args: string[]): SplitArgsResult {
  const dependencies: ParsedArgSpec[] = []

  for (const [index, arg] of args.entries()) {
    if (arg === '--')
      return { safe: false, dependencies: [] }

    if (arg.startsWith('-')) {
      if (!SAFE_BOOLEAN_FLAGS.has(arg))
        return { safe: false, dependencies: [] }
      continue
    }

    const parsed = parseSpec(arg)
    if (!parsed.name)
      return { safe: false, dependencies: [] }

    dependencies.push({
      index,
      ...parsed,
    })
  }

  return { safe: true, dependencies }
}

function shouldPrompt(ctx?: RunnerContext): boolean {
  if (ctx?.programmatic)
    return false
  if (process.env.CI)
    return false
  return Boolean(process.stdout?.isTTY)
}

async function loadCatalogWorkspace(agent: Agent, cwd?: string): Promise<CatalogWorkspace | undefined> {
  if (agent === 'pnpm')
    return loadPnpmCatalogWorkspace(cwd)
  if (agent === 'yarn@berry')
    return loadYarnCatalogWorkspace(cwd)
  if (agent === 'bun')
    return loadBunCatalogWorkspace(cwd)
  return undefined
}

async function loadPnpmCatalogWorkspace(cwd?: string): Promise<CatalogWorkspace | undefined> {
  const configPath = findUp(cwd ?? process.cwd(), 'pnpm-workspace.yaml')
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

async function loadYarnCatalogWorkspace(cwd?: string): Promise<CatalogWorkspace | undefined> {
  const configPath = findUp(cwd ?? process.cwd(), '.yarnrc.yml')
  if (!configPath)
    return undefined
  return loadGenericYamlCatalogWorkspace(configPath)
}

async function loadBunCatalogWorkspace(cwd?: string): Promise<CatalogWorkspace | undefined> {
  const rootPackagePath = findBunWorkspaceRoot(cwd ?? process.cwd())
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
 * Load catalog workspace from generic YAML config files (e.g., .yarnrc.yml).
 * Uses YAML.parseDocument to preserve original formatting, comments, and whitespace.
 */
async function loadGenericYamlCatalogWorkspace(configPath: string): Promise<CatalogWorkspace | undefined> {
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

async function loadWorkspacePackageNames(root: string): Promise<Set<string>> {
  const packageJsonPaths = globSync('**/package.json', {
    ignore: IGNORE_PATHS,
    cwd: root,
    onlyFiles: true,
    dot: false,
    expandDirectories: false,
  })

  const names = new Set<string>()
  for (const relativePath of packageJsonPaths) {
    const path = join(root, relativePath)
    const json = await readJsonFile(path)
    if (!json)
      continue
    if (typeof json.name === 'string')
      names.add(json.name)
  }

  return names
}

async function readJsonFile(path: string): Promise<Record<string, unknown> | undefined> {
  if (!existsSync(path))
    return undefined

  try {
    const raw = await readFile(path, 'utf-8')
    return JSON.parse(raw)
  }
  catch {
    return undefined
  }
}

async function promptSelectCatalog(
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

function listCatalogNames(workspace: CatalogWorkspace): string[] {
  const catalogNames = new Set<string>()
  if (workspace.hasDefaultCatalog)
    catalogNames.add(DEFAULT_CATALOG_NAME)
  Object.keys(workspace.namedCatalogs)
    .sort()
    .forEach(name => catalogNames.add(name))
  return [...catalogNames]
}

function findCatalogForPackage(workspace: CatalogWorkspace, packageName: string): string | undefined {
  if (workspace.defaultCatalog[packageName])
    return DEFAULT_CATALOG_NAME

  const names = Object.keys(workspace.namedCatalogs).sort()
  for (const name of names) {
    if (workspace.namedCatalogs[name]?.[packageName])
      return name
  }
}

function getCatalogEntry(
  workspace: CatalogWorkspace,
  catalog: string,
  packageName: string,
): string | undefined {
  if (catalog === DEFAULT_CATALOG_NAME)
    return workspace.defaultCatalog[packageName]
  return workspace.namedCatalogs[catalog]?.[packageName]
}

function formatSpec(name: string, specifier: string): string {
  return `${name}@${specifier}`
}

function toCatalogReference(catalog: string): string {
  if (catalog === DEFAULT_CATALOG_NAME)
    return 'catalog:'
  return `catalog:${catalog}`
}

function toStringMap(value: unknown): StringMap {
  if (!isRecord(value))
    return {}

  const result: StringMap = {}
  for (const [key, specifier] of Object.entries(value)) {
    if (typeof specifier === 'string')
      result[key] = specifier
  }
  return result
}

function toNestedStringMap(value: unknown): Record<string, StringMap> {
  if (!isRecord(value))
    return {}

  const result: Record<string, StringMap> = {}
  for (const [key, nested] of Object.entries(value)) {
    const entry = toStringMap(nested)
    if (Object.keys(entry).length > 0 || isRecord(nested))
      result[key] = entry
  }
  return result
}

function ensureRecord(target: Record<string, unknown>, key: string): Record<string, unknown> {
  if (!isRecord(target[key]))
    target[key] = {}
  return target[key] as Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Set a value in a YAML Document while preserving original formatting.
 *
 * Unlike YAML.stringify which reformats the entire document, this directly
 * manipulates the AST to update or insert values while keeping:
 * - Original whitespace and indentation
 * - Comments
 * - Quote style
 * - Key ordering (new keys inserted in alphabetical order)
 *
 * Similar approach to pnpm-workspace-yaml's setPath implementation.
 */
function setDocumentPath(document: YAML.Document, path: string[], value: string): void {
  let map = path.length === 1 ? document.contents : document.getIn(path.slice(0, -1))

  if (!map || !YAML.isMap(map)) {
    const newMap = document.createNode({}) as YAML.YAMLMap
    if (path.length > 1)
      document.setIn(path.slice(0, -1), newMap)
    else
      document.contents = newMap as any
    map = newMap
  }

  const key = path[path.length - 1]
  const items = (map as YAML.YAMLMap).items
  const existingPair = items.find((item) => {
    if (!YAML.isPair(item))
      return false
    const itemKey = YAML.isScalar(item.key) ? item.key.value : item.key
    return itemKey === key
  })

  if (existingPair && YAML.isPair(existingPair)) {
    if (YAML.isScalar(existingPair.value)) {
      if (existingPair.value.value !== value)
        existingPair.value.value = value
    }
    else {
      existingPair.value = value
    }
  }
  else {
    const keys = items
      .filter(item => YAML.isPair(item))
      .map((item) => {
        const pair = item as YAML.Pair
        return YAML.isScalar(pair.key) ? String(pair.key.value) : String(pair.key)
      })

    let index = 0
    for (; index < keys.length; index++) {
      if (keys[index].localeCompare(key) > 0)
        break
    }

    const newPair = new YAML.Pair(key, value)
    items.splice(index, 0, newPair)
  }
}

function findUp(cwd: string, filename: string): string | undefined {
  let current = resolve(cwd)

  while (true) {
    const filePath = join(current, filename)
    if (existsSync(filePath))
      return filePath

    const parent = dirname(current)
    if (parent === current)
      return undefined
    current = parent
  }
}

function findBunWorkspaceRoot(cwd: string): string | undefined {
  let current = resolve(cwd)

  while (true) {
    const packageJsonPath = join(current, 'package.json')
    if (existsSync(packageJsonPath)) {
      try {
        const raw = readFileSyncUtf8(packageJsonPath)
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

function readFileSyncUtf8(path: string): string {
  return readFileSync(path, 'utf-8')
}
