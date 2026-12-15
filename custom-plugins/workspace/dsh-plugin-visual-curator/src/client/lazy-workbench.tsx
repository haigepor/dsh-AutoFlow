/** The complete canvas and page artwork arrive only when a registered workbench is opened. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import flowCss from '@xyflow/react/dist/style.css'
import workflowCss from './workflow-canvas.css'
import workbenchCss from './workbench.css'
import sourcingCss from './sourcing.css'
import wallpaperPlanEditorCss from './wallpaper-plan-editor.css'
import heroThemeCss from './hero-theme.css'
import { curatorArtworkUrl } from './artwork.ts'
import { createWorkbench, type WorkbenchProps } from './workbench.tsx'
import type { sharedPreviewLoader } from './preview-loader.ts'

const logoImage = curatorArtworkUrl('plugin-logo-v2.webp')

/** The lightweight entry supplies the same actions and stores as an eager workbench. */
export type WorkbenchPageProps = Omit<WorkbenchProps, 'logoImage'>

/** @param loadPreview Profile-owned preview loading. @returns One stable page type for every workbench slot. */
export function createWorkbenchPage(loadPreview: typeof sharedPreviewLoader.load): React.ComponentType<WorkbenchPageProps> {
  const Page = createWorkbench(React, ui, loadPreview)
  const style = document.createElement('style')
  style.setAttribute('data-vc-workbench-css', '')
  style.textContent = [workbenchCss, sourcingCss, flowCss, workflowCss, wallpaperPlanEditorCss, heroThemeCss].join('\n')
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
  return function WorkbenchPage(props: WorkbenchPageProps): React.ReactNode {
    return React.createElement(React.Fragment, null,
      React.createElement(WorkbenchStyles),
      React.createElement(Page, { ...props, logoImage }))
  }
}
