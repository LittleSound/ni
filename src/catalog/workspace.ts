import type { CatalogWorkspace } from './types'
import { join } from 'node:path'
import { globSync } from 'tinyglobby'
import { IGNORE_PATHS } from '../monorepo'
import { isRecord, readJsonFile, toStringArray } from './helpers'

/**
 * Resolve workspace package names from configured workspace patterns only.
 */
export async function loadWorkspacePackageNames(workspace: CatalogWorkspace): Promise<Set<string>> {
  if (!workspace.workspacePatterns.length)
    return new Set<string>()

  const packageJsonPaths = globSync(
    workspace.workspacePatterns.map(toPackageJsonGlob),
    {
      ignore: IGNORE_PATHS,
      cwd: workspace.root,
      onlyFiles: true,
      dot: false,
      expandDirectories: false,
    },
  )

  const names = new Set<string>()
  for (const relativePath of packageJsonPaths) {
    const json = await readJsonFile(join(workspace.root, relativePath))
    if (json && typeof json.name === 'string')
      names.add(json.name)
  }

  return names
}

/**
 * Extract workspace patterns from `package.json` in both array and object forms.
 */
export function getWorkspacePatterns(packageJson?: Record<string, unknown>): string[] {
  if (!packageJson)
    return []

  if (Array.isArray(packageJson.workspaces))
    return toStringArray(packageJson.workspaces)

  if (isRecord(packageJson.workspaces))
    return toStringArray(packageJson.workspaces.packages)

  return []
}

function toPackageJsonGlob(pattern: string): string {
  const isNegated = pattern.startsWith('!')
  const rawPattern = isNegated ? pattern.slice(1) : pattern
  const normalized = rawPattern.endsWith('/package.json')
    ? rawPattern
    : `${rawPattern.replace(/\/+$/, '')}/package.json`
  return isNegated ? `!${normalized}` : normalized
}
