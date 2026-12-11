/** Capture resolved service tiers before replay executes each model request. */
import { appendFileSync } from 'node:fs'

/**
 * @param ctx - Scenario context providing the LLM event stream.
 * @param config - Output path under the scenario's private DSH home.
 */
export function apply(ctx, config) {
  ctx.on('llm/stream', async function* (options, next) {
    appendFileSync(config.path, JSON.stringify({
      provider: options.provider,
      model: options.model,
      serviceTier: options.serviceTier,
    }) + '\n')
    yield* next()
  })
}
