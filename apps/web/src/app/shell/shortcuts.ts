import type { ShortcutGroup } from '../../ui'

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
/** Modifier shown for Cmd/Ctrl-K. */
export const MOD_KEY = isMac ? '⌘' : 'Ctrl'

/** Shell shortcuts listed in the "?" sheet (kit ShortcutSheet); handled by useShellShortcuts. */
export const SHELL_SHORTCUTS: ShortcutGroup[] = [
  {
    title: 'General',
    shortcuts: [
      { keys: [`${MOD_KEY} K`], label: 'Open the command menu' },
      { keys: ['/'], label: 'Search' },
      { keys: ['?'], label: 'Show keyboard shortcuts' },
      { keys: ['Esc'], label: 'Close a menu or dialog' },
    ],
  },
  { title: 'Envelopes', shortcuts: [{ keys: ['N'], label: 'New envelope' }] },
  {
    title: 'Go to',
    shortcuts: [
      { keys: ['G', 'E'], label: 'Envelopes' },
      { keys: ['G', 'T'], label: 'Templates' },
      { keys: ['G', 'S'], label: 'Settings' },
    ],
  },
]
