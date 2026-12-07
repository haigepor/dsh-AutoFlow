import { expect, it } from 'vitest'
import { gt } from 'semver'
import { compareDesktopVersions } from '../src/desktop-version.mjs'

it.each([
  ['0.2.3-alpha.3.20261207.1', '0.2.3-alpha.3.20261206091500'],
  ['0.2.3-alpha.3.20261207.2', '0.2.3-alpha.3.20261207.1'],
  ['0.2.3-alpha.3.20261208.1', '0.2.3-alpha.3.20261207.99'],
  ['0.2.3-alpha.3.20261207235959.2', '0.2.3-alpha.3.20261207.1'],
  ['0.2.3-alpha.3.20261207.3', '0.2.3-alpha.3.20261207235959.2'],
  ['0.2.3-alpha.3.20261207.2.1', '0.2.3-alpha.3.20261207.2'],
  ['0.2.3-alpha.4', '0.2.3-alpha.3.20991231235959'],
  ['0.2.3', '0.2.3-alpha.3.20991231.99'],
  ['0.2.4-alpha.1', '0.2.3-alpha.3.20991231.99'],
  ['1.0.0-test.20261207.1', '1.0.0-test.20261206091500'],
  ['0.2.3-alpha.3.20261206100000.1', '0.2.3-alpha.3.20261206091500.1'],
])('orders %s after %s while rejecting the reverse upgrade', (newer, older) => {
  expect(compareDesktopVersions(newer, older)).toBe(1)
  expect(compareDesktopVersions(older, newer)).toBe(-1)
  expect(compareDesktopVersions(newer, newer)).toBe(0)
})

it('keeps mixed timestamp and daily builds in a transitive total order', () => {
  const builds = ['20261206091500.1', '20261206100000.1', '20261206.1',
    '20261206143119.2', '20261206.2', '20261206.3', '20261207.1']
    .map(suffix => `0.2.3-alpha.3.${suffix}`)
  for (let older = 0; older < builds.length; older++) {
    for (let newer = older + 1; newer < builds.length; newer++) {
      expect(compareDesktopVersions(builds[newer]!, builds[older]!)).toBe(1)
    }
  }
})

it('makes the approved bridge discoverable by unmodified legacy clients', () => {
  const bridge = '0.2.3-alpha.3.20261207143119.2'
  expect(gt(bridge, '0.2.3-alpha.3.20261206091500')).toBe(true)
  expect(gt(bridge, '0.2.3-alpha.3.20261207.1')).toBe(true)
  expect(compareDesktopVersions('0.2.3-alpha.3.20261207.3', bridge)).toBe(1)
})
