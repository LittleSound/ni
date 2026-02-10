import type { Choice } from '@posva/prompts'
import type { Agent } from 'package-manager-detector'
import type { RunnerContext } from '../runner'
import process from 'node:process'
import prompts from '@posva/prompts'
import c from 'ansis'
import { Fzf } from 'fzf'
import { CatalogResolutionCancelled, resolveCatalogInstallArgs } from '../catalog'
import { fetchNpmPackages } from '../fetch'
import { parseNi } from '../parse'
import { exclude } from '../utils'

/**
 * Resolve `ni` command input with optional interactive selection flow.
 *
 * Keeping this logic in a pure helper lets tests cover the same code path
 * used by the CLI entrypoint, avoiding drift between tests and runtime.
 */
export async function runNiCommand(agent: Agent, args: string[], ctx?: RunnerContext) {
  const isInteractive = args[0] === '-i'

  if (isInteractive) {
    let fetchPattern: string

    if (args[1] && !args[1].startsWith('-')) {
      fetchPattern = args[1]
    }
    else {
      const { pattern } = await prompts({
        type: 'text',
        name: 'pattern',
        message: 'search for package',
      })
      fetchPattern = pattern
    }

    if (!fetchPattern) {
      process.exitCode = 1
      return
    }

    const packages = await fetchNpmPackages(fetchPattern)
    if (!packages.length) {
      console.error('No results found')
      process.exitCode = 1
      return
    }

    const fzf = new Fzf(packages, {
      selector: (item: Choice) => item.title,
      casing: 'case-insensitive',
    })

    const { dependency } = await prompts({
      type: 'autocomplete',
      name: 'dependency',
      choices: packages,
      instructions: false,
      message: 'choose a package to install',
      limit: 15,
      async suggest(input: string, choices: Choice[]) {
        const results = fzf.find(input)
        return results.map(r => choices.find((choice: any) => choice.value === r.item.value))
      },
    })

    if (!dependency) {
      process.exitCode = 1
      return
    }

    args = exclude(args, '-d', '-p', '-i')

    /**
     * Yarn and Bun do not support peer installation flag in this workflow.
     */
    const canInstallPeers = ['npm', 'pnpm'].includes(agent)

    const { mode } = await prompts({
      type: 'select',
      name: 'mode',
      message: `install ${c.yellow(dependency.name)} as`,
      choices: [
        {
          title: 'prod',
          value: '',
          selected: true,
        },
        {
          title: 'dev',
          value: '-D',
        },
        {
          title: 'peer',
          value: '--save-peer',
          disabled: !canInstallPeers,
        },
      ],
    })

    if (mode === undefined) {
      process.exitCode = 1
      return
    }

    args.push(dependency.name)
    if (mode)
      args.push(mode)
  }

  try {
    args = await resolveCatalogInstallArgs(agent, args, ctx)
  }
  catch (error) {
    if (error instanceof CatalogResolutionCancelled) {
      process.exitCode = 1
      return
    }
    throw error
  }

  return parseNi(agent, args, ctx)
}
