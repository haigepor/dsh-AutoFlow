import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { marketInstallTarget, parseMarketIndex } from '@deepseek-ai/dsh-plugin-market-index'

const indexPath = resolve(import.meta.dirname, 'index.json')
const raw = JSON.parse(readFileSync(indexPath, 'utf8'))
const index = parseMarketIndex(raw, 'https://raw.githubusercontent.com/haigepor/dsh-AutoFlow/main-new/custom-plugins/marketplace/index.json')

console.log(`Validated market index format ${index.format}: ${index.plugins.length} plugin(s)`)
for (const plugin of index.plugins) {
  const latest = plugin.versions[0]
  if (latest === undefined) continue
  const target = marketInstallTarget(plugin.name, latest)
  console.log(`- ${plugin.name}@${latest.version} -> ${target.spec}`)
}
