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
      optimizing: "\u6B63\u5728\u4F18\u5316\uFF0C\u70B9\u51FB\u53D6\u6D88",
      emptyHint: "\u8F93\u5165\u5185\u5BB9\u540E\u53EF\u4F18\u5316\u63D0\u793A\u8BCD",
      undo: "\u5DF2\u4F18\u5316\uFF0C\u70B9\u51FB\u64A4\u9500",
      unchanged: "\u5DF2\u4FDD\u7559\u539F\u6587",
      restored: "\u5DF2\u6062\u590D\u539F\u6587",
      cancelled: "\u5DF2\u53D6\u6D88\u4F18\u5316",
      failed: "\u4F18\u5316\u5931\u8D25\uFF0C\u70B9\u51FB\u91CD\u8BD5"
    };
  }
  return {
    optimize: "Optimize prompt (Alt+Shift+O)",
    optimizing: "Optimizing\u2026 Click to cancel",
    emptyHint: "Type a draft first to optimize your prompt",
    undo: "Optimized. Click to undo",
    unchanged: "Original draft kept",
    restored: "Original draft restored",
    cancelled: "Optimization cancelled",
    failed: "Optimization failed. Click to retry"
  };
}
function outline(width, height) {
  return "M22 .5 H" + (width - 52) + " c12 0 17.5 5 17.5 15.5 a18.5 18.5 0 0 0 18.5 18.5 c10.5 0 15.5 5.5 15.5 17.5 V" + (height - 22) + " a21.5 21.5 0 0 1 -21.5 21.5 H22 a21.5 21.5 0 0 1 -21.5 -21.5 V22 A21.5 21.5 0 0 1 22 .5Z";
}
function CornerOutline() {
  const clip = (0, import_react.useId)();
  const svg = (0, import_react.useRef)(null);
  (0, import_react.useLayoutEffect)(() => {
    const element = svg.current;
    const card = element?.closest("[data-composer-card]");
    if (!element || !card) return;
    const paths = element.querySelectorAll("path");
    const resize = (width, height) => {
      const d = outline(width, height);
      element.setAttribute("height", String(height));
      for (const path of paths) path.setAttribute("d", d);
    };
    resize(card.offsetWidth, card.offsetHeight);
    card.style.setProperty("--dsh-po-clip", 'url("#' + clip + '")');
    const observer = new ResizeObserver(([entry]) => {
      const box = entry.borderBoxSize[0];
      resize(box.inlineSize, box.blockSize);
    });
    observer.observe(card, { box: "border-box" });
    return () => {
      observer.disconnect();
      card.style.removeProperty("--dsh-po-clip");
    };
  }, [clip]);
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)("svg", { ref: svg, className: "dsh-po-outline", width: "100%", "aria-hidden": "true", children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("defs", { children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("clipPath", { id: clip, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", {}) }) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { fill: "none", stroke: "currentColor" })
  ] });
}
function ActionIcon({ status, preview }) {
  const undo = status === "restored" || status === "done" && preview;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(
    "svg",
    {
      className: "dsh-po-symbol",
      width: "17",
      height: "17",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      strokeWidth: "2",
      "aria-hidden": true,
      children: [
        status === "working" && (preview ? /* @__PURE__ */ (0, import_jsx_runtime.jsx)("rect", { x: "7", y: "7", width: "10", height: "10", rx: "2", fill: "currentColor", stroke: "none" }) : /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
          "path",
          {
            className: "dsh-po-star",
            fill: "currentColor",
            stroke: "none",
            d: "M11 3Q12 12 20 13Q12 14 11 23Q10 14 2 13Q10 12 11 3M19 0Q19.5 4 23 5Q19.5 6 19 10Q18.5 6 15 5Q18.5 4 19 0"
          }
        )),
        undo && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M9 4 3 10l6 6M3 10h10a7 7 0 0 1 7 7v2" }),
        status === "done" && !undo && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { className: "dsh-po-check", pathLength: "1", d: "m4 12 5 5L20 6" }),
        status === "error" && /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "M4 5v6h6M4 11a8 8 0 1 1 2 7" }),
        status === "idle" && /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)("path", { d: "m3.5 18.5 12-12 2 2-12 12zM12.5 9.5l2 2", strokeWidth: "1.65" }),
          /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
            "path",
            {
              fill: "currentColor",
              stroke: "none",
              d: "M7 1Q7.5 5 11 6Q7.5 6.5 7 11Q6.5 6.5 3 6Q6.5 5 7 1M18 12Q18.5 16 22 17Q18.5 17.5 18 22Q17.5 17.5 14 17Q17.5 16 18 12M20 1l.8 2.2L23 4l-2.2.8L20 7l-.8-2.2L17 4l2.2-.8Z"
            }
          )
        ] })
      ]
    }
  );
}
function PromptOptimizerButton({ sessionId, useInput, inputActions }) {
  const draft = useInput((state) => state.draft);
  const phase = useInput((state) => state.phase);
  const [result, setResult] = (0, import_react.useState)();
  const [busy, setBusy] = (0, import_react.useState)(false);
  const [notice, setNotice] = (0, import_react.useState)();
  const [preview, setPreview] = (0, import_react.useState)();
  const request = (0, import_react.useRef)(null);
  const copy = resolveCopy();
  const empty = draft.trim() === "";
  const disabled = phase !== "plain" || empty;
  const status = busy ? "working" : result?.status ?? (notice === "restored" ? "restored" : "idle");
  (0, import_react.useEffect)(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => {
      setNotice(void 0);
    }, 1100);
    return () => {
      window.clearTimeout(timer);
    };
  }, [notice]);
  (0, import_react.useLayoutEffect)(() => {
    setBusy(false);
    setPreview(void 0);
    setResult((current) => current?.status === "done" && current.optimized === draft ? current : void 0);
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [draft, phase, sessionId]);
  (0, import_react.useLayoutEffect)(() => {
    setResult(void 0);
    setNotice(void 0);
  }, [sessionId, phase]);
  const optimize = async () => {
    if (disabled) return;
    if (request.current !== null) {
      request.current.abort();
      request.current = null;
      setBusy(false);
      setNotice("cancelled");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setResult(void 0);
    setNotice(void 0);
    try {
      const response = await fetch(new URL("prompt-optimizer/api/optimize", document.baseURI).href, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, prompt: draft }),
        signal: controller.signal
      });
      const parsed = await response.json();
      if (controller.signal.aborted) return;
      const optimized = parsed.ok === true ? parsed.value?.optimized?.trim() : void 0;
      if (!response.ok || !optimized) {
        setResult({ status: "error", message: parsed.error?.message ?? "" });
        return;
      }
      if (optimized === draft.trim()) {
        setNotice("unchanged");
        return;
      }
      inputActions.setDraft(optimized);
      setResult({ status: "done", original: draft, optimized });
    } catch (error) {
      if (!controller.signal.aborted) setResult({ status: "error", message: error instanceof Error ? error.message : "" });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  };
  const handleOptimizeRef = (0, import_react.useRef)(optimize);
  handleOptimizeRef.current = optimize;
  (0, import_react.useEffect)(() => {
    const onKeyDown = (event) => {
      if (!event.repeat && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        void handleOptimizeRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);
  const activate = () => {
    setPreview(void 0);
    if (result?.status === "done" && draft === result.optimized) {
      inputActions.setDraft(result.original);
      setResult(void 0);
      setNotice("restored");
      return;
    }
    void optimize();
  };
  const label = busy ? copy.optimizing : result?.status === "done" ? copy.undo : result?.status === "error" ? [copy.failed, result.message].filter(Boolean).join(" \xB7 ") : notice !== void 0 ? copy[notice] : empty ? copy.emptyHint : copy.optimize;
  return /* @__PURE__ */ (0, import_jsx_runtime.jsxs)(import_jsx_runtime.Fragment, { children: [
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(CornerOutline, {}),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)(import_client.Tooltip, { label, side: "top", delayMs: 250, children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(
      "button",
      {
        type: "button",
        className: "dsh-po-btn",
        "data-state": status,
        "aria-label": label,
        onPointerEnter: () => {
          setPreview(status);
        },
        onPointerLeave: () => {
          setPreview(void 0);
        },
        "aria-keyshortcuts": "Alt+Shift+O",
        disabled,
        onClick: activate,
        children: /* @__PURE__ */ (0, import_jsx_runtime.jsx)(ActionIcon, { status, preview: preview === status })
      }
    ) }),
    /* @__PURE__ */ (0, import_jsx_runtime.jsx)("span", { className: notice === "unchanged" ? "dsh-po-notice" : "dsh-po-live", role: "status", children: notice !== void 0 ? copy[notice] : status !== "idle" && label })
  ] });
}

// src/client/styles.css
var styles_default = '[data-composer-card]:has(> [data-composer-overlay] .dsh-po-outline) {\n  --dsh-composer-corner-inset: 32px;\n}\n\n[data-composer-card]:has(> [data-composer-overlay] .dsh-po-outline)::before {\n  clip-path: var(--dsh-po-clip);\n}\n\n.dsh-po-outline {\n  position: absolute;\n  inset: 0 0 auto;\n  pointer-events: none;\n  color: var(--dsw-elevation-stroke-color);\n}\n\n.dsh-po-btn {\n  position: absolute;\n  z-index: 1;\n  top: 2px;\n  right: 2px;\n  display: grid;\n  place-items: center;\n  width: 28px;\n  height: 28px;\n  padding: 0;\n  border: 0;\n  border-radius: 50%;\n  corner-shape: round;\n  color: var(--dsw-alias-state-business-primary);\n  background: color-mix(in srgb, currentColor 7%, var(--dsw-alias-bg-layer-2));\n  box-shadow: inset 0 0 0 1px color-mix(in srgb, currentColor 9%, transparent);\n  cursor: pointer;\n  transition: background-color 180ms ease, color 180ms ease;\n}\n\n/* Preserve the original hit area even with the smaller visible control. */\n.dsh-po-btn::before {\n  content: "";\n  position: absolute;\n  inset: -2px;\n  border-radius: inherit;\n  corner-shape: round;\n}\n\n.dsh-po-btn:disabled {\n  color: var(--dsw-alias-label-tertiary);\n  cursor: default;\n}\n\n.dsh-po-btn:focus-visible {\n  outline: 2px solid currentColor;\n  outline-offset: 1px;\n}\n\n.dsh-po-btn[data-state="working"]::after {\n  content: "";\n  position: absolute;\n  inset: 0;\n  border-radius: inherit;\n  corner-shape: round;\n  background: conic-gradient(from 25deg, transparent 12%, currentColor 97%, transparent);\n  mask: radial-gradient(closest-side, transparent calc(100% - 1.8px), black calc(100% - 1.2px));\n}\n\n.dsh-po-btn[data-state="done"] {\n  color: var(--dsw-alias-state-success-primary);\n}\n\n.dsh-po-btn[data-state="error"] {\n  color: var(--dsw-alias-state-error-primary);\n}\n\n@media (hover: hover) {\n  .dsh-po-btn:hover:not(:disabled) {\n    background: color-mix(in srgb, currentColor 13%, var(--dsw-alias-bg-layer-2));\n  }\n}\n\n.dsh-po-notice {\n  position: absolute;\n  right: 0;\n  bottom: 6px;\n  padding: 4px 10px;\n  border-radius: 12px;\n  background: var(--dsw-alias-bg-layer-3);\n  box-shadow: var(--dsw-elevation-soft);\n  color: var(--dsw-alias-label-secondary);\n  font-size: 12px;\n  line-height: 18px;\n  pointer-events: none;\n}\n\n.dsh-po-live {\n  position: absolute;\n  width: 1px;\n  height: 1px;\n  overflow: hidden;\n  clip-path: inset(50%);\n}\n\n@keyframes dsh-po-spin {\n  to { transform: rotate(360deg); }\n}\n\n@keyframes dsh-po-pulse {\n  50% { opacity: 0.72; transform: scale(0.85); }\n}\n\n@keyframes dsh-po-draw {\n  from { stroke-dashoffset: 1; }\n  to { stroke-dashoffset: 0; }\n}\n\n@media (prefers-reduced-motion: no-preference) {\n  .dsh-po-btn[data-state="working"]::after {\n    animation: dsh-po-spin 1.25s linear infinite;\n  }\n\n  .dsh-po-star {\n    transform-origin: center;\n    animation: dsh-po-pulse 1.6s ease-in-out infinite;\n  }\n\n  .dsh-po-check {\n    stroke-dasharray: 1;\n    animation: dsh-po-draw 260ms ease-out;\n  }\n}\n\n@media (prefers-reduced-motion: reduce) {\n  .dsh-po-btn { transition: none; }\n}\n';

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
    () => ctx.slots.inject("conversation.input.overlay", () => ctx.slots.register({
      name: "conversation.input.overlay",
      id: "prompt-optimizer",
      order: 10
    }, PromptOptimizerButton)),
    "dsh-plugin-prompt-optimizer: slot"
  );
}

return module.exports;}});
