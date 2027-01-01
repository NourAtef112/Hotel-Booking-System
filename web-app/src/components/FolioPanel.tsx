import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useCan } from '../contexts/AuthContext'
import { useFolio, useFolioChange } from '../hooks/useAdminApi'
import { getErrorMessage } from '../lib/apiClient'
import { fmtWhen } from '../lib/audit'
import { PAYMENT_METHOD_LABEL } from '../lib/constants'
import type { FolioChange, PaymentLine, PaymentMethod } from '../types/folio'
import CustomSelect from './CustomSelect'
import { locale, tr } from '../lib/i18n'

const egp = (n: number) => tr('{0} EGP', n.toLocaleString(locale('en-US'), { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 }))
const METHODS = (Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((value) => ({ value, label: PAYMENT_METHOD_LABEL[value] }))
const REFERENCE_HINT: Record<PaymentMethod, string> = { cash: '', bank_transfer: tr('Transfer number'), paymob: tr('Paymob transaction ID') }

const FIELD = 'w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-3 py-2 text-sm text-white placeholder-white/25 focus:outline-none focus:border-primary/50 transition-all'
const BTN = 'px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all disabled:opacity-40 disabled:cursor-not-allowed'
const QUIET = `${BTN} text-white/70 bg-white/[0.04] border-white/[0.10] hover:bg-white/[0.08]`
const LINK = 'text-[11px] font-medium text-white/50 hover:text-white underline-offset-2 hover:underline'

// crypto.randomUUID only exists on https or localhost.
const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`

/** The same id while the same values are sent again (a retry), a new one once they change. */
function useRequestId() {
  const last = useRef({ values: '', id: '' })
  return (values: unknown) => {
    const key = JSON.stringify(values)
    if (last.current.values !== key) last.current = { values: key, id: newId() }
    return last.current.id
  }
}

type Open = { form: 'payment' } | { form: 'charge' } | { form: 'refund'; payment: PaymentLine } | { form: 'void'; id: number; description: string }

function Line({ title, sub, amount, struck, children }: {
  title: ReactNode; sub?: ReactNode; amount: string; struck?: boolean; children?: ReactNode
}) {
  return (
    <li className="flex items-start justify-between gap-3 px-3.5 py-2.5 border-b border-white/[0.05] last:border-0">
      <div className="min-w-0">
        <p className={`text-sm ${struck ? 'text-white/40 line-through' : 'text-white/85'}`}>{title}</p>
        {sub && <p className="text-[11px] text-white/40 break-words">{sub}</p>}
      </div>
      <div className="text-end shrink-0">
        <p className={`text-sm tabular-nums ${struck ? 'text-white/40 line-through' : 'text-white font-medium'}`}>{amount}</p>
        {children}
      </div>
    </li>
  )
}

/** Payment, refund, extra charge, or the reason for removing a charge. */
function EntryForm({ open, owed, busy, error, onSubmit, onCancel }: {
  open: Open; owed: number; busy: boolean; error: unknown; onSubmit: (c: FolioChange) => void; onCancel: () => void
}) {
  const money = open.form === 'payment' || open.form === 'refund'
  const [amount, setAmount] = useState(open.form === 'payment' ? String(owed) : open.form === 'refund' ? String(open.payment.refundable) : '')
  const [method, setMethod] = useState<PaymentMethod>(open.form === 'refund' ? open.payment.method : 'cash')
  const [reference, setReference] = useState('')
  const [text, setText] = useState('')
  const requestId = useRequestId()
  const title = { payment: tr('Record a payment'), charge: tr('Add a charge'), refund: tr('Record a refund'), void: tr('Remove a charge') }[open.form]
  const textLabel = { payment: tr('Note (optional)'), charge: tr('What for'), refund: tr('Reason'), void: tr('Reason') }[open.form]

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const say = text.trim(), ref = method === 'cash' ? undefined : reference.trim() || undefined
    const request_id = requestId([open, amount, method, reference, say])
    if (open.form === 'payment') onSubmit({ do: 'payment', amount, method, reference: ref, note: say || undefined, request_id })
    else if (open.form === 'refund') onSubmit({ do: 'refund', paymentId: open.payment.id, amount, method, reference: ref, reason: say, request_id })
    else if (open.form === 'charge') onSubmit({ do: 'charge', description: say, amount, request_id })
    else onSubmit({ do: 'void', chargeId: open.id, reason: say })
  }

  return (
    <form onSubmit={submit} aria-label={title} className="mt-3 p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-3">
      <p className="text-xs font-semibold text-white">{title}{open.form === 'void' && `: ${open.description}`}</p>
      {open.form === 'refund' && (
        <p className="text-[11px] text-white/50">{tr('This only records the refund. Give the money back in cash, by transfer or in Paymob yourself.')}</p>
      )}
      {open.form !== 'void' && (
        <div className={money ? 'grid grid-cols-2 gap-3' : ''}>
          <label className="block text-[11px] text-white/50">{tr('Amount (EGP)')}
            <input required autoFocus type="number" inputMode="decimal" min="0.01" step="0.01" value={amount}
              max={open.form === 'payment' ? owed : open.form === 'refund' ? open.payment.refundable : 1_000_000}
              onChange={(e) => setAmount(e.target.value)} className={`${FIELD} mt-1`} />
          </label>
          {money && (
            <div className="text-[11px] text-white/50">{tr('Method')}
              <CustomSelect className="mt-1" ariaLabel={tr('Method')} value={method} options={METHODS} onChange={(v) => setMethod(v as PaymentMethod)} />
            </div>
          )}
        </div>
      )}
      {money && method !== 'cash' && (
        <label className="block text-[11px] text-white/50">{REFERENCE_HINT[method]}{open.form === 'refund' && tr(' (optional)')}
          <input required={open.form === 'payment'} maxLength={100} value={reference} onChange={(e) => setReference(e.target.value)} className={`${FIELD} mt-1`} />
        </label>
      )}
      <label className="block text-[11px] text-white/50">{textLabel}
        <input required={open.form !== 'payment'} minLength={open.form === 'refund' || open.form === 'void' ? 3 : undefined}
          maxLength={open.form === 'charge' ? 200 : 300} value={text} autoFocus={open.form === 'void'}
          placeholder={open.form === 'charge' ? 'e.g. Laundry, damage, no-show fee' : undefined}
          onChange={(e) => setText(e.target.value)} className={`${FIELD} mt-1`} />
      </label>
      {!!error && <p role="alert" className="text-xs text-red-400">{getErrorMessage(error)}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className={QUIET}>{tr('Cancel')}</button>
        <button type="submit" disabled={busy} className={`${BTN} text-white bg-primary border-primary hover:bg-primary-dark`}>
          {busy ? tr('Saving…') : { payment: tr('Save payment'), charge: tr('Add charge'), refund: tr('Save refund'), void: tr('Remove charge') }[open.form]}
        </button>
      </div>
    </form>
  )
}

/** A booking's charges, payments and balance. Needs payments.view. */
export default function FolioPanel({ bookingId }: { bookingId: number }) {
  const { data: f, isError, error } = useFolio(bookingId)
  const change = useFolioChange(bookingId)
  const canTake = useCan('payments.take')
  const canRefund = useCan('payments.refund')
  const [open, setOpen] = useState<Open | null>(null)

  if (isError) return <p role="alert" className="text-xs text-red-400">{getErrorMessage(error, tr('Could not load the folio.'))}</p>
  if (!f) return <div className="h-24 rounded-xl bg-white/[0.03] animate-pulse" aria-label={tr('Loading')} />

  const show = (next: Open | null) => { change.reset(); setOpen(next) }
  const owed = f.balance > 0
  const early = f.balance_if_leaving_today
  const state = owed ? [tr('Still owed'), 'text-amber-300'] : f.balance < 0 ? [tr('To give back'), 'text-sky-300'] : [f.total_charges ? tr('Paid in full') : tr('Nothing owed'), 'text-emerald-400']

  return (
    <div data-testid="folio">
      <ul className="rounded-xl bg-white/[0.03] border border-white/[0.06]" aria-label={tr('Charges')}>
        <Line title={tr('Room')} sub={f.room_charge ? tr('{0} night{1}', f.nights, f.nights === 1 ? '' : 's') : tr('Not charged for this booking')} amount={egp(f.room_charge)} />
        {f.charges.map((c) => (
          <Line key={c.id} title={c.description} struck={!!c.voided_at} amount={egp(c.amount)}
            sub={c.voided_at ? tr('Removed by {0}: {1}', c.voided_by ?? tr('unknown'), c.void_reason) : `${fmtWhen(c.created_at)} · ${c.created_by ?? tr('unknown')}`}>
            {canRefund && !c.voided_at && (
              <button type="button" className={LINK} aria-label={tr('Remove {0}', c.description)} onClick={() => show({ form: 'void', id: c.id, description: c.description })}>{tr('Remove')}</button>
            )}
          </Line>
        ))}
      </ul>

      {f.payments.length > 0 && (
        <ul className="mt-2 rounded-xl bg-white/[0.03] border border-white/[0.06]" aria-label={tr('Payments')}>
          {f.payments.map((p) => (
            <Line key={p.id} title={`${p.kind === 'refund' ? tr('Refund') : tr('Payment')} · ${PAYMENT_METHOD_LABEL[p.method]}`}
              amount={p.kind === 'refund' ? egp(p.amount) : `−${egp(p.amount)}`}
              sub={[fmtWhen(p.created_at), p.created_by ?? tr('paid online'), p.reference && tr('ref {0}', p.reference), p.note].filter(Boolean).join(' · ')}>
              {canRefund && p.kind === 'payment' && (p.refundable > 0
                ? <button type="button" className={LINK} onClick={() => show({ form: 'refund', payment: p })}>{tr('Refund')}</button>
                : <span className="text-[11px] text-white/40">{tr('Refunded')}</span>)}
            </Line>
          ))}
        </ul>
      )}

      <div className="mt-2 flex items-center justify-between px-3.5 py-3 rounded-xl bg-white/[0.04] border border-white/[0.08]" data-testid="folio-balance">
        <span className="text-xs text-white/60">{state[0]}</span>
        <span className={`text-base font-bold tabular-nums ${state[1]}`}>{egp(Math.abs(f.balance))}</span>
      </div>

      {early !== null && (
        <p className="mt-1.5 px-3.5 text-[11px] text-white/50" data-testid="folio-early">
          {tr('If the guest leaves today, only the nights stayed are charged: {0}.', early > 0 ? tr('{0} owed', egp(early)) : early < 0 ? tr('{0} to give back', egp(-early)) : tr('nothing owed'))}
        </p>
      )}

      {open ? (
        <EntryForm key={JSON.stringify(open)} open={open} owed={f.balance} busy={change.isPending} error={change.error}
          onCancel={() => show(null)} onSubmit={(c) => change.mutate(c, { onSuccess: () => setOpen(null) })} />
      ) : canTake && (
        <div className="mt-3 flex gap-2">
          {owed && <button type="button" onClick={() => show({ form: 'payment' })} className={`${BTN} text-emerald-300 bg-emerald-500/10 border-emerald-500/25 hover:bg-emerald-500/20`}>{tr('Record payment')}</button>}
          <button type="button" onClick={() => show({ form: 'charge' })} className={QUIET}>{tr('Add charge')}</button>
        </div>
      )}
    </div>
  )
}
