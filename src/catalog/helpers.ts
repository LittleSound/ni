import type { StringMap } from './types'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'

/**
 * Narrow unknown values to plain object records for safe structural checks.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Ensure an object key is a mutable record and return it for nested updates.
 */
export function ensureRecord(target: Record<string, unknown>, key: string): Record<string, unknown> {
  if (!isRecord(target[key]))
    target[key] = {}
  return target[key] as Record<string, unknown>
}

/**
 * Normalize unknown map-like data into `Record<string, string>`.
 */
export function toStringMap(value: unknown): StringMap {
  if (!isRecord(value))
    return {}

  const result: StringMap = {}
  for (const [key, specifier] of Object.entries(value)) {
    if (typeof specifier === 'string')
      result[key] = specifier
  }
  return result
}

/**
 * Normalize unknown nested map-like data into `Record<string, StringMap>`.
 */
export function toNestedStringMap(value: unknown): Record<string, StringMap> {
  if (!isRecord(value))
    return {}

  const result: Record<string, StringMap> = {}
  for (const [key, nested] of Object.entries(value)) {
    const entry = toStringMap(nested)
    if (Object.keys(entry).length || isRecord(nested))
      result[key] = entry
  }
  return result
}

/**
 * Convert unknown arrays to a clean list of non-empty string values.
 */
export function toStringArray(value: unknown): string[] {
  if (!Array.isArray(value))
    return []
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0)
}

/**
 * Read JSON file if it exists and can be parsed; otherwise return undefined.
 */
export async function readJsonFile(path: string): Promise<Record<string, unknown> | undefined> {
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

/**
 * Walk up from cwd to locate a file in ancestors.
 */
export function findUp(cwd: string, filename: string): string | undefined {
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
