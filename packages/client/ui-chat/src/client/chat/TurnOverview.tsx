import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  IconAgentPresetOutlineRegular, IconLayersOutlineRegular, IconCheckCircleOutlineRegular, IconClockOutlineRegular,
  IconPauseOutlineRegular, IconWarningTriangleOutlineRegular, StateDot,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { formatRunDuration } from './message-chrome.ts'
import { useTurnDataValue } from './use-turn-data.ts'
import a11yCss from './accessibility.module.css'
import css from './TurnOverview.module.css'

/** Keep the full localized label as the width reference even when only the count fits. */
function ToolCalls({ count, label }: { count: number; label: string }) {
  const text = useRef<HTMLSpanElement>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const node = text.current
    if (!node) return
    const measure = () => setCompact(node.scrollWidth > node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [label])
  return (
    <span className={css.calls} title={compact ? label : undefined}>
      <IconLayersOutlineRegular size={14} />
      <span ref={text} className={css.callLabel} data-compact={compact || undefined}>{label}</span>
      {compact && <span aria-hidden="true" className={css.count}>{count}</span>}
    </span>
  )
}

/** Latest loaded Turn only. A missing start or end never implies successful completion. */
export function TurnOverview({ useChat, t }: PropsRuntime<'conversation.body.overlay'> & PropsLocale<'chat'>) {
  const turn = useChat((snapshot) => {
    const latest = snapshot.navigation.items().at(-1)
    return latest === undefined ? undefined : snapshot.timeline.turns.get(latest.turn)
  })
  const process = useTurnDataValue(turn?.data, 'turn-process')
  const running = turn?.status === 'open'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!running) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running, turn?.turn])
  if (!turn?.start || (!running && !turn.end)) return null
  const reason = turn.end?.data.reason.kind
  const elapsed = Math.max(0, (turn.end?.time ?? now) - turn.start.time)
  const duration = formatRunDuration(elapsed, t)
  const fullTime = duration.map(part => part.text).join('')
  const digits = duration.filter(part => part.numeric).map(part => part.text.padStart(2, '0'))
  if (digits.length === 1) digits.unshift('00')
  const count = process?.toolCallCount ?? 0
  const agents = process?.subagentCount ?? 0
  const phase = running ? 'running' : reason === 'completed' || reason === 'error' ? reason : 'stopped'
  const label = phase === 'running' ? t('row.running') : phase === 'completed' ? t('message.turnProcess.worked')
    : phase === 'error' ? t('message.turnProcess.failed') : t('message.stopped')
  return (
    <div className={css.overview} data-turn-overview={turn.turn} data-phase={phase}>
      <div className={css.metrics}>
        <span className={css.phase}>
          {phase === 'running' ? <StateDot state="ongoing" size={14} />
            : phase === 'completed' ? <IconCheckCircleOutlineRegular size={15} />
              : phase === 'error' ? <IconWarningTriangleOutlineRegular size={15} />
                : <IconPauseOutlineRegular size={14} />}
          {label}
        </span>
        <span className={css.duration} title={fullTime}>
          <IconClockOutlineRegular size={14} />
          <span className={a11yCss.visuallyHidden}>{fullTime}</span>
          <span aria-hidden="true">{digits.join(':')}</span>
        </span>
        {count > 0 && <ToolCalls count={count}
          label={t(count === 1 ? 'message.turnProcess.toolCalls.one' : 'message.turnProcess.toolCalls.other', { count })} />}
      </div>
      {agents > 0 && <span className={css.agents}>
        <IconAgentPresetOutlineRegular size={14} />
        {t(agents === 1 ? 'message.turnProcess.subagents.one' : 'message.turnProcess.subagents.other', { count: agents })}
      </span>}
    </div>
  )
}
