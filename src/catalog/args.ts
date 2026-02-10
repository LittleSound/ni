import type { ParsedSpec, SplitInstallArgsResult } from './types'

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

/**
 * Parse a dependency token into package name and explicit specifier.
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
 * Detect install commands that should be treated as add-dependency flow.
 */
export function isAddCommand(args: string[]): boolean {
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
 * Extract candidate dependency tokens while guarding against ambiguous CLI args.
 */
export function splitInstallArgs(args: string[]): SplitInstallArgsResult {
  const dependencies: SplitInstallArgsResult['dependencies'] = []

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

    if (!parsed.specifier && !isCatalogResolvablePackageName(parsed.name))
      continue

    dependencies.push({
      index,
      ...parsed,
    })
  }

  return { safe: true, dependencies }
}

/**
 * Restrict catalog/workspace rewriting to canonical npm package names only.
 */
function isCatalogResolvablePackageName(name: string): boolean {
  if (!name)
    return false

  if (name.startsWith('@')) {
    const match = name.match(/^@([^/]+)\/([^/]+)$/)
    if (!match)
      return false
    return isValidPackageSegment(match[1]) && isValidPackageSegment(match[2])
  }

  return isValidPackageSegment(name)
}

function isValidPackageSegment(segment: string): boolean {
  if (!segment)
    return false
  if (segment.startsWith('.') || segment.startsWith('_'))
    return false
  if (/[A-Z]/.test(segment))
    return false
  return /^[a-z0-9][a-z0-9._-]*$/.test(segment)
}
