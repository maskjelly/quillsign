import { Check, Copy } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { IconButton } from '../../../ui'
import { SOURCE_URL } from '../links'

type Tok = [cls: '' | 'c' | 's' | 'f' | 'v' | 'p', text: string]

// Real API calls (docs/API.md): create a draft, upload the PDF, add a signer + field, send.
const API: Tok[][] = [
  [['c', '# Create a draft and upload the PDF']],
  [['p', '$ '], ['', 'curl '], ['v', '$QS'], ['s', '/api/envelopes'], ['', ' \\']],
  [['f', '    -H '], ['s', '"Authorization: Bearer $QS_KEY"'], ['', ' \\']],
  [['f', '    -d '], ['s', `'{"title":"Services agreement"}'`]],
  [['p', '$ '], ['', 'curl '], ['v', '$QS'], ['s', '/api/envelopes/$ENV/documents'], ['f', ' -F '], ['s', '"file=@agreement.pdf"']],
  [['', '']],
  [['c', '# Add the signer, place their signature, send']],
  [['p', '$ '], ['', 'curl '], ['f', '-X PUT '], ['v', '$QS'], ['s', '/api/envelopes/$ENV/recipients'], ['f', ' -d '], ['s', `'{"recipients":[…]}'`]],
  [['p', '$ '], ['', 'curl '], ['f', '-X PUT '], ['v', '$QS'], ['s', '/api/envelopes/$ENV/fields'], ['f', ' -d '], ['s', `'{"fields":[…]}'`]],
  [['p', '$ '], ['', 'curl '], ['f', '-X POST '], ['v', '$QS'], ['s', '/api/envelopes/$ENV/send']],
  [['', '{ '], ['s', '"status"'], ['', ': '], ['s', '"sent"'], ['', ', '], ['s', '"recipients"'], ['', ': [ … ] }']],
]

const SELF_HOST: Tok[][] = [
  ...(SOURCE_URL
    ? ([[['p', '$ '], ['', `git clone ${SOURCE_URL} quillsign && cd quillsign`]]] as Tok[][])
    : []),
  [['p', '$ '], ['', 'pnpm install && pnpm build']],
  [['p', '$ '], ['v', 'NODE_ENV'], ['', '=production '], ['v', 'APP_URL'], ['', '='], ['s', 'https://sign.example.com'], ['', ' pnpm start']],
  [['', '']],
  [['c', '# One process serves the app and the API.']],
  [['c', '# Back up by copying the data folder.']],
]

const TABS = [
  { id: 'api', label: 'Send with the API', lines: API },
  { id: 'host', label: 'Self-host', lines: SELF_HOST },
] as const

const plain = (lines: Tok[][]) =>
  lines
    .filter((l) => l[0]?.[0] !== 'c' && l[0]?.[1] !== '{ ')
    .map((l) => l.filter(([c]) => c !== 'p').map(([, t]) => t).join(''))
    .filter(Boolean)
    .join('\n')

/** Code window for the developer band: real API calls and the self-host commands, with copy. */
export function DevCode() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('api')
  const [copied, setCopied] = useState(false)
  const id = useId()
  const active = TABS.find((t) => t.id === tab) ?? TABS[0]
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plain(active.lines))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard can be unavailable (permissions, insecure context); the text stays selectable.
    }
  }
  return (
    <div className="qs-mktcode">
      <div className="qs-mktcode-bar">
        <div role="tablist" aria-label="Code samples" className="qs-mktcode-tabs">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${id}-${t.id}`}
              aria-selected={t.id === tab}
              aria-controls={`${id}-panel`}
              className="qs-mktcode-tab"
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <IconButton label={copied ? 'Copied' : 'Copy commands'} onClick={copy}>
          {copied ? <Check size={16} /> : <Copy size={16} />}
        </IconButton>
      </div>
      <pre id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${tab}`} tabIndex={0}>
        <code>
          {active.lines.map((line, i) => (
            <span className="qs-mktcode-line" key={i}>
              {line.map(([c, t], j) => (
                <Span key={j} c={c}>
                  {t}
                </Span>
              ))}
              {'\n'}
            </span>
          ))}
        </code>
      </pre>
    </div>
  )
}

function Span({ c, children }: { c: Tok[0]; children: ReactNode }) {
  if (!c) return <>{children}</>
  return (
    <span className={`qs-mktcode-${c}`} aria-hidden={c === 'p' || undefined}>
      {children}
    </span>
  )
}
