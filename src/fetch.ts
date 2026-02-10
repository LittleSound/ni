import type { Choice } from '@posva/prompts'
import process from 'node:process'
import c from 'ansis'
import { formatPackageWithUrl } from './utils'

export interface NpmPackage {
  name: string
  description: string
  version: string
  keywords: string[]
  date: string
  links: {
    npm: string
    homepage: string
    repository: string
  }
}

interface NpmRegistryResponse {
  objects: { package: NpmPackage }[]
}

interface NpmLatestResponse {
  version?: string
}

export async function fetchNpmPackages(pattern: string): Promise<Choice[]> {
  const registryLink = (pattern: string) =>
    `https://registry.npmjs.com/-/v1/search?text=${pattern}&size=35`

  const terminalColumns = process.stdout?.columns || 80

  try {
    const result = await fetch(registryLink(pattern))
      .then(res => res.json()) as NpmRegistryResponse

    return result.objects.map(({ package: pkg }) => ({
      title: formatPackageWithUrl(
        `${pkg.name.padEnd(30, ' ')} ${c.blue`v${pkg.version}`}`,
        pkg.links.repository ?? pkg.links.npm,
        terminalColumns,
      ),
      value: pkg,
    }))
  }
  catch {
    console.error('Error when fetching npm registry')
    process.exit(1)
  }
}

/**
 * Resolve the latest published version from npm registry for a package.
 *
 * Returning `undefined` allows callers to gracefully fallback when network
 * requests fail, instead of crashing the command execution flow.
 */
export async function fetchNpmLatestVersion(packageName: string): Promise<string | undefined> {
  const registryLink = `https://registry.npmjs.org/${encodeURIComponent(packageName).replace(/%40/g, '@')}/latest`

  try {
    const result = await fetch(registryLink)
      .then(res => res.json()) as NpmLatestResponse
    return result.version
  }
  catch {
    return undefined
  }
}
