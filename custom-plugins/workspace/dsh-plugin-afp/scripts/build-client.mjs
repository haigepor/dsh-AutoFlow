import { fileURLToPath } from 'node:url'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { CATEGORY_PROFILES, LANDSCAPE_LOCATION_EXCLUSIONS } from '../src/vendor/auto-afp-img/afp-photo-search.mjs'
import { buildSearchCatalog } from '../src/shared/afp-search-catalog.js'
import { buildClient } from '../../../build-client.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const isolated = process.argv[2] === '--outdir' && process.argv[3]
const output = isolated ? resolve(process.argv[3]) : root
const catalog = JSON.stringify(buildSearchCatalog(CATEGORY_PROFILES, LANDSCAPE_LOCATION_EXCLUSIONS), null, 2) + '\n'
if (isolated) await mkdir(resolve(output, 'src/client'), { recursive: true })
await writeFile(isolated ? resolve(output, 'src/client/afp-search-catalog.json') : new URL('../src/client/afp-search-catalog.json', import.meta.url), catalog, 'utf8')
await buildClient({ root, output })
