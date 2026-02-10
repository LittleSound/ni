import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import prompts from '@posva/prompts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseSpec, resolveCatalogInstallArgs } from '../../src/catalog'
import { fetchNpmLatestVersion } from '../../src/fetch'

vi.mock('@posva/prompts')
vi.mock('../../src/fetch', () => ({
  fetchNpmLatestVersion: vi.fn(),
}))

describe('parseSpec', () => {
  it('supports plain and scoped package names', () => {
    expect(parseSpec('ni')).toEqual({ name: 'ni' })
    expect(parseSpec('@antfu/ni')).toEqual({ name: '@antfu/ni' })
    expect(parseSpec('ni@latest')).toEqual({ name: 'ni', specifier: 'latest' })
    expect(parseSpec('@antfu/ni@catalog:tools')).toEqual({ name: '@antfu/ni', specifier: 'catalog:tools' })
  })
})

describe('resolveCatalogInstallArgs', () => {
  const originalIsTTY = (process.stdout as any).isTTY

  afterEach(() => {
    vi.clearAllMocks()
    ;(process.stdout as any).isTTY = originalIsTTY
  })

  async function createFixture(
    files: Array<{ path: string, content: string }>,
  ): Promise<string> {
    const cwd = await mkdtemp(path.join(tmpdir(), 'ni-catalog-'))
    for (const file of files) {
      const target = path.join(cwd, file.path)
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, file.content, 'utf-8')
    }
    return cwd
  }

  it('reuses existing catalog entries for pnpm', async () => {
    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages: []',
          'catalogs:',
          '  prod:',
          '    react: ^19.0.0',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('pnpm', ['react', '-D'], { cwd, programmatic: true })
    expect(args).toEqual(['react@catalog:prod', '-D'])
    expect(prompts).not.toHaveBeenCalled()
  })

  it('maps default catalog to catalog:default', async () => {
    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages: []',
          'catalog:',
          '  react: ^19.0.0',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('pnpm', ['react'], { cwd, programmatic: true })
    expect(args).toEqual(['react@catalog:default'])
  })

  it('prefers workspace protocol for workspace packages', async () => {
    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'packages/shared/package.json',
        content: JSON.stringify({ name: '@acme/shared' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages:',
          '  - packages/*',
          'catalog: {}',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('pnpm', ['@acme/shared'], { cwd, programmatic: true })
    expect(args).toEqual(['@acme/shared@workspace:*'])
  })

  it('respects workspace patterns instead of scanning all package.json files', async () => {
    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'packages/shared/package.json',
        content: JSON.stringify({ name: '@acme/shared' }, null, 2),
      },
      {
        path: 'examples/demo/package.json',
        content: JSON.stringify({ name: '@acme/demo' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages:',
          '  - packages/*',
          'catalog: {}',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('pnpm', ['@acme/demo'], { cwd, programmatic: true })
    expect(args).toEqual(['@acme/demo'])
  })

  it('does not rewrite non-package install targets', async () => {
    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages: []',
          'catalogs:',
          '  frontend:',
          '    react: ^19.0.0',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs(
      'pnpm',
      ['./local.tgz', 'file:../pkg', 'npm:foo', 'react'],
      { cwd, programmatic: true },
    )

    expect(args).toEqual(['./local.tgz', 'file:../pkg', 'npm:foo', 'react@catalog:frontend'])
  })

  it('prompts for catalog, writes entry, and rewrites dependency', async () => {
    ;(process.stdout as any).isTTY = true
    vi.mocked(prompts).mockResolvedValueOnce({ catalog: 'frontend' })
    vi.mocked(fetchNpmLatestVersion).mockResolvedValue('9.39.2')

    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'shellEmulator: true',
          '',
          'trustPolicy: no-downgrade',
          '',
          'packages: []',
          'catalogs:',
          '  frontend: {}',
          '  tooling: {}',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('pnpm', ['eslint'], { cwd })
    expect(args).toEqual(['eslint@catalog:frontend'])

    const workspaceYaml = await readFile(path.join(cwd, 'pnpm-workspace.yaml'), 'utf-8')
    expect(workspaceYaml).toContain('eslint: ^9.39.2')
    expect(workspaceYaml).toContain('shellEmulator: true')
    expect(workspaceYaml).toContain('trustPolicy: no-downgrade')
    expect(workspaceYaml).toContain('\n\npackages: []')
  })

  it('falls back when prompt is not available', async () => {
    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages: []',
          'catalogs:',
          '  frontend: {}',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('pnpm', ['eslint'], { cwd, programmatic: true })
    expect(args).toEqual(['eslint'])
    expect(prompts).not.toHaveBeenCalled()
  })

  it('warns when resolving npm latest version fails after catalog selection', async () => {
    ;(process.stdout as any).isTTY = true
    vi.mocked(prompts).mockResolvedValueOnce({ catalog: 'frontend' })
    vi.mocked(fetchNpmLatestVersion).mockResolvedValue(undefined)
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages: []',
          'catalogs:',
          '  frontend: {}',
          '  tooling: {}',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('pnpm', ['eslint'], { cwd })
    expect(args).toEqual(['eslint'])
    expect(warnSpy).toHaveBeenCalledTimes(1)
  })

  it('supports bun catalogs from package.json workspaces', async () => {
    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({
          name: 'root',
          workspaces: {
            packages: ['packages/*'],
            catalogs: {
              frontend: {
                react: '^19.0.0',
              },
            },
          },
        }, null, 2),
      },
    ])

    const args = await resolveCatalogInstallArgs('bun', ['react'], { cwd, programmatic: true })
    expect(args).toEqual(['react@catalog:frontend'])
  })

  it('preserves yaml formatting for yarn catalogs', async () => {
    ;(process.stdout as any).isTTY = true
    vi.mocked(prompts).mockResolvedValueOnce({ catalog: 'frontend' })
    vi.mocked(fetchNpmLatestVersion).mockResolvedValue('19.0.0')

    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: '.yarnrc.yml',
        content: [
          'nodeLinker: node-modules',
          '',
          'enableGlobalCache: true',
          '',
          'catalogs:',
          '  frontend: {}',
          '  tooling: {}',
          '',
        ].join('\n'),
      },
    ])

    const args = await resolveCatalogInstallArgs('yarn@berry', ['react'], { cwd })
    expect(args).toEqual(['react@catalog:frontend'])

    const yarnrc = await readFile(path.join(cwd, '.yarnrc.yml'), 'utf-8')
    expect(yarnrc).toContain('react: ^19.0.0')
    expect(yarnrc).toContain('nodeLinker: node-modules')
    expect(yarnrc).toContain('enableGlobalCache: true')
    expect(yarnrc).toMatch(/nodeLinker: node-modules\n\nenableGlobalCache/)
  })
})
