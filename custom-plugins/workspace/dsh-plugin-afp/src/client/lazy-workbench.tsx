/** On-demand AFP workbench chunk: loads full workbench UI, styles and logo only when opened. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import workbenchCss from './workbench.css'
import logoImage from '../../assets/plugin-logo-v2.webp'
import { createAfpWorkbench, type AfpWorkbenchProps } from './workbench.tsx'

/** Props supplied by the lightweight entry without embedding the logo artwork eagerly. */
export type AfpWorkbenchPageProps = Omit<AfpWorkbenchProps, 'logoImage'>

/** @returns One stable lazy workbench page component shared by panel, settings and conversation slots. */
export function createWorkbenchPage(): React.ComponentType<AfpWorkbenchPageProps> {
  const Page = createAfpWorkbench(React, ui)
  const style = document.createElement('style')
  style.setAttribute('data-afp-workbench-css', '')
  style.textContent = workbenchCss
  let mounted = 0

  function WorkbenchStyles(): null {
    if (!style.isConnected) document.head.append(style)
    React.useLayoutEffect(() => {
      mounted += 1
      if (!style.isConnected) document.head.append(style)
      return () => { if (--mounted === 0) style.remove() }
    }, [])
    return null
  }

  return function AfpWorkbenchPage(props: AfpWorkbenchPageProps): React.ReactNode {
    return React.createElement(React.Fragment, null,
      React.createElement(WorkbenchStyles),
      React.createElement(Page, { ...props, logoImage }))
  }
}
