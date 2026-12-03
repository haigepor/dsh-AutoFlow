/** Canvas code and styles load only while the Style Prompt page is mounted. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import flowCss from '@xyflow/react/dist/style.css'
import css from './canvas.css'
import { createCanvasWorkbench, type CanvasWorkbenchProps } from './canvas-workbench.tsx'

const LoadedWorkbench = createCanvasWorkbench(React, ui).Workbench

/** @param props Existing workspace state and actions owned by the plugin entry. @returns The canvas workbench. */
export function Workbench(props: CanvasWorkbenchProps) {
  React.useLayoutEffect(() => {
    const style = document.createElement('style')
    style.textContent = flowCss + '\n' + css
    document.head.append(style)
    return () => { style.remove() }
  }, [])
  return React.createElement(LoadedWorkbench, props)
}
