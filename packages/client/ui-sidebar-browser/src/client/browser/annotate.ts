/** Page element annotation engine: stable CSS selectors, sensitive-field redaction, and DOM overlay scripts. */
import type { QuoteSummary } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** Bounding box measured in viewport CSS pixels. */
export interface BrowserAnnotationRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** Non-sensitive attributes captured for one annotated DOM element. */
export interface BrowserAnnotationAttributes {
  readonly href?: string
  readonly alt?: string
  readonly placeholder?: string
  readonly title?: string
  readonly type?: string
  readonly value?: string
}

/** Sanitized metadata for one user-picked browser element. */
export interface BrowserElementAnnotation {
  readonly url: string
  readonly pageTitle: string | null
  readonly selector: string
  readonly tag: string
  readonly domId: string | null
  readonly role: string | null
  readonly accessibleName: string | null
  readonly text: string | null
  readonly attributes: BrowserAnnotationAttributes
  readonly rect: BrowserAnnotationRect
  readonly viewport: { readonly width: number; readonly height: number }
}

/** Reason why live DOM picking could not attach to the current document. */
export type BrowserAnnotationUnavailableReason = 'cross-origin' | 'unsupported'

/** Carrier callbacks delivered while element annotation mode is active. */
export interface BrowserAnnotateHandlers {
  readonly onPick: (annotation: BrowserElementAnnotation) => void
  readonly onExit: () => void
  readonly onUnavailable: (reason: BrowserAnnotationUnavailableReason) => void
}

/** Optional carrier capability for live element picking on the rendered document. */
export interface BrowserAnnotator {
  /** Start interactive hover/click element picking on the active page. */
  start(handlers: BrowserAnnotateHandlers): void
  /** Tear down any injected overlay and restore normal page interaction. */
  stop(): void
}

/** Structured composer payload derived from a picked page element and optional user note. */
export interface FormattedElementAnnotation {
  readonly text: string
  readonly summary: QuoteSummary
}

const LIMITS = {
  selector: 240,
  text: 240,
  accessibleName: 120,
  pageTitle: 120,
  attribute: 160,
  value: 120,
  domId: 80,
  role: 40,
  tag: 32,
} as const

const BLOCKED_INPUT_TYPES = new Set(['password', 'hidden', 'file'])
const SENSITIVE_AUTOCOMPLETE = new Set([
  'current-password', 'new-password', 'one-time-code',
  'cc-number', 'cc-csc', 'cc-exp', 'cc-exp-month', 'cc-exp-year',
])
const SENSITIVE_FIELD_PATTERN = new RegExp(
  '\\b(pass(word|wd|code|phrase)?|pwd|secret|token|api\\s*key|access\\s*key|private\\s*key|auth\\s*code|'
    + 'otp|totp|2fa|mfa|pin|cvv|cvc|ssn|social\\s*security|credit\\s*card|card\\s*number)\\b',
  'i',
)
const TEST_ATTRIBUTES = ['data-testid', 'data-test', 'data-test-id', 'data-cy', 'data-qa'] as const
const UNIQUE_ATTRIBUTES = ['name', 'aria-label', 'placeholder', 'title'] as const

function truncateText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const normalized = value.replace(/\s+/g, ' ').trim()
  if (normalized === '') return null
  if (normalized.length <= max) return normalized
  if (max <= 1) return normalized.slice(0, Math.max(0, max))
  return `${normalized.slice(0, max - 1).trimEnd()}…`
}

function isSensitiveHint(value: string | null | undefined): boolean {
  if (typeof value !== 'string' || value.trim() === '') return false
  for (const token of value.toLowerCase().split(/\s+/)) {
    if (SENSITIVE_AUTOCOMPLETE.has(token)) return true
  }
  const normalized = value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
  return SENSITIVE_FIELD_PATTERN.test(normalized)
}

function isSensitiveElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase()
  if ((el as HTMLElement).hidden || el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true
  const rawType = (el.getAttribute('type') ?? (el as HTMLInputElement).type ?? '').trim().toLowerCase()
  if (tag === 'input' && BLOCKED_INPUT_TYPES.has(rawType)) return true
  if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return false
  return isSensitiveHint(el.getAttribute('autocomplete'))
    || isSensitiveHint(el.getAttribute('name'))
    || isSensitiveHint(el.id || el.getAttribute('id'))
    || isSensitiveHint(el.getAttribute('aria-label'))
    || isSensitiveHint(el.getAttribute('placeholder'))
}

function escapeIdent(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/[^A-Za-z0-9_-]/g, '\\$&')
}

function escapeAttr(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ')
}

function isStableClass(name: string): boolean {
  if (!name || name.length > 40) return false
  if (!/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(name)) return false
  if (/^(css|sc|emotion|styled|jss|mui)-[a-z0-9]{4,}$/i.test(name)) return false
  if (/__[a-z0-9]{5,}$/i.test(name)) return false
  if (/[0-9]{4,}/.test(name)) return false
  return true
}

function isUniqueSelector(doc: Document, selector: string): boolean {
  try { return doc.querySelectorAll(selector).length === 1 }
  catch { return false }
}

/**
 * Build a concise, unique CSS selector for one DOM element inside `doc`.
 * @param el - picked DOM element.
 * @param doc - owning document used to verify selector uniqueness.
 * @returns a stable CSS selector string.
 */
export function buildStableSelector(el: Element, doc: Document): string {
  const tag = el.tagName.toLowerCase()
  const id = (el.id || el.getAttribute('id') || '').trim()
  if (id !== '') {
    const byId = `#${escapeIdent(id)}`
    if (isUniqueSelector(doc, byId)) return byId
  }
  for (const attr of TEST_ATTRIBUTES) {
    const value = (el.getAttribute(attr) ?? '').trim()
    if (value !== '' && value.length <= 80) {
      const sel = `[${attr}="${escapeAttr(value)}"]`
      if (isUniqueSelector(doc, sel)) return sel
    }
  }
  for (const attr of UNIQUE_ATTRIBUTES) {
    const value = (el.getAttribute(attr) ?? '').trim()
    if (value !== '' && value.length <= 80) {
      const sel = `${tag}[${attr}="${escapeAttr(value)}"]`
      if (isUniqueSelector(doc, sel)) return sel
    }
  }
  const href = (el.getAttribute('href') ?? '').trim()
  if (tag === 'a' && href !== '' && href.length <= 80 && !/^javascript:/i.test(href)) {
    const sel = `a[href="${escapeAttr(href)}"]`
    if (isUniqueSelector(doc, sel)) return sel
  }
  const segments: string[] = []
  let current: Element | null = el
  let depth = 0
  while (current !== null && depth < 6) {
    const curTag = current.tagName.toLowerCase()
    if (curTag === 'html') break
    if (current !== el) {
      const curId = (current.id || current.getAttribute('id') || '').trim()
      if (curId !== '') {
        const anchor = `#${escapeIdent(curId)}`
        if (isUniqueSelector(doc, anchor)) {
          segments.unshift(anchor)
          const cand = segments.join(' > ')
          if (isUniqueSelector(doc, cand)) return cand
        }
      }
      for (const attr of TEST_ATTRIBUTES) {
        const value = (current.getAttribute(attr) ?? '').trim()
        if (value !== '' && value.length <= 80) {
          const anchor = `[${attr}="${escapeAttr(value)}"]`
          if (isUniqueSelector(doc, anchor)) {
            segments.unshift(anchor)
            const cand = segments.join(' > ')
            if (isUniqueSelector(doc, cand)) return cand
          }
        }
      }
    }
    if (curTag === 'body') {
      segments.unshift('body')
      break
    }
    const classes = [...current.classList].filter(isStableClass).slice(0, 2)
    let segment = curTag + classes.map(name => `.${escapeIdent(name)}`).join('')
    const parent: Element | null = current.parentElement
    if (parent !== null) {
      let index = 0
      let total = 0
      for (const sibling of [...parent.children]) {
        if (sibling.tagName.toLowerCase() !== curTag) continue
        total += 1
        if (sibling === current) index = total
      }
      if (total > 1 && !isUniqueSelector(doc, [segment, ...segments].join(' > '))) {
        segment = `${curTag}:nth-of-type(${String(index || 1)})`
      }
    }
    segments.unshift(segment)
    const cand = segments.join(' > ')
    if (isUniqueSelector(doc, cand)) return cand
    current = parent
    depth += 1
  }
  return segments.join(' > ') || tag
}

