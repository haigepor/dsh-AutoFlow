/** Desktop build precedence shared by packaging, publication, and installed clients. */
import { compare, parse } from 'semver'

/**
 * Read a dated Desktop suffix, including retained Windows timestamp builds.
 * @param {string} version - Complete semantic version.
 * @returns {{ productVersion: string, date: string, timestamp: string, sequence: string[] } | undefined} Dated identity, or undefined for an ordinary product version.
 */
export function desktopBuildIdentity(version) {
  const parsed = parse(version)
  if (parsed === null) return undefined
  const fields = parsed.prerelease.map(String)
  const dateIndex = fields.findIndex((field, index) => index > 0 && /^(?:\d{8}|\d{14})$/u.test(field))
  if (dateIndex < 0) return undefined
  const segment = fields[dateIndex]
  const sequence = fields.slice(dateIndex + 1)
  if (sequence.length > 2 || sequence.some(field => !/^\d+$/u.test(field))
    || segment.length === 8 && sequence.length === 0) return undefined
  const date = segment.slice(0, 8)
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(4, 6))
  const day = Number(date.slice(6, 8))
  const calendar = new Date(Date.UTC(year, month - 1, day))
  if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day) return undefined
  const timestamp = segment.slice(8)
  if (timestamp && (Number(timestamp.slice(0, 2)) > 23 || Number(timestamp.slice(2, 4)) > 59 || Number(timestamp.slice(4, 6)) > 59)) return undefined
  return { productVersion: `${parsed.major}.${parsed.minor}.${parsed.patch}-${fields.slice(0, dateIndex).join('.')}`,
    date, timestamp, sequence }
}

function order(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Compare Desktop versions without changing their wire or artifact identifiers.
 * @param {string} left - First installed or published version.
 * @param {string} right - Second installed or published version.
 * @returns {-1 | 0 | 1} Negative, zero, or positive precedence.
 */
export function compareDesktopVersions(left, right) {
  const a = desktopBuildIdentity(left)
  const b = desktopBuildIdentity(right)
  if (a !== undefined && b !== undefined && a.productVersion === b.productVersion) {
    const date = order(a.date, b.date)
    if (date !== 0) return date
    for (let index = 0; index < Math.max(a.sequence.length, b.sequence.length); index++) {
      const sequence = order(BigInt(a.sequence[index] ?? '0'), BigInt(b.sequence[index] ?? '0'))
      if (sequence !== 0) return sequence
    }
    if (a.timestamp && b.timestamp) return order(a.timestamp, b.timestamp)
    return order(a.timestamp ? 0 : 1, b.timestamp ? 0 : 1)
  }
  return compare(left, right)
}
