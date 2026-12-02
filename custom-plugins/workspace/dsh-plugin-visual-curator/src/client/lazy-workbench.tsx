/** The complete canvas and page artwork arrive only when a registered workbench is opened. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives'
import flowCss from '@xyflow/react/dist/style.css'
import workflowCss from './workflow-canvas.css'
import workbenchCss from './workbench.css'
import wallpaperPlanEditorCss from './wallpaper-plan-editor.css'
import { curatorArtworkUrl } from './artwork.ts'
import { createWorkbench, type WorkbenchProps } from './workbench.tsx'
import type { sharedPreviewLoader } from './preview-loader.ts'

const welcomeImage = curatorArtworkUrl('welcome-photo-stack-v2.webp')
const logoImage = curatorArtworkUrl('plugin-logo-v2.webp')

/** The lightweight entry supplies the same actions and stores as an eager workbench. */
export type WorkbenchPageProps = Omit<WorkbenchProps, 'welcomeImage' | 'logoImage'>

/** @param loadPreview Profile-owned preview loading; shared with the lightweight lifecycle. @returns One stable page type for every workbench slot. */
export function createWorkbenchPage(loadPreview: typeof sharedPreviewLoader.load): React.ComponentType<WorkbenchPageProps> {
  const Page = createWorkbench(React, ui, loadPreview)
  const style = document.createElement('style')
  style.setAttribute('data-vc-workbench-css', '')
  style.textContent = workbenchCss + '\n' + flowCss + '\n' + workflowCss + '\n' + wallpaperPlanEditorCss
  let mounted = 0
  return function WorkbenchPage(props: WorkbenchPageProps): React.ReactNode {
    React.useLayoutEffect(() => {
      if (mounted++ === 0) document.head.append(style)
      return () => { if (--mounted === 0) style.remove() }
    }, [])
    return React.createElement(Page, { ...props, welcomeImage, logoImage })
  }
}