function implicitRole(el: Element): string | null {
  const tag = el.tagName.toLowerCase()
  switch (tag) {
    case 'button': return 'button'
    case 'a': return el.getAttribute('href') ? 'link' : null
    case 'img': return 'img'
    case 'nav': return 'navigation'
    case 'main': return 'main'
    case 'header': return 'banner'
    case 'footer': return 'contentinfo'
    case 'aside': return 'complementary'
    case 'form': return 'form'
    case 'textarea': return 'textbox'
    case 'select': return 'combobox'
    case 'input': {
      const t = (el.getAttribute('type') ?? (el as HTMLInputElement).type ?? 'text').toLowerCase()
      if (t === 'checkbox') return 'checkbox'
      if (t === 'radio') return 'radio'
      if (t === 'button' || t === 'submit' || t === 'reset') return 'button'
      if (t === 'search') return 'searchbox'
      if (t === 'hidden') return null
      return 'textbox'
    }
    default: return /^h[1-6]$/.test(tag) ? 'heading' : null
  }
}

function extractElement(el: Element, doc: Document, win: Window): BrowserElementAnnotation {
  const tag = el.tagName.toLowerCase()
  const sensitive = isSensitiveElement(el)
  const attrs: {
    href?: string
    alt?: string
    placeholder?: string
    title?: string
    type?: string
    value?: string
  } = {}
  const href = (el.getAttribute('href') ?? '').trim()
  if (href !== '' && !/^javascript:/i.test(href)) {
    const clean = truncateText(href, LIMITS.attribute)
    if (clean !== null) attrs.href = clean
  }
  const alt = truncateText(el.getAttribute('alt'), LIMITS.attribute)
  if (alt !== null) attrs.alt = alt
  const placeholder = truncateText(el.getAttribute('placeholder'), LIMITS.attribute)
  if (placeholder !== null) attrs.placeholder = placeholder
  const title = truncateText(el.getAttribute('title'), LIMITS.attribute)
  if (title !== null) attrs.title = title
  const rawType = el.getAttribute('type') ?? (el as HTMLInputElement).type ?? ''
  if ((tag === 'input' || tag === 'button') && rawType !== '') {
    const clean = truncateText(rawType.toLowerCase(), LIMITS.tag)
    if (clean !== null) attrs.type = clean
  }
  if (!sensitive && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
    let rawValue = ''
    if (tag === 'select') {
      rawValue = [...(el as HTMLSelectElement).selectedOptions].map(opt => opt.text).filter(Boolean).join(', ')
    } else {
      rawValue = (el as HTMLInputElement | HTMLTextAreaElement).value
    }
    const clean = truncateText(rawValue, LIMITS.value)
    if (clean !== null) attrs.value = clean
  }
  let text: string | null = null
  if (!sensitive && tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
    const htmlEl = el as HTMLElement
    text = truncateText(typeof htmlEl.innerText === 'string' && htmlEl.innerText !== '' ? htmlEl.innerText : el.textContent, LIMITS.text)
  }
  const rect = el.getBoundingClientRect()
  const ariaName = truncateText(el.getAttribute('aria-label') ?? el.getAttribute('alt') ?? el.getAttribute('title'), LIMITS.accessibleName)
  return {
    url: doc.location?.href ?? '',
    pageTitle: truncateText(doc.title, LIMITS.pageTitle),
    selector: truncateText(buildStableSelector(el, doc), LIMITS.selector) ?? tag,
    tag: truncateText(tag, LIMITS.tag) ?? 'element',
    domId: truncateText(el.id || el.getAttribute('id'), LIMITS.domId),
    role: truncateText(el.getAttribute('role') ?? implicitRole(el), LIMITS.role),
    accessibleName: ariaName,
    text,
    attributes: attrs,
    rect: {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.max(0, Math.round(rect.width)),
      height: Math.max(0, Math.round(rect.height)),
    },
    viewport: {
      width: Math.max(0, Math.round(win.innerWidth)),
      height: Math.max(0, Math.round(win.innerHeight)),
    },
  }
}

