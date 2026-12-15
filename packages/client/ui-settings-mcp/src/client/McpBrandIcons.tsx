/** Inline brand SVG marks for curated Marketplace MCP servers and official registry entries. */
import type { ReactNode } from 'react'

/** Render the brand SVG icon for a known MCP preset id, or a clean protocol emblem for generic entries.
 * @param props - preset identifier and rendered icon size in CSS pixels.
 * @returns inline SVG element sized to `size`.
 */
export function McpBrandIcon({ id, size = 20 }: { readonly id: string; readonly size?: number }): ReactNode {
  switch (id) {
    case 'github':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
        </svg>
      )
    case 'playwright':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3.2 7.4c2.1-1.6 5.6-2 8.4-.9.5 3.6-.3 7.8-2.6 10-2.5 2.4-5.7 1.3-6.6-1.5-.8-2.4-.2-5.7.8-7.6Z" fill="#E2574C" />
          <path d="M20.8 6.4c-2.3-1.4-6-1.5-8.7-.2-.1 3.7 1.1 7.9 3.6 9.9 2.7 2.2 5.8.8 6.4-2.1.6-2.5-.2-5.8-1.3-7.6Z" fill="#2EAD33" />
          <circle cx="6.2" cy="10.2" r="1.1" fill="#fff" />
          <circle cx="9.2" cy="10.8" r="1.1" fill="#fff" />
          <path d="M5.6 13.6c1 .8 2.4.9 3.5.3" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="15.1" cy="9.7" r="1.1" fill="#fff" />
          <circle cx="18.2" cy="10.2" r="1.1" fill="#fff" />
          <path d="M14.7 13.3c1 .9 2.5.9 3.6.1" stroke="#fff" strokeWidth="1.2" strokeLinecap="round" />
        </svg>
      )
    case 'context7':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="4.5" stroke="#10B981" strokeWidth="1.8" />
          <path d="M10.5 8.5a3.5 3.5 0 1 0 0 7" stroke="#10B981" strokeWidth="1.9" strokeLinecap="round" />
          <path d="M13 8.5h4.2l-2.6 7" stroke="#10B981" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'figma':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M8.5 3H12v6H8.5a3 3 0 0 1 0-6Z" fill="#F24E1E" />
          <path d="M12 3h3.5a3 3 0 0 1 0 6H12V3Z" fill="#FF7262" />
          <path d="M8.5 9H12v6H8.5a3 3 0 0 1 0-6Z" fill="#A259FF" />
          <path d="M12 12a3 3 0 1 1 6 0 3 3 0 0 1-6 0Z" fill="#1ABCFE" />
          <path d="M8.5 15H12v3a3 3 0 1 1-3.5-3Z" fill="#0ACF83" />
        </svg>
      )
    case 'notion':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4.8 5.2 15.6 4.4c1.1-.1 1.4.2 2.2.8l2 1.4c.3.2.4.4.4.7v11.6c0 .7-.3 1.1-1.1 1.2l-12.2.7c-.7 0-1.1-.1-1.5-.6l-1.9-2.5c-.3-.4-.5-.8-.5-1.3V6.5c0-.7.3-1.2 1.8-1.3Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
          <path d="M9 16.5V9.2l5.6 7.3V9.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'linear':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="9" stroke="#5E6AD2" strokeWidth="1.8" />
          <path d="M4.6 15.2 8.8 19.4M3.5 11.8 12.2 20.5M5.2 8.2 15.8 18.8" stroke="#5E6AD2" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      )
    case 'sentry':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M13.2 4.6a1.4 1.4 0 0 0-2.4 0L3.4 17.4a1.4 1.4 0 0 0 1.2 2.1h3.2a8.4 8.4 0 0 0-2.5-6l1.3-2.2a11 11 0 0 1 3.7 8.2h2.3a13.2 13.2 0 0 0-4.9-10.3l1.7-2.9 6.6 11.4H14v2.1h5.4a1.4 1.4 0 0 0 1.2-2.1L13.2 4.6Z" fill="#7C69EF" />
        </svg>
      )
    case 'stripe':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="3" y="3" width="18" height="18" rx="4.5" fill="#635BFF" />
          <path d="M14.7 9.6c0-.7-.6-1.1-1.6-1.1-1 0-2 .4-2.8.9V7.1c.9-.4 2-.7 3.1-.7 2.5 0 4 1.2 4 3.3 0 3.3-4.6 2.8-4.6 4.2 0 .6.6 1 1.6 1 1.2 0 2.4-.5 3.2-1v2.4c-1 .5-2.1.8-3.4.8-2.6 0-4.2-1.2-4.2-3.4 0-3.5 4.7-2.9 4.7-4.1Z" fill="#fff" />
        </svg>
      )
    case 'sequential-thinking':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="6" cy="7" r="2.2" stroke="#0EA5E9" strokeWidth="1.7" />
          <circle cx="18" cy="7" r="2.2" stroke="#0EA5E9" strokeWidth="1.7" />
          <circle cx="12" cy="17.5" r="2.2" stroke="#0EA5E9" strokeWidth="1.7" />
          <path d="M8.2 7h7.6M7.2 8.9l3.6 6.7M16.8 8.9l-3.6 6.7" stroke="#0EA5E9" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      )
    case 'filesystem':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M3.5 7.2A2.2 2.2 0 0 1 5.7 5h4.1l2 2.2h6.5a2.2 2.2 0 0 1 2.2 2.2v7.4a2.2 2.2 0 0 1-2.2 2.2H5.7a2.2 2.2 0 0 1-2.2-2.2V7.2Z" stroke="#F59E0B" strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M8 13h8M8 16h5" stroke="#F59E0B" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      )
    case 'supabase':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M13.5 3.3 5.2 13.7c-.4.5 0 1.3.6 1.3h6.4l-1.7 5.7c-.2.7.7 1.2 1.2.6l8.3-10.4c.4-.5 0-1.3-.6-1.3H13l1.7-5.7c.2-.7-.7-1.2-1.2-.6Z" fill="#3ECF8E" />
        </svg>
      )
    case 'postgres':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <ellipse cx="12" cy="6.5" rx="7" ry="3" stroke="#38BDF8" strokeWidth="1.7" />
          <path d="M5 6.5v11c0 1.7 3.1 3 7 3s7-1.3 7-3v-11" stroke="#38BDF8" strokeWidth="1.7" />
          <path d="M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3" stroke="#38BDF8" strokeWidth="1.5" />
        </svg>
      )
    case 'brave-search':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="11" cy="11" r="6.5" stroke="#FB542B" strokeWidth="1.8" />
          <path d="m16 16 4.2 4.2" stroke="#FB542B" strokeWidth="1.9" strokeLinecap="round" />
          <path d="m8.8 11 1.6 1.6 3.1-3.1" stroke="#FB542B" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )
    case 'memory':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="2.6" fill="#8B5CF6" />
          <circle cx="5.5" cy="7.5" r="1.8" stroke="#8B5CF6" strokeWidth="1.6" />
          <circle cx="18.5" cy="7.5" r="1.8" stroke="#8B5CF6" strokeWidth="1.6" />
          <circle cx="6.5" cy="17.5" r="1.8" stroke="#8B5CF6" strokeWidth="1.6" />
          <circle cx="17.5" cy="17.5" r="1.8" stroke="#8B5CF6" strokeWidth="1.6" />
          <path d="m7.1 8.6 2.8 2M16.9 8.6l-2.8 2M7.9 16.3l2.4-2.5M16.1 16.3l-2.4-2.5" stroke="#8B5CF6" strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      )
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M4.5 14.5 11.2 7.8a3.2 3.2 0 0 1 4.5 4.5l-4.2 4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M8.5 18.5 15.2 11.8a3.2 3.2 0 1 1 4.5 4.5l-2.4 2.4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <path d="m14.8 14.8 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      )
  }
}
