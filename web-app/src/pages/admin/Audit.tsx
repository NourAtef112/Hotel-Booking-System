import { useEffect, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import CustomSelect from '../../components/CustomSelect'
import DatePicker from '../../components/DatePicker'
import { ChangeList } from '../../components/HistoryList'
import { adminApi, getErrorMessage } from '../../lib/apiClient'
import { ACTION_FILTERS, actionLabel, fmtWhen, targetLabel } from '../../lib/audit'
import { tr } from '../../lib/i18n'

const PAGE_SIZE = 50

export default function Audit() {
  const [action, setAction] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [user, setUser] = useState<{ id: number; name: string } | null>(null)
  const [page, setPage] = useState(1)
  useEffect(() => { setPage(1) }, [action, dateFrom, dateTo, user])

  const query = {
    action: action || undefined,
    date_from: dateFrom || undefined,
    date_to: dateTo || undefined,
    user_id: user?.id,
    page,
    page_size: PAGE_SIZE,
  }
  const { data, isLoading, isError, error, isPlaceholderData } = useQuery({
    queryKey: ['admin', 'audit', 'page', query],
    queryFn: () => adminApi.getAudit(query).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
  const pageCount = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE_SIZE))

  return (
    <div className="space-y-6">
      <div>
        <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Management')}</p>
        <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Audit Log')}</h1>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <CustomSelect value={action} onChange={setAction} options={ACTION_FILTERS} ariaLabel={tr('Action')} className="w-48" />
        <div className="flex items-center gap-2">
          <DatePicker value={dateFrom} onChange={setDateFrom} placeholder={tr('From date')} max={dateTo || undefined} className="w-40" />
          <span className="text-white/20 text-xs">{tr('to')}</span>
          <DatePicker value={dateTo} onChange={setDateTo} placeholder={tr('To date')} min={dateFrom || undefined} className="w-40" />
        </div>
        {user && (
          <button onClick={() => setUser(null)}
            className="px-3 py-1.5 rounded-full text-xs bg-primary/15 text-primary border border-primary/20 hover:bg-primary/25 transition-all">
            {user.name} ✕
          </button>
        )}
        {data && <span className="ms-auto text-xs text-white/30">{tr('{0} entries', data.total)}</span>}
      </div>

      {isLoading ? (
        <div className="glass rounded-2xl h-64 animate-pulse" />
      ) : isError ? (
        <p className="text-sm text-red-400" role="alert">{getErrorMessage(error, tr('Could not load the audit log.'))}</p>
      ) : !data || data.items.length === 0 ? (
        <div className="flex items-center justify-center py-24 glass rounded-2xl">
          <p className="text-sm text-white/25">{tr('Nothing recorded for these filters.')}</p>
        </div>
      ) : (
        <div className={`glass rounded-2xl overflow-hidden transition-opacity ${isPlaceholderData ? 'opacity-60' : ''}`}>
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-start text-[10px] uppercase tracking-widest text-white/30 border-b border-white/[0.06]">
                <th className="px-5 py-3 font-medium">{tr('When')}</th>
                <th className="px-5 py-3 font-medium">{tr('Who')}</th>
                <th className="px-5 py-3 font-medium">{tr('What')}</th>
                <th className="px-5 py-3 font-medium">{tr('Changes')}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((e) => (
                <tr key={e.id} className="border-b border-white/[0.04] align-top" data-testid="audit-row">
                  <td className="px-5 py-3 text-xs text-white/50 whitespace-nowrap">{fmtWhen(e.at)}</td>
                  <td className="px-5 py-3">
                    {e.user_id != null ? (
                      <button onClick={() => setUser({ id: e.user_id as number, name: e.user_name ?? `#${e.user_id}` })}
                        className="text-start text-xs text-white/80 hover:text-primary transition-colors" title={tr('Show only this person')}>
                        {e.user_name ?? `#${e.user_id}`}
                      </button>
                    ) : <span className="text-xs text-white/30">—</span>}
                    {e.ip && <p className="text-[10px] text-white/25 font-mono">{e.ip}</p>}
                  </td>
                  <td className="px-5 py-3">
                    <p className={`text-xs font-medium ${e.action === 'auth.login_failed' ? 'text-amber-400' : 'text-white/80'}`}>{actionLabel(e.action)}</p>
                    <p className="text-[11px] text-white/35">{targetLabel(e)}</p>
                  </td>
                  <td className="px-5 py-3"><ChangeList entry={e} /></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}

      {pageCount > 1 && (
        <div className="flex items-center justify-center gap-3">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)}
            className="px-3 py-1 rounded-lg text-[11px] text-white/50 hover:text-white bg-white/[0.04] disabled:opacity-30">{tr('Previous')}</button>
          <span className="text-xs text-white/30">{tr('Page {0} of {1}', page, pageCount)}</span>
          <button disabled={page >= pageCount} onClick={() => setPage((p) => p + 1)}
            className="px-3 py-1 rounded-lg text-[11px] text-white/50 hover:text-white bg-white/[0.04] disabled:opacity-30">{tr('Next')}</button>
        </div>
      )}
    </div>
  )
}
