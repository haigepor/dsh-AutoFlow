// src/host/plugin.ts
import z from "@deepseek-ai/schemastery";
var name = "prompt-optimizer";
var inject = ["webServer", "sessions", "connection", "connection.authentication"];
var Config = z.object({
  provider: z.string().default(""),
  model: z.string().default(""),
  maxOutputTokens: z.number().step(1).min(64).default(2048),
  timeoutMs: z.number().step(1).min(1e3).default(25e3),
  maxInputChars: z.number().step(1).min(200).default(8e3)
});
var SYSTEM_PROMPT = [
  "You are an expert prompt editor for a coding and engineering AI agent.",
  "Rewrite the draft inside <user_draft> so it is clear, specific, well-structured, and immediately actionable.",
  "Rules:",
  "- Keep the exact same language and tone as <user_draft> (Simplified Chinese stays Simplified Chinese; English stays English).",
  '- Scale length to the task: keep short, focused requests concise (1\u20133 direct sentences); structure multi-part or ambiguous drafts into clear goals, constraints, and expected verification. Never bloat a simple prompt into generic boilerplate or persona roleplay ("\u4F60\u662F\u4E00\u540D\u8D44\u6DF1\u4E13\u5BB6\u2026").',
  '- When <conversation_context> is provided, use it ONLY to disambiguate references ("\u8FD9\u4E2A\u62A5\u9519", "\u521A\u624D\u90A3\u4E2A\u6587\u4EF6", "\u56FE3\u8FD9\u4E2A\u63D2\u4EF6") with exact file paths, symbols, or terms already present in context. Do not copy unrelated history into the rewritten prompt.',
  "- Preserve every concrete requirement, file path, symbol name, error message, URL, @reference, /command, and attachment/image reference verbatim.",
  "- Do not invent unrequested features or answer the prompt yourself.",
  "- Output ONLY the rewritten prompt text, with no markdown fence, no XML tags, no label, and no explanation."
].join("\n");
function cleanOptimizedPrompt(raw) {
  let text = raw.trim();
  const fenced = /^```(?:markdown|md|text|prompt)?\r?\n([\s\S]*?)\r?\n```$/u.exec(text);
  if (fenced?.[1] !== void 0) text = fenced[1].trim();
  const xmlWrapped = /^<(?:optimized_prompt|rewritten_prompt|user_draft|prompt)>\s*([\s\S]*?)\s*<\/(?:optimized_prompt|rewritten_prompt|user_draft|prompt)>$/iu.exec(text);
  if (xmlWrapped?.[1] !== void 0) text = xmlWrapped[1].trim();
  text = text.replace(/^(?:优化后的提示词|改写后的提示词|优化结果|optimized prompt|rewritten prompt)\s*[:：]\s*/iu, "").trim();
  return text;
}
function extractBlocksText(content) {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    const rec = block;
    if (rec.type === "text" && typeof rec.text === "string" && rec.text.trim() !== "") {
      parts.push(rec.text.trim());
    }
  }
  return parts.join("\n").trim();
}
function isSyntheticMessage(msg) {
  if (msg.role !== "user") return false;
  const kind = msg.source?.kind;
  if (typeof kind === "string" && kind !== "user") return true;
  const text = extractBlocksText(msg.content);
  return text.startsWith("<system-reminder>") && text.endsWith("</system-reminder>");
}
function buildSessionContext(session, maxChars = 2e3) {
  if (session === void 0) return "";
  const lines = [];
  let used = 0;
  const cwd = typeof session.header?.cwd === "string" ? session.header.cwd.trim() : "";
  if (cwd !== "") {
    const cwdLine = `Workspace: ${cwd}`;
    lines.push(cwdLine);
    used += cwdLine.length + 1;
  }
  const messages = session.deriveMessages?.() ?? [];
  const recent = [];
  const dialogBudget = Math.max(0, maxChars - used);
  let dialogUsed = 0;
  for (let i = messages.length - 1; i >= 0 && recent.length < 4; i -= 1) {
    const msg = messages[i];
    if (msg === void 0 || msg.role !== "user" && msg.role !== "assistant") continue;
    if (isSyntheticMessage(msg)) continue;
    const text = extractBlocksText(msg.content);
    if (text === "") continue;
    const slice = text.length > 520 ? `${text.slice(0, 260).trimEnd()}
\u2026
${text.slice(-240).trimStart()}` : text;
    const entry = `${msg.role}: ${slice}`;
    if (dialogUsed + entry.length + 1 > dialogBudget && recent.length > 0) break;
    recent.unshift(entry.slice(0, dialogBudget - dialogUsed));
    dialogUsed += entry.length + 1;
  }
  if (recent.length > 0) lines.push(...recent);
  return lines.join("\n");
}
function buildOptimizerUserMessage(draft, sessionContext) {
  if (sessionContext.trim() === "") {
    return `<user_draft>
${draft}
</user_draft>`;
  }
  return [
    "<conversation_context>",
    sessionContext.trim(),
    "</conversation_context>",
    "",
    "<user_draft>",
    draft,
    "</user_draft>"
  ].join("\n");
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
      const sessions = ctx.get("sessions");
      const session = sessionId === "" ? void 0 : sessions?.get(sessionId);
      const sessionContext = buildSessionContext(session);
      const userMessage = buildOptimizerUserMessage(prompt, sessionContext);
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, config.timeoutMs);
      try {
        let output = "";
        let fallbackOutput = "";
        let streamError;
        for await (const chunk of llm.stream({
          provider: route.provider,
          model: route.model,
          purpose: "prompt-optimizer",
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: [{ type: "text", text: userMessage }] }],
          temperature: 0.25,
          maxTokens: config.maxOutputTokens,
          signal: controller.signal
        })) {
          if (chunk.type === "text-delta") output += chunk.text;
          else if (chunk.type === "block-end" && chunk.block.type === "text") fallbackOutput += chunk.block.text;
          else if (chunk.type === "finish" && chunk.reason.kind === "error") {
            streamError = chunk.reason.failure.message;
          }
        }
        const optimized = cleanOptimizedPrompt(output.trim() !== "" ? output : fallbackOutput);
        if (optimized === "") {
          writeJson(res, 502, {
            ok: false,
            error: {
              code: streamError !== void 0 ? "optimize-failed" : "empty-response",
              message: streamError ?? "Model returned an empty rewrite"
            }
          });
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
  buildOptimizerUserMessage,
  buildSessionContext,
  cleanOptimizedPrompt,
  inject,
  name,
  resolvePromptRoute
};
