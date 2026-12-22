/** Foreground symbols keep their silhouette while the working strokes move. */
import type { ReactNode } from 'react'
import { IconClockOutlineRegular, IconWarningOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ProcessSymbol } from '../contract/process-groups.ts'
import css from './ProcessIcon.module.css'

// A dim guide stays visible between passes. CSS enables the second stroke only during execution.
function trace(d: string, phase = css.first) {
  return <>
    <path className={css.track} d={d} />
    <path className={`${css.tracer} ${phase}`} d={d} pathLength="100" />
  </>
}

const artwork: Record<Exclude<ProcessSymbol, 'queued' | 'failed'>, ReactNode> = {
  build: <>
    <path className={css.layer} d="m1.65 10.9 6.35 3.3 6.35-3.3" />
    <path className={`${css.layer} ${css.next}`} d="m1.65 7.95 6.35 3.3 6.35-3.3" />
    <path className={`${css.layer} ${css.end}`} d="M1.65 5 8 1.8 14.35 5 8 8.2Z" />
  </>,
  capture: <>
    <path d="M1.7 5V3.2q0-1.5 1.5-1.5H5m6 0h1.8q1.5 0 1.5 1.5V5m0 6v1.8q0 1.5-1.5 1.5H11m-6 0H3.2q-1.5 0-1.5-1.5V11" />
    <circle className={css.iris} cx="8" cy="8" r="3.4" />
    <path className={css.shutter} d="M6.9 4.8v4.3M4.8 9.1h4.3M9.1 11.2V6.9M11.2 6.9H6.9" />
  </>,
  performance: <>
    <path d="M2.5 12.4a6.45 6.45 0 1 1 11 0M4.05 6.5l.8.55M8 4.65v.95m3.95.9-.8.55" />
    <path className={css.needle} strokeWidth="1.45" d="M8 10V6.35" />
    <circle className={css.ink} cx="8" cy="10" r="1.35" />
  </>,
  repository: <>
    <circle cx="4.3" cy="3.2" r="1.65" />
    <circle className={css.receive} cx="4.3" cy="12.8" r="1.65" />
    <circle cx="11.7" cy="4.6" r="1.65" />
    <path d="M4.3 4.85v6.3" />
    <path d="M11.7 6.25C11.7 11 4.3 7.4 4.3 11.15" />
    <circle className={css.commit} cx="11.7" cy="4.6" r="1.35" />
  </>,
  browser: <>
    <path d="M6 13.7H3.4a1.8 1.8 0 0 1-1.8-1.8V4.1a1.8 1.8 0 0 1 1.8-1.8h9.2a1.8 1.8 0 0 1 1.8 1.8V8M1.6 5h12.8" />
    <path className={css.pointer} d="m7.8 7.7 5.9 2.1-2.75 1.1-1.1 2.75Z" />
    <path className={css.click} d="M5.65 7.6 4.6 7M5.7 9.5l-1.1.6" />
  </>,
  jobs: <>
    <path d="M1.7 4h1m-1 4h1m-1 4h1" strokeWidth="1.8" />
    <path className={css.bar} d="M5.6 4h8.6" />
    <path className={`${css.bar} ${css.next}`} d="M5.6 8h6" />
    <path className={`${css.bar} ${css.end}`} d="M5.6 12h7.6" />
  </>,
  stopJob: <>
    <rect x="5.4" y="5.4" width="5.2" height="5.2" rx="1" className={css.brake} />
    {trace('M8 1.7a6.3 6.3 0 1 1 0 12.6 6.3 6.3 0 1 1 0-12.6', css.loop)}
  </>,
  skill: <>
    <path d="M4.2 2H3q-1.5 0-1.5 1.5v9Q1.5 14 3 14h1.2m7.6 0H13q1.5 0 1.5-1.5v-9Q14.5 2 13 2h-1.2" />
    <path className={css.bolt} d="M9.3 2.25 4.65 8.6h3.6l-1.45 5.15L11.45 7.4H7.9Z" />
  </>,
  present: <>
    <path d="M11.7 4.65V3.4q0-1.8-1.8-1.8H4q-1.8 0-1.8 1.8v9.2q0 1.8 1.8 1.8h5.9q1.8 0 1.8-1.8v-.55M5 5h3.6" />
    {trace('M5 8.8h9.55', css.flow)}
    <path className={css.send} d="m12.6 6.75 2.05 2.05-2.05 2.05" />
  </>,
  poll: <>
    <circle cx="8" cy="8" r="6.4" />
    <path className={css.hour} d="M8 8l2.2 1.45" />
    <path className={css.spin} d="M8 8V3.75" />
  </>,
  device: <>
    <rect x="3.3" y="1.25" width="9.4" height="13.5" rx="2" />
    <path d="M7 12.4h2" />
    <rect className={css.display} x="4.5" y="2.5" width="7" height="8.5" rx="1" />
    {trace('M5.25 7.8h1.1l1.2-2.6 1.2 4.25 1-1.65h1', css.flow)}
  </>,
  thinking: <>
    <g transform="rotate(45 8 8)">
      {trace('M15.25 8a7.25 3.25 0 1 1-14.5 0 7.25 3.25 0 1 1 14.5 0', css.loop)}
    </g>
    <g transform="rotate(-45 8 8)">
      {trace('M8 4.75a7.25 3.25 0 1 0 0 6.5 7.25 3.25 0 1 0 0-6.5', css.loop)}
    </g>
    <circle className={css.ink} cx="8" cy="8" r="1" />
  </>,
  edit: <>
    <path d="M7.7 2H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8.4" />
    <path className={css.line} pathLength="100" d="M4.8 10.5 6 9.3l1.15.8 1.6-1.55" />
    <path className={css.pen} d="m4.8 10.5.45-2.15 4.1-4.1a1.2 1.2 0 0 1 1.7 1.7l-4.1 4.1Z" />
  </>,
  test: <>
    <path d="M5.5 1.7h5m-4 0v4.1l-4 6.5q-.85 1.85 1.25 1.85h8.5q2.1 0 1.25-1.85l-4-6.5V1.7" />
    <path className={css.liquid} d="M4.1 9.8C6.7 8.1 9.3 11.5 11.9 9.8" />
    <path className={css.solution} d="M4 9.85h8l1.75 3.1-1 1.05h-9.5l-1-1.05Z" />
    <circle className={css.bubble} cx="6.8" cy="12" r=".8" />
    <circle className={`${css.bubble} ${css.next}`} cx="9.6" cy="12.6" r=".7" />
  </>,
  commands: <>
    <rect x="1.45" y="2.5" width="13.1" height="11" rx="2" />
    <path d="m3.9 5.9 2.2 2.1-2.2 2.1" />
    <path className={css.input} d="M7.65 10.35h3.95" />
    <path className={css.caret} d="M8 6v4.35" />
  </>,
  webSearch: <>
    <circle cx="8" cy="8" r="6.35" />
    <path opacity=".75" d="M1.8 8h12.4" />
    <path className={css.meridian} d="M8 1.65C4 3 4 13 8 14.35" />
    <path className={`${css.meridian} ${css.alt}`} d="M8 1.65C12 3 12 13 8 14.35" />
    <path className={`${css.meridian} ${css.last}`} opacity="0" d="M8 1.65C8 1.65 8 14.35 8 14.35" />
  </>,
  readImage: <>
    <rect x="1.5" y="2" width="13" height="12" rx="2.4" />
    <circle className={css.ink} cx="10.5" cy="5.55" r="1.15" />
    <path d="m1.9 11 3.8-3.8L10 11.5l2.1-2.1 2 2" />
    <rect className={css.reveal} x="2" y="2.4" width="12" height="11" rx="2" />
    <path className={css.scan} d="M3.25 8h9.5" />
  </>,
  generate: <>
    <path d="M14.3 8.3v4a2 2 0 0 1-2 2H3.7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h4" />
    {trace('m2 11.3 3.9-4 3.7 3.8 1.85-1.8 2.7 2.7', css.flow)}
    <path className={css.spark} d="M11.8 1.35Q12.25 3.7 14.6 4.15 12.25 4.6 11.8 6.95 11.35 4.6 9 4.15 11.35 3.7 11.8 1.35Z" />
    <path className={css.landscape} d="M2 11.3 5.9 7.3l3.7 3.8 1.85-1.8L14 12l-1.2 2H3.2Z" />
  </>,
  read: <>
    <rect x="2.55" y="1.6" width="10.9" height="12.8" rx="1.65" />
    <path className={css.track} d="M5.2 5h5.6M5.2 8h5.6M5.2 11h3.3" />
    <path className={css.focusLine} d="M5.2 5h3.3" />
    <rect className={css.highlight} x="3.65" y="3.55" width="8.7" height="2.9" rx=".9" />
  </>,
  search: <>
    <circle cx="6.9" cy="6.9" r="5.1" />
    <path d="m10.6 10.6 3.6 3.6" strokeWidth="1.5" />
    <circle className={css.match} cx="6.9" cy="6.9" r="1" />
    <path className={css.sweep} d="M3.95 6.9a2.95 2.95 0 0 1 2.95-2.95" />
  </>,
  code: <>
    <path d="M4.7 4.5 1.4 8l3.3 3.5m6.6-7 3.3 3.5-3.3 3.5" />
    <path className={css.slash} d="M9.45 3.35 6.55 12.65" />
  </>,
  structure: <>
    <path d="M1.45 12.6V3.7q0-1.2 1.2-1.2H6l1.5 1.55H12q1.25 0 1.25 1.25v1.4" />
    <path className={css.sheet} d="M4.25 6.15H10" />
    <path className={css.folder} d="M1.45 12.6 3 7.2Q3.2 6.7 4 6.7H14Q15 6.7 14.7 7.7L13.35 12.65Q13.1 13.5 12.2 13.5H2.25Q1.2 13.5 1.45 12.6Z" />
  </>,
  write: <>
    <path d="M13 5.2v7.5q0 1.6-1.6 1.6H4.3q-1.6 0-1.6-1.6V3.3q0-1.6 1.6-1.6h5.2Z" />
    <path className={css.corner} d="M9.5 1.7v3.5H13" />
    {trace('M5.4 8.15h5')}
    {trace('M5.4 11.1h3.3', css.next)}
  </>,
  diff: <>
    <path className={css.backPage} d="M4.8 2.2q0-.9 1.2-.9h7q1.6 0 1.6 1.6V10q0 1.2-1 1.2" />
    <rect x="1.5" y="4.5" width="10" height="10" rx="1.6" />
    {trace('M4.8 7.9h3.4M6.5 6.25v3.3')}
    {trace('M4.8 11.75h3.4', css.next)}
  </>,
  webFetch: <>
    <rect x="1.5" y="2" width="13" height="12" rx="2" />
    <path d="M1.5 5.7h13" />
    <circle className={css.ink} cx="3.8" cy="3.85" r=".68" />
    <path className={css.loading} d="M6.6 3.85h5.3" />
    {trace('M4.3 8.55h7.4')}
    {trace('M4.3 11.2h4.4', css.next)}
  </>,
  retouch: <>
    <path d="M1.9 4h12.2M1.9 8h12.2M1.9 12h12.2" />
    <g fill="var(--dsw-alias-bg-base)">
      <circle className={css.slider} cx="5" cy="4" r="1.55" />
      <circle className={`${css.slider} ${css.reverse}`} cx="11" cy="8" r="1.55" />
      <circle cx="6.8" cy="12" r="1.55" />
    </g>
  </>,
  plan: <>
    <path d="M7.4 3.8h6.9M7.4 8h6.9M7.4 12.2h5" />
    {trace('m1.6 3.6 1.2 1.2 2.1-2.2')}
    {trace('m1.6 7.8 1.2 1.2 2.1-2.2', css.next)}
    {trace('m1.6 12 1.2 1.2 2.1-2.2', css.end)}
  </>,
  subagents: <>
    <rect className={css.node} x="5.5" y="1.45" width="5" height="3.9" rx="1.2" />
    <rect className={`${css.node} ${css.next}`} x="1.45" y="10.55" width="4.5" height="3.9" rx="1.2" />
    <rect className={`${css.node} ${css.end}`} x="10.05" y="10.55" width="4.5" height="3.9" rx="1.2" />
    <path d="M8 5.35V8" />
    {trace('M8 8H4.7q-1 0-1 1v1.55')}
    {trace('M8 8h3.3q1 0 1 1v1.55', css.next)}
  </>,
  download: <>
    <path d="M1.75 10.45v2q0 1.45 1.45 1.45h9.6q1.45 0 1.45-1.45v-2" />
    <path d="M8 1.85v7.6M4.8 6.25 8 9.45l3.2-3.2" />
    <rect className={css.progress} x="3.3" y="11.25" width="9.4" height="1.45" rx=".7" />
  </>,
  analysis: <>
    <path d="M6.6 2H3.45q-1.7 0-1.7 1.7v8.6q0 1.7 1.7 1.7H10q1.7 0 1.7-1.7v-1" />
    <path className={css.lens} d="M13.75 5.55a3.2 3.2 0 1 1-6.4 0 3.2 3.2 0 1 1 6.4 0Zm-.9 2.3 1.9 1.9" />
    {trace('M4.45 7.8h.9')}
    {trace('M4.45 10.85h3.9', css.next)}
  </>,
  tools: <>
    <path d="M6 7.8a4.5 4.5 0 1 1 2.2 2.2L4 14.2A1.55 1.55 0 0 1 1.8 12Z" />
    <path className={css.ratchet} d="m10.15 3.65 1.9 1.1v2.2l-1.9 1.1-1.9-1.1v-2.2Z" />
  </>,
  dependencies: <>
    <path d="M8 1.4 14.1 4.8v6.4L8 14.6l-6.1-3.4V4.8Z" />
    <path className={css.face} d="M8 1.4 14.1 4.8 8 8 1.9 4.8Z" />
    <path className={`${css.face} ${css.next}`} d="M1.9 4.8 8 8v6.6l-6.1-3.4Z" />
    <path className={`${css.face} ${css.end}`} d="M14.1 4.8 8 8v6.6l6.1-3.4Z" />
    <path d="M2 4.85 8 8l6-3.15M8 8v6.4" />
  </>,
  retry: <>
    {trace('M14.1 8.5a6.15 6.15 0 1 1-1.75-4.9L14 5.3', css.flow)}
    <path d="M10.4 5.3H14V1.7" />
  </>,
  questions: <>
    <path d="M5.7 12.3 2 14.55V4.3a2.3 2.3 0 0 1 2.3-2.3h7.4A2.3 2.3 0 0 1 14 4.3V10a2.3 2.3 0 0 1-2.3 2.3Z" />
    <path d="M6.35 5.65C6.65 3.2 10.5 4 9.45 6.2 9 7 8 6.85 8 8" />
    <circle className={css.ink} cx="8" cy="10" r=".66" />
  </>,
  cancelled: <>
    <circle cx="8" cy="8" r="6.45" />
    <path d="m6 6 4 4m0-4-4 4" />
  </>,
}

/**
 * @param props - operation and whether the foreground task is executing.
 * @returns a motion-safe inline SVG, or a static status symbol.
 */
export function ProcessIcon({ symbol, active = false }: { symbol: ProcessSymbol; active?: boolean }) {
  if (symbol === 'queued') return <IconClockOutlineRegular size={14} />
  if (symbol === 'failed') return <span className={css.error}><IconWarningOutlineRegular size={14} /></span>
  return <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"
    className={css.glyph} data-process-symbol={symbol} data-running={active || undefined}>
    {artwork[symbol]}
  </svg>
}
