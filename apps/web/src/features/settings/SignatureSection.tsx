import { useState } from 'react'
import { SignatureModal } from '../../components/pdf/SignatureModal'
import type { MarkKind, SavedMark } from '../../components/pdf/types'
import { Button, Card, useToast } from '../../ui'
import { SectionHeader } from './SettingsLayout'
import { SECTIONS } from './sections'

const META = SECTIONS.find((s) => s.id === 'signature')!
// Same device store as Quick Sign ("Remember on this device"), so a mark saved here is offered there too.
const STORE_KEY = 'quillsign.marks.v1'
type Marks = Partial<Record<MarkKind, SavedMark>>

function load(): Marks {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Marks
  } catch {
    return {}
  }
}

export function SignatureSection() {
  const { toast } = useToast()
  const [marks, setMarks] = useState<Marks>(load)
  const [editing, setEditing] = useState<MarkKind | null>(null)

  const store = (next: Marks) => {
    setMarks(next)
    localStorage.setItem(STORE_KEY, JSON.stringify(next))
  }

  return (
    <>
      <SectionHeader title={META.label} description={META.description} />
      <p className="qs-settings__note">
        Saved in this browser only, never uploaded until you sign something. Quick Sign on this device offers it automatically.
      </p>
      <div className="qs-settings__marks">
        {(['signature', 'initials'] as MarkKind[]).map((kind) => {
          const mark = marks[kind]
          const label = kind === 'signature' ? 'Signature' : 'Initials'
          return (
            <Card
              key={kind}
              title={label}
              actions={
                <>
                  {mark && (
                    <Button
                      size="sm"
                      variant="danger-subtle"
                      onClick={() => {
                        const next = { ...marks }
                        delete next[kind]
                        store(next)
                        toast({ message: `${label} removed from this device.` })
                      }}
                    >
                      Remove
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setEditing(kind)}>
                    {mark ? 'Change' : `Add ${label.toLowerCase()}`}
                  </Button>
                </>
              }
            >
              <div className="qs-settings__mark qs-on-page">
                {mark ? <img src={mark.dataUrl} alt={`Your saved ${label.toLowerCase()}`} /> : <span>No {label.toLowerCase()} saved yet</span>}
              </div>
            </Card>
          )
        })}
      </div>
      {editing && (
        <SignatureModal
          kind={editing}
          showRemember={false}
          confirmLabel={`Save ${editing === 'signature' ? 'signature' : 'initials'}`}
          onCancel={() => setEditing(null)}
          onDone={(mark) => {
            store({ ...marks, [editing]: mark })
            setEditing(null)
            toast({ tone: 'success', message: editing === 'signature' ? 'Signature saved on this device.' : 'Initials saved on this device.' })
          }}
        />
      )}
    </>
  )
}
