/** On-demand AFP workbench chunk: loads full HeroUI workbench, modular styles and logo only when opened. */
import * as React from 'react'
import * as ui from '@deepseek-ai/dsh-client-ui-primitives/client'
import tokensCss from './styles/tokens.css'
import shellCss from './styles/shell.css'
import primitivesCss from './styles/primitives.css'
import galleryCss from './styles/gallery.css'
import pagesCss from './styles/pages.css'
import dialogsCss from './styles/dialogs.css'
import curationCss from './styles/curation.css'
import logoImage from '../../assets/plugin-logo-v2.webp'
import { createAfpWorkbench, type AfpWorkbenchProps } from './workbench.tsx'

const WORKBENCH_CSS = [tokensCss, shellCss, primitivesCss, galleryCss, pagesCss, dialogsCss, curationCss].join('\n')

/** Props supplied by the lightweight entry without embedding the logo artwork eagerly. */
export type AfpWorkbenchPageProps = Omit<AfpWorkbenchProps, 'logoImage'>

/** @returns One stable lazy workbench page component shared by panel, settings and conversation slots. */
export function createWorkbenchPage(): React.ComponentType<AfpWorkbenchPageProps> {
  const Page = createAfpWorkbench(React, ui)
  const style = document.createElement('style')
  style.setAttribute('data-afp-workbench-css', '')
  style.textContent = WORKBENCH_CSS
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
