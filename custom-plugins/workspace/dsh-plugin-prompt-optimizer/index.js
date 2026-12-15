// src/host/plugin.ts
import z from "@deepseek-ai/schemastery";
var name = "prompt-optimizer";
var inject = ["webServer", "sessions", "connection", "connection.authentication"];
var Config = z.object({
  provider: z.string().default(""),
  model: z.string().default(""),
  maxOutputTokens: z.number().step(1).min(64).default(1024),
  timeoutMs: z.number().step(1).min(1e3).default(25e3),
  maxInputChars: z.number().step(1).min(200).default(8e3)
});
var SYSTEM_PROMPT = [
  "You are an expert prompt editor for a coding and productivity AI assistant.",
  "Rewrite the user draft so it is clearer, better structured, specific, and immediately actionable.",
  "Rules:",
  "- Keep the exact same language as the user draft (e.g. Simplified Chinese stays Simplified Chinese; English stays English).",
  "- Preserve every concrete requirement, file path, symbol name, URL, quote, and constraint.",
  "- Do not invent unrequested features or answer the prompt yourself.",
  "- Return ONLY the rewritten prompt text, with no markdown fence, no label, and no explanation."
].join("\n");
function cleanOptimizedPrompt(raw) {
  let text = raw.trim();
  const fenced = /^```(?:markdown|md|text|prompt)?\r?\n([\s\S]*?)\r?\n```$/u.exec(text);
  if (fenced?.[1] !== void 0) text = fenced[1].trim();
  text = text.replace(/^(?:优化后的提示词|改写后的提示词|优化结果|optimized prompt|rewritten prompt)\s*[:：]\s*/iu, "").trim();
  return text;
}
function resolvePromptRoute(override, sessionRoute, defaultRoute) {
  const provider = override.provider.trim();
  const model = override.model.trim();
  if (provider !== "" && model !== "") return { provider, model };
  if (sessionRoute !== void 0 && sessionRoute.provider !== "" && sessionRoute.model !== "") return sessionRoute;
  if (defaultRoute !== void 0 && defaultRoute.provider !== "" && defaultRoute.model !== "") return defaultRoute;
  return void 0;
}
function readRouteRecord(value) {
  if (value === null || typeof value !== "object") return void 0;
  const record = value;
  const provider = typeof record.provider === "string" ? record.provider.trim() : "";
  const model = typeof record.model === "string" ? record.model.trim() : "";
  if (provider === "" || model === "") return void 0;
  return { provider, model };
}
function sessionModelRoute(ctx, sessionId) {
  const agents = ctx.get("agents");
  const live = readRouteRecord(agents?.get(sessionId)?.options);
  if (live !== void 0) return live;
  const sessions = ctx.get("sessions");
  const events = sessions?.get(sessionId)?.snapshotEvents?.();
  if (events === void 0) return void 0;
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    if (event?.type !== "request/header") continue;
    const route = readRouteRecord(event.data);
    if (route !== void 0) return route;
  }
  return void 0;
}
function defaultModelRoute(ctx) {
  const service = ctx.get("agentDefaultModel");
  const selection = service?.currentSelection();
  if (selection === null || typeof selection !== "object") return void 0;
  const record = selection;
  return readRouteRecord(record) ?? readRouteRecord(record.route);
}
function writeJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text)
  });
  res.end(text);
}
async function readJsonBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += buf.length;
    if (size > maxBytes) throw new Error("payload-too-large");
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function apply(ctx, config) {
  const webServer = ctx.get("webServer");
  const connection = ctx.get("connection");
  if (webServer === void 0 || connection === void 0) return;
  const isOwner = (req) => {
    const admission = connection.admit(req);
    return "peer" in admission && admission.peer?.principal?.kind === "owner";
  };
  ctx.effect(() => webServer.register({
    kind: "exact",
    path: "/prompt-optimizer/api/optimize",
    handler: async (req, res) => {
      if (!isOwner(req)) {
        writeJson(res, 403, { ok: false, error: { code: "forbidden", message: "forbidden" } });
        return;
      }
      if (req.method !== "POST") {
        writeJson(res, 405, { ok: false, error: { code: "method-not-allowed", message: "POST required" } });
        return;
      }
      let payload;
      try {
        payload = await readJsonBody(req, Math.max(16384, config.maxInputChars * 4));
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === "payload-too-large";
        writeJson(res, tooLarge ? 413 : 400, {
          ok: false,
          error: { code: tooLarge ? "too-large" : "bad-request", message: tooLarge ? "Prompt is too long" : "Invalid JSON body" }
        });
        return;
      }
      const record = payload !== null && typeof payload === "object" ? payload : {};
      const prompt = typeof record.prompt === "string" ? record.prompt.trim() : "";
      const sessionId = typeof record.sessionId === "string" ? record.sessionId : "";
      if (prompt === "") {
        writeJson(res, 400, { ok: false, error: { code: "empty-prompt", message: "Prompt cannot be empty" } });
        return;
      }
      if (prompt.length > config.maxInputChars) {
        writeJson(res, 400, { ok: false, error: { code: "prompt-too-long", message: `Prompt exceeds ${String(config.maxInputChars)} characters` } });
        return;
      }
      const llm = ctx.get("llm");
      if (llm === void 0) {
        writeJson(res, 503, { ok: false, error: { code: "llm-unavailable", message: "LLM service is unavailable" } });
        return;
      }
      const route = resolvePromptRoute(
        config,
        sessionId === "" ? void 0 : sessionModelRoute(ctx, sessionId),
        defaultModelRoute(ctx)
      );
      if (route === void 0) {
        writeJson(res, 503, { ok: false, error: { code: "no-model", message: "No model is configured for optimization" } });
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, config.timeoutMs);
      try {
        let output = "";
        for await (const chunk of llm.stream({
          provider: route.provider,
          model: route.model,
          purpose: "prompt-optimizer",
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: [{ type: "text", text: prompt }] }],
          maxTokens: config.maxOutputTokens,
          signal: controller.signal
        })) {
          if (chunk.type === "text-delta") output += chunk.text;
        }
        const optimized = cleanOptimizedPrompt(output);
        if (optimized === "") {
          writeJson(res, 502, { ok: false, error: { code: "empty-response", message: "Model returned an empty rewrite" } });
          return;
        }
        writeJson(res, 200, {
          ok: true,
          value: { optimized, provider: route.provider, model: route.model }
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        writeJson(res, 502, { ok: false, error: { code: "optimize-failed", message } });
      } finally {
        clearTimeout(timer);
      }
    }
  }), "dsh-plugin-prompt-optimizer: route");
}
export {
  Config,
  SYSTEM_PROMPT,
  apply,
  cleanOptimizedPrompt,
  inject,
  name,
  resolvePromptRoute
};
