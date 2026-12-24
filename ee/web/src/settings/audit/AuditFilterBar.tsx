import { useEffect, useMemo, useState } from 'react'
import { Button, Checkbox, formatDate, Radio, SearchField, TextField } from '../community'
import { FilterChip } from '../FilterChip'
import type { AuditFilters } from './api'
import { areaLabel, eventLabel, groupTypes } from './labels'

export interface ActorOption {
  id: string
  label: string
  kind: 'user' | 'api_key'
}

interface Props {
  filters: AuditFilters
  onChange: (next: AuditFilters) => void
  types: readonly string[]
  actors: ActorOption[]
  disabled?: boolean
}

const DAY = 86_400_000
const PRESETS = [
  { id: '24h', label: 'Last 24 hours', ms: DAY },
  { id: '7d', label: 'Last 7 days', ms: 7 * DAY },
  { id: '30d', label: 'Last 30 days', ms: 30 * DAY },
  { id: '90d', label: 'Last 90 days', ms: 90 * DAY },
] as const

/** Search + dashed filter chips (type, outcome, actor, date) above the audit log. */
export function AuditFilterBar({ filters, onChange, types, actors, disabled }: Props) {
  const [q, setQ] = useState(filters.q)
  useEffect(() => setQ(filters.q), [filters.q])
  useEffect(() => {
    if (q === filters.q) return
    const t = window.setTimeout(() => onChange({ ...filters, q }), 300)
    return () => window.clearTimeout(t)
  }, [q, filters, onChange])

  return (
    <div className="qse-filterbar">
      <SearchField value={q} onValueChange={setQ} label="Search events" placeholder="Search actor, target, event or IP" className="qse-filterbar__search" disabled={disabled} />
      <div className="qse-filterbar__chips" role="group" aria-label="Filters">
        <TypeChip filters={filters} onChange={onChange} types={types} />
        <FilterChip
          label="Outcome"
          value={filters.outcome === 'failure' ? 'Failed' : filters.outcome === 'success' ? 'Succeeded' : null}
          onClear={() => onChange({ ...filters, outcome: null })}
          width={220}
        >
          {(close) => (
            <div className="qse-popover__list" role="radiogroup" aria-label="Outcome">
              {(['success', 'failure'] as const).map((o) => (
                <Radio
                  key={o}
                  name="audit-outcome"
                  label={o === 'success' ? 'Succeeded' : 'Failed'}
                  checked={filters.outcome === o}
                  onChange={() => {
                    onChange({ ...filters, outcome: o })
                    close()
                  }}
                />
              ))}
            </div>
          )}
        </FilterChip>
        <ActorChip filters={filters} onChange={onChange} actors={actors} />
        <DateChip filters={filters} onChange={onChange} />
      </div>
    </div>
  )
}

function TypeChip({ filters, onChange, types }: { filters: AuditFilters; onChange: Props['onChange']; types: readonly string[] }) {
  const [search, setSearch] = useState('')
  const groups = useMemo(() => groupTypes(types), [types])
  const selected = new Set(filters.types)
  const toggle = (value: string, on: boolean) => {
    const next = new Set(selected)
    if (on) next.add(value)
    else next.delete(value)
    onChange({ ...filters, types: [...next] })
  }
  const summary =
    filters.types.length === 0
      ? null
      : filters.types.length === 1
        ? filters.types[0]!.endsWith('.*')
          ? `All ${areaLabel(filters.types[0]!.slice(0, -2)).toLowerCase()}`
          : eventLabel(filters.types[0]!)
        : `${filters.types.length} selected`
  const term = search.trim().toLowerCase()
  return (
    <FilterChip label="Event" value={summary} onClear={() => onChange({ ...filters, types: [] })} width={320}>
      {() => (
        <>
          <SearchField value={search} onValueChange={setSearch} label="Find an event type" placeholder="Find an event type" className="qse-popover__search" />
          <div className="qse-popover__scroll">
            {groups.map((g) => {
              const shown = g.types.filter((t) => !term || eventLabel(t).toLowerCase().includes(term) || t.includes(term))
              if (!shown.length && !g.label.toLowerCase().includes(term)) return null
              const area = `${g.area}.*`
              const areaOn = selected.has(area)
              return (
                <fieldset key={g.area} className="qse-popover__group">
                  <legend>{g.label}</legend>
                  <Checkbox label={`All ${g.label.toLowerCase()} events`} checked={areaOn} onChange={(e) => toggle(area, e.target.checked)} />
                  {shown.map((t) => (
                    <Checkbox
                      key={t}
                      label={<span title={t}>{eventLabel(t)}</span>}
                      checked={areaOn || selected.has(t)}
                      disabled={areaOn}
                      onChange={(e) => toggle(t, e.target.checked)}
                    />
                  ))}
                </fieldset>
              )
            })}
          </div>
        </>
      )}
    </FilterChip>
  )
}

