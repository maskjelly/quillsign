import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { IconButton } from '../../../ui'
import { SOURCE_URL } from '../links'

/** The commands that start a self-hosted instance, with a copy button. */
export function SelfHostCommand() {
  const [copied, setCopied] = useState(false)
  const lines = [
    ...(SOURCE_URL ? [`git clone ${SOURCE_URL} quillsign && cd quillsign`] : []),
    'pnpm install && pnpm build',
    'NODE_ENV=production APP_URL=https://sign.example.com pnpm start',
  ]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard can be unavailable (permissions, insecure context); the text stays selectable.
    }
  }
  return (
    <div className="qs-terminal">
      <div className="qs-terminal-bar">
        <span>Self-host on any server with Node</span>
        <IconButton label={copied ? 'Copied' : 'Copy commands'} onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </IconButton>
      </div>
      <pre>
        <code>
          {lines.map((l) => (
            <span key={l}>
              <span className="qs-terminal-prompt" aria-hidden>
                ${' '}
              </span>
              {l}
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
      <p className="qs-terminal-note">One process serves the app and the API. Back up by copying the data folder.</p>
    </div>
  )
}
