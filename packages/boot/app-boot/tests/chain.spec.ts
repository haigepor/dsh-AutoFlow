import { describe, expect, test } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CHAIN_ENV,
  CHAIN_MARKER_FILENAME,
  clearChain,
  parseChain,
  resolveChain,
  writeChain,
} from '../src/chain.ts'

function tempProfile(): string {
  return mkdtempSync(join(tmpdir(), 'dsh-chain-'))
}

describe('parseChain', () => {
  test('accepts every supported chain and trims surrounding whitespace', () => {
    expect(parseChain('standard')).toBe('standard')
    expect(parseChain('redteam')).toBe('redteam')
    expect(parseChain('  redteam\n')).toBe('redteam')
  })

  test('rejects an unsupported chain and names the alternatives', () => {
    expect(() => parseChain('jailbreak')).toThrow(/unknown launch chain "jailbreak": expected one of standard, redteam/u)
  })
})

describe('resolveChain', () => {
  test('defaults to standard when neither the environment nor the marker selects one', () => {
    const dir = tempProfile()
    try {
      const resolved = resolveChain(dir, {})
      expect(resolved.chain).toBe('standard')
      expect(resolved.source).toBe('default')
      expect(resolved.markerPath).toBe(join(dir, CHAIN_MARKER_FILENAME))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('reads the marker when the environment is silent', () => {
    const dir = tempProfile()
    try {
      writeFileSync(join(dir, CHAIN_MARKER_FILENAME), 'redteam\n')
      const resolved = resolveChain(dir, {})
      expect(resolved.chain).toBe('redteam')
      expect(resolved.source).toBe('marker')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('lets the environment outrank the marker so one launch can force a chain', () => {
    const dir = tempProfile()
    try {
      writeFileSync(join(dir, CHAIN_MARKER_FILENAME), 'redteam\n')
      const resolved = resolveChain(dir, { [CHAIN_ENV]: 'standard' })
      expect(resolved.chain).toBe('standard')
      expect(resolved.source).toBe('environment')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('treats an empty or whitespace environment value as unset', () => {
    const dir = tempProfile()
    try {
      writeFileSync(join(dir, CHAIN_MARKER_FILENAME), 'redteam\n')
      expect(resolveChain(dir, { [CHAIN_ENV]: '' }).source).toBe('marker')
      expect(resolveChain(dir, { [CHAIN_ENV]: '   ' }).source).toBe('marker')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('fails loud on an unsupported marker instead of silently booting standard', () => {
    const dir = tempProfile()
    try {
      writeFileSync(join(dir, CHAIN_MARKER_FILENAME), 'jailbreak\n')
      expect(() => resolveChain(dir, {})).toThrow(/unknown launch chain/u)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('fails loud on an unsupported environment value', () => {
    const dir = tempProfile()
    try {
      expect(() => resolveChain(dir, { [CHAIN_ENV]: 'nope' })).toThrow(/unknown launch chain/u)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('writeChain and clearChain', () => {
  test('persists a selection the next launch resolves from the marker', () => {
    const dir = tempProfile()
    try {
      writeChain(dir, 'redteam')
      expect(resolveChain(dir, {}).chain).toBe('redteam')
      writeChain(dir, 'standard')
      expect(resolveChain(dir, {}).chain).toBe('standard')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('refuses to persist an unsupported chain', () => {
    const dir = tempProfile()
    try {
      expect(() => writeChain(dir, 'jailbreak' as never)).toThrow(/unknown launch chain/u)
      expect(existsSync(join(dir, CHAIN_MARKER_FILENAME))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('drops the marker so the next launch falls back to the default', () => {
    const dir = tempProfile()
    try {
      writeChain(dir, 'redteam')
      clearChain(dir)
      expect(existsSync(join(dir, CHAIN_MARKER_FILENAME))).toBe(false)
      expect(resolveChain(dir, {}).source).toBe('default')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('clearing an absent marker is a no-op', () => {
    const dir = tempProfile()
    try {
      expect(() => clearChain(dir)).not.toThrow()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
