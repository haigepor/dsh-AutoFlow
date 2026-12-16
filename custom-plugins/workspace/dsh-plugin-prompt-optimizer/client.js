window.__ModuleLoader__.load({id:"dsh-plugin-prompt-optimizer",factory(require){const module={exports:{}};const exports=module.exports;
"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name2 in all)
    __defProp(target, name2, { get: all[name2], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/client/index.ts
var index_exports = {};
__export(index_exports, {
  apply: () => apply,
  inject: () => inject,
  name: () => name
});
module.exports = __toCommonJS(index_exports);

// src/client/PromptOptimizerButton.tsx
var import_react = require("react");
var import_client = require("@deepseek-ai/dsh-client-ui-primitives/client");
var import_jsx_runtime = require("react/jsx-runtime");
function resolveCopy() {
  const lang = (typeof document !== "undefined" ? document.documentElement.lang : "") || (typeof navigator !== "undefined" ? navigator.language : "");
  if (lang.toLowerCase().startsWith("zh")) {
    return {
      optimize: "\u4F18\u5316\u63D0\u793A\u8BCD\uFF08Alt+Shift+O\uFF09",
      optimizing: "\u6B63\u5728\u4F18\u5316\u63D0\u793A\u8BCD\u2026\uFF08\u70B9\u51FB\u53D6\u6D88\uFF09",
      emptyHint: "\u5148\u8F93\u5165\u63D0\u793A\u8BCD\u5185\u5BB9\uFF0C\u518D\u70B9\u51FB\u4E00\u952E\u4F18\u5316",
      undo: "\u64A4\u9500\u4F18\u5316",
      failed: "\u63D0\u793A\u8BCD\u4F18\u5316\u5931\u8D25"
    };
  }
  return {
    optimize: "Optimize prompt (Alt+Shift+O)",
    optimizing: "Optimizing prompt\u2026 (click to cancel)",
    emptyHint: "Type a draft first to optimize your prompt",
    undo: "Undo",
    failed: "Prompt optimization failed"
  };
}
function WandIcon({ spinning }) {
  if (spinning) {
    return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { className: "dsh-po-spin", width: "15", height: "15", viewBox: "0 0 16 16", fill: "none", "aria-hidden": true, children: [
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("circle", { cx: "8", cy: "8", r: "5.5", stroke: "currentColor", strokeWidth: "1.5", strokeOpacity: "0.28" }),
      /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M13.5 8A5.5 5.5 0 0 0 8 2.5", stroke: "currentColor", strokeWidth: "1.5", strokeLinecap: "round" })
    ] });
  }
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { width: "15", height: "15", viewBox: "0 0 16 16", fill: "none", "aria-hidden": true, children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M3 13L11.5 4.5", stroke: "currentColor", strokeWidth: "1.4", strokeLinecap: "round" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M9.5 3.5L12.5 6.5", stroke: "currentColor", strokeWidth: "1.4", strokeLinecap: "round" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M5 2.25L5.55 3.7L7 4.25L5.55 4.8L5 6.25L4.45 4.8L3 4.25L4.45 3.7L5 2.25Z", fill: "currentColor" }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M12 9.5L12.4 10.6L13.5 11L12.4 11.4L12 12.5L11.6 11.4L10.5 11L11.6 10.6L12 9.5Z", fill: "currentColor" })
  ] });
}
function PromptOptimizerButton(props) {
  const { sessionId, useInput, inputActions } = props;
  const draft = useInput((state) => state.draft);
  const phase = useInput((state) => state.phase);
  const [busy, setBusy] = (0, import_react.useState)(false);
  const [previousDraft, setPreviousDraft] = (0, import_react.useState)(null);
  const [lastOptimized, setLastOptimized] = (0, import_react.useState)(null);
  const [errorText, setErrorText] = (0, import_react.useState)(null);
  const abortRef = (0, import_react.useRef)(null);
  const copy = resolveCopy();
  (0, import_react.useEffect)(() => () => {
    abortRef.current?.abort();
  }, []);
  (0, import_react.useEffect)(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setBusy(false);
    setPreviousDraft(null);
    setLastOptimized(null);
    setErrorText(null);
  }, [sessionId]);
  (0, import_react.useEffect)(() => {
    if (lastOptimized !== null && draft !== lastOptimized) {
      setPreviousDraft(null);
      setLastOptimized(null);
    }
  }, [draft, lastOptimized]);
  const trimmed = draft.trim();
  const locked = phase !== "plain";
  const disabled = !busy && (locked || trimmed === "");
  const handleOptimize = async () => {
    if (busy) {
      abortRef.current?.abort();
      abortRef.current = null;
      setBusy(false);
      return;
    }
    if (locked || trimmed === "") return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const original = draft;
    setBusy(true);
    setErrorText(null);
    try {
      const response = await fetch(new URL("prompt-optimizer/api/optimize", document.baseURI).href, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, prompt: original }),
        signal: controller.signal
      });
      const parsed = await response.json().catch(() => null);
      const optimized = parsed?.ok === true ? parsed.value?.optimized?.trim() : void 0;
      if (!response.ok || optimized === void 0 || optimized === "") {
        setErrorText(parsed?.error?.message ?? copy.failed);
        return;
      }
      setPreviousDraft(original);
      setLastOptimized(optimized);
      inputActions.setDraft(optimized);
    } catch (error) {
      if (error.name === "AbortError") return;
      setErrorText(error instanceof Error ? error.message : copy.failed);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
      }
    }
  };
  const handleOptimizeRef = (0, import_react.useRef)(handleOptimize);
  handleOptimizeRef.current = handleOptimize;
  (0, import_react.useEffect)(() => {
    const onKeyDown = (event) => {
      if (event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void handleOptimizeRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  const handleUndo = () => {
    if (previousDraft === null) return;
    const restore = previousDraft;
    setPreviousDraft(null);
    setLastOptimized(null);
    inputActions.setDraft(restore);
  };
  const tooltipLabel = busy ? copy.optimizing : errorText !== null ? `${copy.failed}: ${errorText}` : trimmed === "" ? copy.emptyHint : copy.optimize;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("span", { className: "dsh-po-group", children: [
    previousDraft !== null && !busy && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("button", { type: "button", className: "dsh-po-undo", onClick: handleUndo, children: copy.undo }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_client.Tooltip, { label: tooltipLabel, side: "top", delayMs: 350, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        type: "button",
        className: `dsh-po-btn${busy ? " dsh-po-btn--busy" : ""}`,
        "aria-label": copy.optimize,
        disabled,
        onClick: () => {
          void handleOptimize();
        },
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(WandIcon, { spinning: busy })
      }
    ) })
  ] });
}

// src/client/styles.css
var styles_default = ".dsh-po-group {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n}\n\n.dsh-po-btn {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 4px;\n  height: 28px;\n  min-width: 28px;\n  padding: 0 7px;\n  color: var(--dsw-alias-label-secondary);\n  font: var(--dsw-font-xxs-12);\n  background: transparent;\n  border: 0;\n  border-radius: var(--dsw-radius-sm);\n  cursor: pointer;\n  transition: background-color 140ms ease, color 140ms ease;\n}\n\n@media (hover: hover) {\n  .dsh-po-btn:hover:not(:disabled) {\n    color: var(--dsw-alias-label-primary);\n    background: var(--dsw-alias-interactive-bg-hover);\n  }\n}\n\n.dsh-po-btn:focus-visible {\n  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));\n  outline-offset: 2px;\n}\n\n.dsh-po-btn:disabled {\n  color: var(--dsw-alias-label-dimmed);\n  cursor: default;\n}\n\n.dsh-po-btn--busy {\n  color: var(--dsw-alias-state-business-primary);\n}\n\n.dsh-po-undo {\n  display: inline-flex;\n  align-items: center;\n  height: 24px;\n  padding: 0 8px;\n  color: var(--dsw-alias-state-business-primary);\n  font: var(--dsw-font-xxxs-11);\n  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent);\n  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 30%, transparent);\n  border-radius: var(--dsh-radius-pill);\n  corner-shape: round;\n  cursor: pointer;\n}\n\n@media (hover: hover) {\n  .dsh-po-undo:hover {\n    background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 16%, transparent);\n  }\n}\n\n.dsh-po-undo:focus-visible {\n  outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));\n  outline-offset: 2px;\n}\n\n@keyframes dsh-po-spin {\n  to { transform: rotate(360deg); }\n}\n\n.dsh-po-spin {\n  animation: dsh-po-spin 0.8s linear infinite;\n}\n";

// src/client/index.ts
var name = "prompt-optimizer";
var inject = ["slots"];
var STYLE_ID = "dsh-plugin-prompt-optimizer-styles";
function mountStyles() {
  if (typeof document === "undefined") return () => {
  };
  let el = document.getElementById(STYLE_ID);
  if (el === null) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    el.textContent = styles_default;
    document.head.appendChild(el);
  }
  return () => {
    el.remove();
  };
}
function apply(ctx) {
  ctx.effect(() => mountStyles(), "dsh-plugin-prompt-optimizer: styles");
  ctx.effect(
    () => ctx.slots.inject("conversation.input.right", () => ctx.slots.register({
      name: "conversation.input.right",
      id: "prompt-optimizer",
      order: 10
    }, PromptOptimizerButton)),
    "dsh-plugin-prompt-optimizer: slot"
  );
}

return module.exports;}});
