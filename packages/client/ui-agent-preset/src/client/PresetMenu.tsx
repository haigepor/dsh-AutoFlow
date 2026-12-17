/** The session pickers share one short list and a disclosure for the remaining modes. */
import { useCallback, useEffect, useId, useState, type ComponentProps } from 'react'
import {
  AnimatedCollapse, IconChevronDownOutlineRegular, IconLayersOutlineRegular, Menu, MenuItemButton, type MenuItem,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import css from './PresetMenu.module.css'

const PRIMARY = ['standard', 'ptc', 'redteam']

type PresetMenuProps = PropsLocale<'settings.agentPreset'>
  & Pick<ComponentProps<typeof Menu>, 'open' | 'onClose' | 'onSelect' | 'selectedId' | 'anchor' | 'side' | 'className'>
  & { items: MenuItem[] }

function PresetOtherItem({
  item,
  selected,
  onSelect,
}: {
  item: MenuItem
  selected: boolean
  onSelect?: ((id: string) => void) | undefined
}) {
  const handleSelect = useCallback(() => { onSelect?.(item.id) }, [item.id, onSelect])
  return (
    <MenuItemButton selected={selected} onSelect={handleSelect}>
      {item.label}
    </MenuItemButton>
  )
}

/**
 * Keep the selected mode on the trigger even when its row is folded.
 * @param props - available modes, selection handlers and trigger for this session.
 * @returns A menu that starts folded on each visit.
 */
export function PresetMenu({ items, t, ...menu }: PresetMenuProps) {
  const panelId = useId()
  const [expanded, setExpanded] = useState(false)
  const toggleExpanded = useCallback(() => { setExpanded(value => !value) }, [])
  useEffect(() => {
    if (!menu.open) setExpanded(false)
  }, [menu.open])

  const primary = PRIMARY.flatMap(id => items.filter(item => item.id === id))
  const others = items.filter(item => !PRIMARY.includes(item.id))
  const disclosure = others.length > 0 ? (
    <MenuItemButton aria-controls={panelId} aria-expanded={expanded} onSelect={toggleExpanded}>
      <span className={css.disclosure}>
        <span className={css.icon}><IconLayersOutlineRegular size={16} /></span>
        <span className={css.label}>{t(expanded ? 'collapseModes' : 'moreModes')}</span>
        <span className={css.trailing}>
          <span className={css.count} aria-hidden="true">{others.length}</span>
          <IconChevronDownOutlineRegular className={css.chevron} size={13} />
        </span>
      </span>
    </MenuItemButton>
  ) : undefined
  const pinDisclosure = primary.length > 0 || expanded
  return (
    <Menu {...menu} align="start" portal listClassName={css.menu} items={primary}
      footerContent={pinDisclosure ? disclosure : undefined}>
      {others.length > 0 && <>
        <AnimatedCollapse id={panelId} open={expanded} className={css.options}>
          {others.map(item => (
            <PresetOtherItem
              key={item.id}
              item={item}
              selected={item.id === menu.selectedId}
              onSelect={menu.onSelect}
            />
          ))}
        </AnimatedCollapse>
        {!pinDisclosure && disclosure}
      </>}
    </Menu>
  )
}