function finiteInt(value: unknown, min = -1_000_000): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.round(value)) : 0
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validate and sanitize a raw guest-reported annotation message.
 * @param raw - parsed JSON payload from an Electron webview console bridge.
 * @returns sanitized annotation, exit signal, or null when malformed.
 */
export function parseGuestAnnotationMessage(raw: string):
  | { readonly type: 'pick'; readonly annotation: BrowserElementAnnotation }
  | { readonly type: 'exit' }
  | null {
  if (raw.length > 64 * 1024) return null
  let parsed: unknown
  try { parsed = JSON.parse(raw) }
  catch { return null }
  if (!isRecord(parsed)) return null
  if (parsed.type === 'exit') return { type: 'exit' }
  if (parsed.type !== 'pick' || !isRecord(parsed.element)) return null
  const el = parsed.element
  const url = typeof el.url === 'string' && /^https?:\/\//i.test(el.url) ? el.url.slice(0, 2048) : ''
  const tag = truncateText(el.tag, LIMITS.tag)?.toLowerCase() ?? 'element'
  const selector = truncateText(el.selector, LIMITS.selector) ?? tag
  const rawAttrs = isRecord(el.attributes) ? el.attributes : {}
  const attributes: {
    href?: string
    alt?: string
    placeholder?: string
    title?: string
    type?: string
    value?: string
  } = {}
  for (const key of ['href', 'alt', 'placeholder', 'title', 'type', 'value'] as const) {
    const clean = truncateText(rawAttrs[key], key === 'value' ? LIMITS.value : LIMITS.attribute)
    if (clean !== null) attributes[key] = clean
  }
  const rawRect = isRecord(el.rect) ? el.rect : {}
  const rawViewport = isRecord(el.viewport) ? el.viewport : {}
  return {
    type: 'pick',
    annotation: {
      url,
      pageTitle: truncateText(el.pageTitle, LIMITS.pageTitle),
      selector,
      tag,
      domId: truncateText(el.domId, LIMITS.domId),
      role: truncateText(el.role, LIMITS.role),
      accessibleName: truncateText(el.accessibleName, LIMITS.accessibleName),
      text: truncateText(el.text, LIMITS.text),
      attributes,
      rect: {
        x: finiteInt(rawRect.x),
        y: finiteInt(rawRect.y),
        width: finiteInt(rawRect.width, 0),
        height: finiteInt(rawRect.height, 0),
      },
      viewport: {
        width: finiteInt(rawViewport.width, 0),
        height: finiteInt(rawViewport.height, 0),
      },
    },
  }
}

function cleanPageTitle(pageTitle: string | null, url: string): string {
  const raw = (pageTitle ?? '').trim()
  if (raw !== '') {
    // Collapse repeated brand segments such as "GitHub · ... · GitHub" or "X · Y · Y".
    const parts = raw.split(/\s*[·|—–-]\s*/u).map(part => part.trim()).filter(Boolean)
    const unique: string[] = []
    for (const part of parts) {
      if (unique.some(existing => existing.toLowerCase() === part.toLowerCase())) continue
      unique.push(part)
    }
    const joined = unique.length > 0 ? unique.join(' · ') : raw
    return joined.length > 56 ? `${joined.slice(0, 55)}…` : joined
  }
  if (url !== '') {
    try {
      const parsed = new URL(url)
      return parsed.host || url
    } catch {
      return url
    }
  }
  return ''
}

