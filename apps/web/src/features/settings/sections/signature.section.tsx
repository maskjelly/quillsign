import { useState } from 'react'
import { SignatureModal } from '../../../components/pdf/SignatureModal'
import type { MarkKind, SavedMark } from '../../../components/pdf/types'
import { Button, useToast } from '../../../ui'
import { defineSettingsSection } from '../defineSection'
import { META } from './index'
import { SettingsCard } from '../kit'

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

const COPY: Record<MarkKind, { label: string; description: string }> = {
  signature: { label: 'Signature', description: 'Offered whenever you sign a signature field, in Quick Sign and in envelopes.' },
  initials: { label: 'Initials', description: 'Offered for initials fields. Usually two or three letters.' },
}

function SignatureSection() {
  const { toast } = useToast()
  const [marks, setMarks] = useState<Marks>(load)
  const [editing, setEditing] = useState<MarkKind | null>(null)

  const store = (next: Marks) => {
    setMarks(next)
    localStorage.setItem(STORE_KEY, JSON.stringify(next))
  }

  return (
    <>
      {(['signature', 'initials'] as MarkKind[]).map((kind) => {
        const mark = marks[kind]
        const { label, description } = COPY[kind]
        return (
          <SettingsCard
            key={kind}
            title={label}
            description={description}
            footer={
              <>
                <span className="qs-set-card__note">Saved in this browser only. Never uploaded until you sign something.</span>
                {mark && (
                  <Button
                    size="sm"
                    variant="subtle"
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
                <Button size="sm" variant={mark ? 'secondary' : 'primary'} onClick={() => setEditing(kind)}>
                  {mark ? 'Change' : `Add ${label.toLowerCase()}`}
                </Button>
              </>
            }
          >
            <div className={mark ? 'qs-set-mark qs-on-page' : 'qs-set-mark is-empty'}>
              {mark ? <img src={mark.dataUrl} alt={`Your saved ${label.toLowerCase()}`} /> : <span>No {label.toLowerCase()} saved on this device</span>}
            </div>
          </SettingsCard>
        )
      })}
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

export const section = defineSettingsSection({ ...META.signature, component: SignatureSection })
