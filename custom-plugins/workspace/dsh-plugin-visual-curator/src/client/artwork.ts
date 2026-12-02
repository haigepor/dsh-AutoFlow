/** URLs for fixed artwork served by the Visual Curator Host. */

/** @param file Packaged artwork filename. @returns A URL relative to the application's base path. */
export function curatorArtworkUrl(file: string): string {
  const path = `api/visual-curator/artwork/${file}`
  return typeof document !== 'undefined' && document.baseURI ? new URL(path, document.baseURI).href : `/${path}`
}