function hostOf(url: string): string {
  if (!url) return ''
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/**
 * Format one picked element and optional user note into composer text and a compact QuoteSummary.
 * @param annotation - sanitized element metadata.
 * @param note - optional user comment attached to the element.
 * @returns full Markdown payload and compact inline summary.
 */
export function formatElementAnnotation(annotation: BrowserElementAnnotation, note?: string): FormattedElementAnnotation {
  const trimmedNote = note?.trim() ?? ''
  const badge = annotation.domId ? `<${annotation.tag}#${annotation.domId}>` : `<${annotation.tag}>`
  const lines = [
    `[Page element] ${badge}`,
    ...(annotation.url ? [`URL: ${annotation.url}`] : []),
    `Selector: \`${annotation.selector}\``,
    ...(annotation.role || annotation.accessibleName
      ? [`Role/Name: ${[annotation.role, annotation.accessibleName].filter(Boolean).join(' · ')}`]
      : []),
    ...(annotation.text ? [`Text: ${annotation.text}`] : []),
    ...(annotation.attributes.href ? [`Href: ${annotation.attributes.href}`] : []),
    ...(annotation.attributes.value ? [`Value: ${annotation.attributes.value}`] : []),
    `Box: ${String(annotation.rect.width)}×${String(annotation.rect.height)} @ (${String(annotation.rect.x)}, ${String(annotation.rect.y)})`,
    ...(trimmedNote ? [`Note: ${trimmedNote}`] : []),
  ]
  const dims = `${String(annotation.rect.width)}×${String(annotation.rect.height)}`
  const descriptiveBody = trimmedNote || annotation.text || annotation.accessibleName || ''
  const hasDistinctBody = descriptiveBody !== '' && descriptiveBody !== annotation.selector
  const host = hostOf(annotation.url)
  const detail = hasDistinctBody
    ? `${annotation.selector} · ${dims}`
    : [host, dims].filter(Boolean).join(' · ')
  const body = hasDistinctBody ? descriptiveBody : annotation.selector
  const title = cleanPageTitle(annotation.pageTitle, annotation.url) || badge
  return {
    text: lines.join('\n'),
    summary: {
      label: badge,
      title,
      detail,
      body,
    },
  }
}

/**
 * Attach live element annotation directly inside a same-origin iframe document.
 * @param iframe - mounted iframe element.
 * @param handlers - pick, exit, and unavailable callbacks.
 * @returns cleanup function that removes the overlay and listeners.
 */
export function attachIframeAnnotator(iframe: HTMLIFrameElement, handlers: BrowserAnnotateHandlers): () => void {
  let doc: Document | null = null
  let win: Window | null = null
  try {
    doc = iframe.contentDocument
    win = iframe.contentWindow
    if (doc === null || win === null || doc.documentElement === null) {
      handlers.onUnavailable('cross-origin')
      return () => {}
    }
    // Touch location.href inside try/catch to confirm same-origin read access.
    void doc.location.href
  } catch {
    handlers.onUnavailable('cross-origin')
    return () => {}
  }

  const rootEl = doc.documentElement
  const cursorStyle = doc.createElement('style')
  cursorStyle.textContent = 'html, body, body * { cursor: crosshair !important; }'
  rootEl.appendChild(cursorStyle)

  const overlay = doc.createElement('div')
  overlay.setAttribute('data-dsh-annotate-overlay', '1')
  overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;'
  const hoverBox = doc.createElement('div')
  hoverBox.style.cssText = 'position:fixed;box-sizing:border-box;display:none;pointer-events:none;border:2px solid #2b7fff;background:rgba(43,127,255,0.12);border-radius:3px;'
  const badge = doc.createElement('div')
  badge.style.cssText = 'position:fixed;display:none;pointer-events:none;max-width:320px;padding:2px 7px;border-radius:5px;background:#181818;color:#f5f7fa;font:500 11px/1.35 ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;'
  overlay.append(hoverBox, badge)
  rootEl.appendChild(overlay)

  const targetAt = (x: number, y: number): Element | null => {
    const el = doc.elementFromPoint(x, y)
    if (el === null || el === rootEl || el === overlay || overlay.contains(el)) return null
    return el
  }

  const showHover = (el: Element | null): void => {
    if (el === null) {
      hoverBox.style.display = 'none'
      badge.style.display = 'none'
      return
    }
    const r = el.getBoundingClientRect()
    hoverBox.style.display = 'block'
    hoverBox.style.left = `${String(r.left)}px`
    hoverBox.style.top = `${String(r.top)}px`
    hoverBox.style.width = `${String(r.width)}px`
    hoverBox.style.height = `${String(r.height)}px`
    const tag = el.tagName.toLowerCase()
    const label = el.id ? `${tag}#${el.id.slice(0, 28)}` : tag
    badge.textContent = `${label} · ${String(Math.round(r.width))}×${String(Math.round(r.height))}`
    badge.style.display = 'block'
    badge.style.left = `${String(Math.max(4, r.left))}px`
    badge.style.top = `${String(r.top > 28 ? r.top - 24 : r.bottom + 6)}px`
  }

  const onMove = (event: MouseEvent): void => { showHover(targetAt(event.clientX, event.clientY)) }
  const onClick = (event: MouseEvent): void => {
    const el = targetAt(event.clientX, event.clientY)
    if (el === null) return
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    handlers.onPick(extractElement(el, doc, win))
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      handlers.onExit()
    }
  }
  const onLeave = (): void => { showHover(null) }

  doc.addEventListener('mousemove', onMove, true)
  doc.addEventListener('click', onClick, true)
  doc.addEventListener('keydown', onKeyDown, true)
  doc.addEventListener('mouseleave', onLeave, true)

  return () => {
    doc.removeEventListener('mousemove', onMove, true)
    doc.removeEventListener('click', onClick, true)
    doc.removeEventListener('keydown', onKeyDown, true)
    doc.removeEventListener('mouseleave', onLeave, true)
    cursorStyle.remove()
    overlay.remove()
  }
}