function ActorChip({ filters, onChange, actors }: { filters: AuditFilters; onChange: Props['onChange']; actors: ActorOption[] }) {
  const selected = new Set(filters.actors)
  const known = new Map(actors.map((a) => [a.id, a]))
  const summary =
    filters.actors.length === 0 ? null : filters.actors.length === 1 ? (known.get(filters.actors[0]!)?.label ?? '1 actor') : `${filters.actors.length} actors`
  return (
    <FilterChip label="Actor" value={summary} onClear={() => onChange({ ...filters, actors: [] })} width={300}>
      {() =>
        actors.length === 0 ? (
          <p className="qse-popover__empty">People and API keys appear here once they show up in the log.</p>
        ) : (
          <div className="qse-popover__scroll qse-popover__list">
            {actors.map((a) => (
              <Checkbox
                key={a.id}
                label={a.label}
                description={a.kind === 'api_key' ? 'API key' : undefined}
                checked={selected.has(a.id)}
                onChange={(e) => {
                  const next = new Set(selected)
                  if (e.target.checked) next.add(a.id)
                  else next.delete(a.id)
                  onChange({ ...filters, actors: [...next] })
                }}
              />
            ))}
          </div>
        )
      }
    </FilterChip>
  )
}

/** YYYY-MM-DD of an instant in the viewer's time zone (for <input type="date">). */
function localDay(iso: string | null, shiftMs = 0): string {
  if (!iso) return ''
  const d = new Date(Date.parse(iso) + shiftMs)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function DateChip({ filters, onChange }: { filters: AuditFilters; onChange: Props['onChange'] }) {
  const [from, setFrom] = useState(localDay(filters.from))
  // `to` is exclusive (start of the next day); the picker shows the last included day.
  const [to, setTo] = useState(localDay(filters.to, -DAY))
  const preset = PRESETS.find((p) => filters.from && !filters.to && Math.abs(Date.now() - p.ms - Date.parse(filters.from)) < 5 * 60_000)
  const summary =
    !filters.from && !filters.to
      ? null
      : preset
        ? preset.label
        : `${filters.from ? formatDate(filters.from) : 'Start'} – ${filters.to ? formatDate(new Date(Date.parse(filters.to) - DAY)) : 'now'}`
  return (
    <FilterChip label="Date" value={summary} onClear={() => onChange({ ...filters, from: null, to: null })} width={300}>
      {(close) => (
        <div className="qse-popover__date">
          <div className="qse-popover__presets">
            {PRESETS.map((p) => (
              <Button
                key={p.id}
                size="sm"
                variant={preset?.id === p.id ? 'secondary' : 'subtle'}
                onClick={() => {
                  onChange({ ...filters, from: new Date(Date.now() - p.ms).toISOString(), to: null })
                  close()
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <div className="qse-popover__range">
            <TextField label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <TextField label="To (inclusive)" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <Button
            size="sm"
            variant="primary"
            disabled={!from && !to}
            onClick={() => {
              // Local calendar days: from = start of day, to = start of the next day (exclusive on the server).
              const start = from ? new Date(`${from}T00:00:00`).toISOString() : null
              const end = to ? new Date(new Date(`${to}T00:00:00`).getTime() + DAY).toISOString() : null
              onChange({ ...filters, from: start, to: end })
              close()
            }}
          >
            Apply range
          </Button>
        </div>
      )}
    </FilterChip>
  )
}
