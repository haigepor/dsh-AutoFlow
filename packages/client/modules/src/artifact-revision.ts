/** Packaged Client revisions shared by the Desktop preparer and Host artifact reader. */

/** Reserved entry comment written after a packaged Client's outputs are materialized. */
export const CLIENT_ARTIFACT_REVISION_PREFIX = '//# dsh-client-artifact='

/**
 * Read the packaged build's revision before its external source-map footer.
 * @param bundle - Client entry bytes, including the preparer's optional revision comment.
 * @returns The build revision, or undefined for entries built without the comment.
 * @throws When the reserved completion comment contains a malformed revision.
 */
export function readClientArtifactRevision(bundle: Uint8Array): string | undefined {
  // The revision marker and the packaged entry's external source-map footer fit within this suffix.
  const suffix = new TextDecoder().decode(bundle.subarray(-256))
  const line = suffix.split(/\r?\n/u).findLast(value => value.startsWith(CLIENT_ARTIFACT_REVISION_PREFIX))
  if (line === undefined) return undefined
  const revision = line.slice(CLIENT_ARTIFACT_REVISION_PREFIX.length)
  if (!/^[a-f\d]{12}$/u.test(revision)) throw new Error('client-modules: malformed Client artifact revision')
  return revision
}