/**
 * Build the self-contained overlay script executed inside an Electron `<webview>` guest page.
 * @param channelPrefix - unique console-message prefix routed back to the host pane.
 * @returns JavaScript source string ready for `webview.executeJavaScript`.
 */
export function buildAnnotateInstallScript(channelPrefix: string): string {
  const prefixJson = JSON.stringify(channelPrefix)
  const limitsJson = JSON.stringify(LIMITS)
  return `(() => {
  const G = globalThis;
  const KEY = '__dshAnnotateCleanup';
  if (typeof G[KEY] === 'function') { try { G[KEY](); } catch {} }
  const PREFIX = ${prefixJson};
  const LIMITS = ${limitsJson};
  const TEST_ATTRS = ['data-testid','data-test','data-test-id','data-cy','data-qa'];
  const UNIQUE_ATTRS = ['name','aria-label','placeholder','title'];
  const BLOCKED = new Set(['password','hidden','file']);
  const SENSITIVE_AC = new Set(['current-password','new-password','one-time-code','cc-number','cc-csc','cc-exp','cc-exp-month','cc-exp-year']);
  const SENSITIVE_RE = /\\b(pass(word|wd|code|phrase)?|pwd|secret|token|api\\s*key|access\\s*key|private\\s*key|auth\\s*code|otp|totp|2fa|mfa|pin|cvv|cvc|ssn|credit\\s*card|card\\s*number)\\b/i;
  const rootEl = document.documentElement;
  if (!rootEl) return false;
  const cursorStyle = document.createElement('style');
  cursorStyle.textContent = 'html, body, body * { cursor: crosshair !important; }';
  rootEl.appendChild(cursorStyle);
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = document.createElement('style');
  sheet.textContent = ':host{all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;}.h{position:fixed;box-sizing:border-box;display:none;pointer-events:none;border:2px solid #2b7fff;background:rgba(43,127,255,0.12);border-radius:3px;box-shadow:0 0 0 1px rgba(255,255,255,0.75);}.f{position:fixed;box-sizing:border-box;display:none;pointer-events:none;border:2px solid #f2581b;background:rgba(242,88,27,0.16);border-radius:4px;opacity:1;transition:opacity 400ms ease-out;}.b{position:fixed;display:none;pointer-events:none;max-width:340px;padding:3px 7px;border-radius:5px;background:#181818;color:#f5f7fa;font:500 11px/1.35 ui-monospace,monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 12px rgba(0,0,0,0.28);}.b span{color:#9ab8da;margin-left:6px;font-weight:400;}';
  const hoverBox = document.createElement('div'); hoverBox.className = 'h';
  const flashBox = document.createElement('div'); flashBox.className = 'f';
  const badge = document.createElement('div'); badge.className = 'b';
  const badgeDim = document.createElement('span');
  const badgeMain = document.createTextNode('');
  badge.append(badgeMain, badgeDim);
  shadow.append(sheet, hoverBox, flashBox, badge);
  rootEl.appendChild(host);
  const trunc = (v, max) => {
    if (typeof v !== 'string') return null;
    const s = v.replace(/\\s+/g, ' ').trim();
    if (!s) return null;
    return s.length <= max ? s : s.slice(0, max - 1).trimEnd() + '…';
  };
  const escId = (v) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') ? CSS.escape(v) : String(v).replace(/[^A-Za-z0-9_-]/g, '\\\\$&');
  const escAttr = (v) => String(v).replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
  const stableCls = (c) => c && c.length <= 40 && /^[A-Za-z_-][A-Za-z0-9_-]*$/.test(c) && !/^(css|sc|emotion|styled|jss|mui)-[a-z0-9]{4,}$/i.test(c) && !/__[a-z0-9]{5,}$/i.test(c) && !/[0-9]{4,}/.test(c);
  const uniq = (s) => { try { return document.querySelectorAll(s).length === 1; } catch { return false; } };
  const selectorOf = (el) => {
    const tag = el.tagName.toLowerCase();
    const id = (el.id || el.getAttribute('id') || '').trim();
    if (id && uniq('#' + escId(id))) return '#' + escId(id);
    for (const a of TEST_ATTRS) { const v = (el.getAttribute(a) || '').trim(); if (v && v.length <= 80 && uniq('[' + a + '="' + escAttr(v) + '"]')) return '[' + a + '="' + escAttr(v) + '"]'; }
    for (const a of UNIQUE_ATTRS) { const v = (el.getAttribute(a) || '').trim(); if (v && v.length <= 80 && uniq(tag + '[' + a + '="' + escAttr(v) + '"]')) return tag + '[' + a + '="' + escAttr(v) + '"]'; }
    const segs = []; let cur = el; let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      const ct = cur.tagName.toLowerCase(); if (ct === 'html') break;
      if (ct === 'body') { segs.unshift('body'); break; }
      const cls = Array.from(cur.classList || []).filter(stableCls).slice(0, 2);
      let seg = ct + cls.map(c => '.' + escId(c)).join('');
      const p = cur.parentElement;
      if (p) {
        let idx = 0, tot = 0;
        for (const ch of Array.from(p.children)) { if (ch.tagName.toLowerCase() === ct) { tot++; if (ch === cur) idx = tot; } }
        if (tot > 1 && !uniq([seg, ...segs].join(' > '))) seg = ct + ':nth-of-type(' + (idx || 1) + ')';
      }
      segs.unshift(seg);
      if (uniq(segs.join(' > '))) return segs.join(' > ');
      cur = cur.parentElement; depth++;
    }
    return segs.join(' > ') || tag;
  };
  const sensitiveHint = (v) => {
    if (typeof v !== 'string' || !v.trim()) return false;
    for (const part of v.toLowerCase().split(/\\s+/)) if (SENSITIVE_AC.has(part)) return true;
    return SENSITIVE_RE.test(v.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' '));
  };
  const isSensitive = (el) => {
    const tag = el.tagName.toLowerCase();
    if (el.hidden || el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return true;
    const t = (el.getAttribute('type') || el.type || '').trim().toLowerCase();
    if (tag === 'input' && BLOCKED.has(t)) return true;
    if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') return false;
    return sensitiveHint(el.getAttribute('autocomplete')) || sensitiveHint(el.getAttribute('name')) || sensitiveHint(el.id) || sensitiveHint(el.getAttribute('aria-label')) || sensitiveHint(el.getAttribute('placeholder'));
  };
  const targetAt = (x, y) => {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot && typeof el.shadowRoot.elementFromPoint === 'function') {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    if (!el || el === host || el === rootEl || host.contains(el)) return null;
    return el;
  };
  const showHover = (el) => {
    if (!el || !el.isConnected) { hoverBox.style.display = 'none'; badge.style.display = 'none'; return; }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) { hoverBox.style.display = 'none'; badge.style.display = 'none'; return; }
    hoverBox.style.display = 'block'; hoverBox.style.left = r.left + 'px'; hoverBox.style.top = r.top + 'px'; hoverBox.style.width = r.width + 'px'; hoverBox.style.height = r.height + 'px';
    const tag = el.tagName.toLowerCase();
    const id = (el.id || '').trim();
    const cls = Array.from(el.classList || []).filter(stableCls).slice(0, 2);
    badgeMain.textContent = id ? tag + '#' + id.slice(0, 30) : (cls.length ? tag + '.' + cls.join('.') : tag);
    badgeDim.textContent = Math.round(r.width) + ' × ' + Math.round(r.height);
    badge.style.display = 'block';
    const br = badge.getBoundingClientRect();
    badge.style.top = (r.top - br.height - 6 >= 4 ? r.top - br.height - 6 : Math.min(window.innerHeight - br.height - 4, r.bottom + 6)) + 'px';
    badge.style.left = Math.max(4, Math.min(r.left, window.innerWidth - br.width - 4)) + 'px';
  };
  const report = (payload) => { console.info(PREFIX + JSON.stringify(payload)); };
  const onMove = (e) => showHover(targetAt(e.clientX, e.clientY));
  const onClick = (e) => {
    const el = targetAt(e.clientX, e.clientY);
    if (!el) return;
    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
    const r = el.getBoundingClientRect();
    flashBox.style.transition = 'none'; flashBox.style.opacity = '1'; flashBox.style.display = 'block';
    flashBox.style.left = r.left + 'px'; flashBox.style.top = r.top + 'px'; flashBox.style.width = r.width + 'px'; flashBox.style.height = r.height + 'px';
    void flashBox.offsetWidth; flashBox.style.transition = 'opacity 400ms ease-out';
    setTimeout(() => { flashBox.style.opacity = '0'; setTimeout(() => { flashBox.style.display = 'none'; }, 420); }, 120);
    const tag = el.tagName.toLowerCase();
    const sens = isSensitive(el);
    const attrs = {};
    const href = (el.getAttribute('href') || '').trim();
    if (href && !/^javascript:/i.test(href)) { const v = trunc(href, LIMITS.attribute); if (v) attrs.href = v; }
    for (const k of ['alt','placeholder','title']) { const v = trunc(el.getAttribute(k), LIMITS.attribute); if (v) attrs[k] = v; }
    if (!sens && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
      const rv = tag === 'select' && el.selectedOptions ? Array.from(el.selectedOptions).map(o => o.text || '').join(', ') : (el.value || '');
      const v = trunc(rv, LIMITS.value); if (v) attrs.value = v;
    }
    report({
      type: 'pick',
      element: {
        url: location.href,
        pageTitle: trunc(document.title, LIMITS.pageTitle),
        selector: trunc(selectorOf(el), LIMITS.selector) || tag,
        tag,
        domId: trunc(el.id || el.getAttribute('id'), LIMITS.domId),
        role: trunc(el.getAttribute('role'), LIMITS.role),
        accessibleName: trunc(el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title'), LIMITS.accessibleName),
        text: sens || tag === 'input' || tag === 'textarea' || tag === 'select' ? null : trunc(el.innerText || el.textContent, LIMITS.text),
        attributes: attrs,
        rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) },
        viewport: { width: Math.max(0, Math.round(window.innerWidth)), height: Math.max(0, Math.round(window.innerHeight)) }
      }
    });
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); report({ type: 'exit' }); } };
  const onLeave = () => showHover(null);
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('mouseleave', onLeave, true);
  G[KEY] = () => {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('mouseleave', onLeave, true);
    cursorStyle.remove(); host.remove(); delete G[KEY];
  };
  return true;
})();`
}

/**
 * Build the teardown script executed inside an Electron `<webview>` to remove the annotation overlay.
 * @returns JavaScript source string.
 */
export function buildAnnotateTeardownScript(): string {
  return '(() => { if (typeof globalThis.__dshAnnotateCleanup === "function") { try { globalThis.__dshAnnotateCleanup(); } catch {} } })()'
}
