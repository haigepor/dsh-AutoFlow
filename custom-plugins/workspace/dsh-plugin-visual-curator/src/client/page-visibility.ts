/** Browser visibility is local to each mounted workbench. */

/** @param React Shared runtime. @returns A hook that pauses observation while the browser page is hidden. */
export function createPageVisibilityHook(React: typeof import('react')) {
  return function usePageVisible() {
    const [visible, setVisible] = React.useState(() => !document.hidden)
    React.useEffect(() => {
      const update = () => setVisible(!document.hidden)
      document.addEventListener('visibilitychange', update)
      update()
      return () => document.removeEventListener('visibilitychange', update)
    }, [])
    return visible
  }
}
