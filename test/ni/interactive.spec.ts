import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import prompts from '@posva/prompts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runNiCommand } from '../../src/commands/niRunner'
import { fetchNpmLatestVersion, fetchNpmPackages } from '../../src/fetch'
import { serializeCommand } from '../../src/parse'

vi.mock('@posva/prompts')
vi.mock('../../src/fetch')

describe('interactive mode - Ctrl+C cancellation', () => {
  let originalExitCode: typeof process.exitCode
  const originalIsTTY = process.stdout.isTTY

  beforeEach(() => {
    originalExitCode = process.exitCode
    process.exitCode = 0
    vi.clearAllMocks()
  })

  afterEach(() => {
    process.exitCode = originalExitCode
    process.stdout.isTTY = originalIsTTY
  })

  async function createFixture(files: Array<{ path: string, content: string }>): Promise<string> {
    const cwd = await mkdtemp(path.join(tmpdir(), 'ni-interactive-'))
    for (const file of files) {
      const target = path.join(cwd, file.path)
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, file.content, 'utf-8')
    }
    return cwd
  }

  it('should exit gracefully when user cancels package selection with Ctrl+C', async () => {
    vi.mocked(prompts)
      .mockResolvedValueOnce({ pattern: 'react' })
      .mockResolvedValueOnce({ dependency: undefined })

    vi.mocked(fetchNpmPackages).mockResolvedValue([
      { title: 'react', value: 'react' },
      { title: 'react-dom', value: 'react-dom' },
    ])

    const result = await runNiCommand('npm', ['-i'])

    expect(process.exitCode).toBe(1)
    expect(result).toBeUndefined()
  })

  it('should exit gracefully when user cancels installation mode selection with Ctrl+C', async () => {
    vi.mocked(prompts)
      .mockResolvedValueOnce({ pattern: 'react' })
      .mockResolvedValueOnce({ dependency: { name: 'react', value: 'react' } })
      .mockResolvedValueOnce({ mode: undefined })

    vi.mocked(fetchNpmPackages).mockResolvedValue([
      { title: 'react', value: 'react' },
    ])

    const result = await runNiCommand('npm', ['-i'])

    expect(process.exitCode).toBe(1)
    expect(result).toBeUndefined()
  })

  it('should exit gracefully when user cancels initial search pattern with Ctrl+C', async () => {
    vi.mocked(prompts)
      .mockResolvedValueOnce({ pattern: undefined })

    const result = await runNiCommand('npm', ['-i'])

    expect(process.exitCode).toBe(1)
    expect(result).toBeUndefined()
  })

  it('should support catalog selection in interactive prod mode', async () => {
    process.stdout.isTTY = true
    vi.mocked(prompts)
      .mockResolvedValueOnce({ pattern: 'react' })
      .mockResolvedValueOnce({ dependency: { name: 'react', value: 'react' } })
      .mockResolvedValueOnce({ mode: '' })
      .mockResolvedValueOnce({ catalog: 'frontend' })
    vi.mocked(fetchNpmLatestVersion).mockResolvedValue('19.0.0')
    vi.mocked(fetchNpmPackages).mockResolvedValue([
      { title: 'react', value: 'react' },
    ])

    const cwd = await createFixture([
      {
        path: 'package.json',
        content: JSON.stringify({ name: 'root' }, null, 2),
      },
      {
        path: 'pnpm-workspace.yaml',
        content: [
          'packages:',
          '  - packages/*',
          'catalogs:',
          '  frontend: {}',
          '  tooling: {}',
          '',
        ].join('\n'),
      },
      {
        path: 'packages/foo/package.json',
        content: JSON.stringify({ name: '@acme/foo' }, null, 2),
      },
    ])

    const result = await runNiCommand('pnpm', ['-i'], { cwd })
    expect(process.exitCode).toBe(0)
    expect(serializeCommand(result)).toBe('pnpm add react@catalog:frontend')
  })
})
