import { useQuery } from '@tanstack/react-query'
import { adminApi, getErrorMessage } from '../lib/apiClient'
import { actionLabel, changes, fmtWhen } from '../lib/audit'
import type { AuditEntry } from '../types/audit'
import { ARROW, tr } from '../lib/i18n'

export function ChangeList({ entry }: { entry: AuditEntry }) {
  const rows = changes(entry)
  if (rows.length === 0) return null
  return (
    <ul className="mt-1 space-y-0.5">
      {rows.map(({ field, from, to }) => (
        <li key={field} className="text-[11px] text-white/45">
          <span className="text-white/60">{field}:</span>{' '}
          {from !== null && <><span className="line-through text-white/30">{from}</span>{` ${ARROW} `}</>}
          <span className="text-white/70">{to}</span>
        </li>
      ))}
    </ul>
  )
}

/** Change history of one record (bookings, rooms…), newest first. Needs audit.view. */
export default function HistoryList({ entity, entityId }: { entity: string; entityId: number }) {
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['admin', 'audit', entity, entityId],
    queryFn: () => adminApi.getAudit({ entity, entity_id: entityId, page_size: 50 }).then((r) => r.data),
    enabled: entityId > 0,
  })

  if (isLoading) return <div className="h-16 rounded-xl bg-white/[0.03] animate-pulse" />
  if (isError) return <p className="text-xs text-red-400" role="alert">{getErrorMessage(error, tr('Could not load history.'))}</p>
  if (!data || data.items.length === 0) return <p className="text-xs text-white/25">{tr('No recorded changes yet.')}</p>

  return (
    <ol className="space-y-2" aria-label={tr('Change history')}>
      {data.items.map((e) => (
        <li key={e.id} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.05]">
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-white/80">{actionLabel(e.action)}</span>
            <span className="text-[10px] text-white/30 shrink-0">{fmtWhen(e.at)}</span>
          </div>
          <p className="text-[11px] text-white/35">{tr('by {0}', e.user_name ?? tr('unknown'))}</p>
          <ChangeList entry={e} />
        </li>
      ))}
      {data.total > data.items.length && (
        <li className="text-[11px] text-white/25">{tr('…and {0} earlier changes (see Audit Log)', data.total - data.items.length)}</li>
      )}
    </ol>
  )
}
