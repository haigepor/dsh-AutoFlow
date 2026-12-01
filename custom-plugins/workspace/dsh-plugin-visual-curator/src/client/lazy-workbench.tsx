/** The complete canvas and page artwork arrive only when a registered workbench is opened. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives'
import flowCss from '@xyflow/react/dist/style.css'
import workflowCss from './workflow-canvas.css'
import wallpaperPlanEditorCss from './wallpaper-plan-editor.css'
import welcomeImage from '../../assets/welcome-photo-stack-v2.webp'
import logoImage from '../../assets/plugin-logo-v2.webp'
import { createWorkbench, type WorkbenchProps } from './workbench.tsx'
import type { sharedPreviewLoader } from './preview-loader.ts'

/** The lightweight entry supplies the same actions and stores as an eager workbench. */
export type WorkbenchPageProps = Omit<WorkbenchProps, 'welcomeImage' | 'logoImage'>

/** @param loadPreview Profile-owned preview loading; shared with the lightweight lifecycle. @returns One stable page type for every workbench slot. */
export function createWorkbenchPage(loadPreview: typeof sharedPreviewLoader.load): React.ComponentType<WorkbenchPageProps> {
  const Page = createWorkbench(React, ui, loadPreview)
  const style = document.createElement('style')
  style.textContent = flowCss + '\n' + workflowCss + '\n' + wallpaperPlanEditorCss
  let mounted = 0
  return function WorkbenchPage(props: WorkbenchPageProps): React.ReactNode {
    React.useLayoutEffect(() => {
      if (mounted++ === 0) document.head.append(style)
      return () => { if (--mounted === 0) style.remove() }
    }, [])
    return React.createElement(Page, { ...props, welcomeImage, logoImage })
  }
}
