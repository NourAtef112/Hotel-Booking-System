import type { ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { useAdminRooms, useFolio } from '../../hooks/useAdminApi'
import { adminApi, getErrorMessage } from '../../lib/apiClient'
import { fmtWhen } from '../../lib/audit'
import { BOOKING_STATUS_LABEL, PAYMENT_METHOD_LABEL, PRINT_LABEL, printables, roomTypeLabel } from '../../lib/constants'
import { fmtDay, toUtc } from '../../lib/dates'
import type { Booking, Room } from '../../types/admin'
import { locale, ltr, tr } from '../../lib/i18n'

// Paper is black on white in both themes, so nothing here uses the themed colours.
const ADDRESS = tr('P.O. Box 179, New Borg El Arab City 21934, Alexandria, Egypt')
const LONG = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' } as const
const egp = (n: number) => tr('{0} EGP', n.toLocaleString(locale('en-US'), { minimumFractionDigits: 2, maximumFractionDigits: 2 }))
const nightsOf = (b: Booking) => Math.round((toUtc(b.end_date) - toUtc(b.start_date)) / 86_400_000)

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 break-inside-avoid">
      <h2 className="text-[11px] font-bold uppercase tracking-wider text-[#8B0000] border-b border-[#bbb] pb-1 mb-2">{title}</h2>
      {children}
    </section>
  )
}

/** A label with its value, or a line to write on. */
function Field({ label, value, wide }: { label: string; value?: ReactNode; wide?: boolean }) {
  return (
    <div className={wide ? 'col-span-2' : ''}>
      <dt className="text-[10px] text-[#555]">{label}</dt>
      <dd className="min-h-[24px] text-[13px] text-[#111] border-b border-dotted border-[#999] pb-0.5 break-words">{value || '\u00a0'}</dd>
    </div>
  )
}

function Fields({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-x-8 gap-y-2.5">{children}</dl>
}

function Signatures({ left, right }: { left: string; right: string }) {
  return (
    <div className="mt-12 grid grid-cols-2 gap-16 break-inside-avoid">
      {[left, right].map((who) => <p key={who} className="border-t border-[#111] pt-1 text-[11px] text-[#333]">{who}</p>)}
    </div>
  )
}

function Stay({ booking: b, room }: { booking: Booking; room?: Room }) {
  return (
    <Section title={tr('Stay')}>
      <Fields>
        <Field label={tr('Check-in')} value={fmtDay(b.start_date, LONG)} />
        <Field label={tr('Check-out')} value={fmtDay(b.end_date, LONG)} />
        <Field label={tr('Room')} value={room ? `${room.room_number} (${roomTypeLabel(room.type)})` : `#${b.room_id}`} />
        <Field label={tr('Nights')} value={nightsOf(b)} />
      </Fields>
    </Section>
  )
}

function RegistrationCard({ booking: b, room, nationality }: { booking: Booking; room?: Room; nationality?: string | null }) {
  return (
    <>
      <Section title={tr('Guest')}>
        <Fields>
          <Field label={tr('Full name')} value={b.guest_name} wide />
          <Field label={tr('Mobile number')} value={ltr(b.guest_phone)} />
          <Field label={tr('Email')} value={b.guest_email} />
          <Field label={tr('Nationality')} value={nationality} />
          <Field label={tr('Date of birth')} />
          {/* Never printed in full: the desk copies it from the document itself. */}
          <Field label={tr('National ID or passport number')} value={b.national_id_masked} />
          <Field label={tr('University ID')} value={b.university_id} />
          <Field label={tr('Home address')} wide />
          <Field label={tr('Other people in the room')} wide />
        </Fields>
      </Section>
      <Stay booking={b} room={room} />
      <p className="mt-6 text-[12px] text-[#333]">{tr('I confirm that these details are correct.')}</p>
      <Signatures left={tr('Guest signature and date')} right={tr('Received by (front desk)')} />
    </>
  )
}

function Confirmation({ booking: b, room }: { booking: Booking; room?: Room }) {
  const waiting = b.status === 'pending'
  return (
    <>
      <p className="mt-6 text-[13px] leading-relaxed">
        {tr('Dear {0},', b.guest_name)}<br />
        {waiting
          ? tr('We have received your booking request. It is not confirmed yet: the housing office will contact you.')
          : tr('Your booking at the E-JUST Guest House is confirmed. Please bring this page and your ID or passport when you arrive.')}
      </p>
      <Section title={tr('Booking')}>
        <Fields>
          <Field label={tr('Booking number')} value={`#${b.id}`} />
          <Field label={tr('Status')} value={BOOKING_STATUS_LABEL[b.status]} />
        </Fields>
      </Section>
      <Stay booking={b} room={room} />
      {b.total_price != null && (
        <Section title={tr('Price')}>
          <Fields>
            <Field label={tr('Room, whole stay')} value={egp(b.total_price)} />
            <Field label={tr('Payment')} value={tr('At reception')} />
          </Fields>
        </Section>
      )}
    </>
  )
}

const TD = 'py-1.5 border-b border-[#ddd] text-[12px] align-top'

function Receipt({ booking: b, room }: { booking: Booking; room?: Room }) {
  const { data: f, error } = useFolio(b.id)
  if (error) return <p role="alert" className="mt-6 text-[13px]">{getErrorMessage(error, tr('Could not load the folio.'))}</p>
  if (!f) return <p className="mt-6 text-[13px]" data-testid="print-loading">{tr('Loading…')}</p>
  const row = (key: string, what: ReactNode, amount: number, strong = false) => (
    <tr key={key} className={strong ? 'font-bold' : ''}>
      <td className={TD}>{what}</td><td className={`${TD} text-end tabular-nums whitespace-nowrap`}>{egp(amount)}</td>
    </tr>
  )
  return (
    <>
      <Section title={tr('Guest')}>
        <Fields>
          <Field label={tr('Name')} value={b.guest_name} />
          <Field label={tr('Booking number')} value={`#${b.id}`} />
        </Fields>
      </Section>
      <Stay booking={b} room={room} />
      <Section title={tr('Charges')}>
        <table className="w-full"><tbody>
          {row('room', tr('Room, {0} night{1}', f.nights, f.nights === 1 ? '' : 's'), f.room_charge)}
          {f.charges.filter((c) => !c.voided_at).map((c) => row(`c${c.id}`, c.description, c.amount))}
          {row('total', tr('Total'), f.total_charges, true)}
        </tbody></table>
      </Section>
      <Section title={tr('Payments')}>
        {f.payments.length === 0 ? <p className="text-[12px]">{tr('No payment recorded.')}</p> : (
          <table className="w-full"><tbody>
            {f.payments.map((p) => row(`p${p.id}`, (
              <>{tr('{0} no. {1}, {2}', p.kind === 'refund' ? tr('Refund') : tr('Payment'), p.id, PAYMENT_METHOD_LABEL[p.method])}
                <span className="text-[#555]"> · {fmtWhen(p.created_at)}{p.reference && tr(' · ref {0}', p.reference)}</span></>
            ), p.kind === 'refund' ? -p.amount : p.amount))}
          </tbody></table>
        )}
        <p className="mt-3 flex justify-between text-[14px] font-bold" data-testid="print-balance">
          <span>{f.balance > 0 ? tr('Still owed') : f.balance < 0 ? tr('To give back to the guest') : tr('Paid in full')}</span>
          <span className="tabular-nums">{egp(Math.abs(f.balance))}</span>
        </p>
      </Section>
      <Signatures left={tr('Guest signature')} right={tr('Received by (front desk)')} />
    </>
  )
}

/** /admin/print/registration|confirmation|receipt/:id, opened in its own tab. */
export default function Print() {
  const { kind = '', id = '' } = useParams()
  const { me, can } = useAuth()
  const { data: rooms } = useAdminRooms()
  const { data, error } = useQuery({
    queryKey: ['admin', 'bookings', 'print', id],
    queryFn: async () => {
      const booking = (await adminApi.getBooking(Number(id))).data
      const guest = booking.guest_id ? (await adminApi.getGuest(booking.guest_id)).data : null
      return { booking, nationality: guest?.nationality }
    },
    enabled: can('guests.view'),
  })

  const booking = data?.booking
  const kinds = booking ? printables(booking.status, can) : []
  const mine = kinds.find((k) => k === kind)
  const problem = !can('guests.view') ? tr('Your role doesn\'t have access to this page.')
    : error ? getErrorMessage(error, tr('Could not load this booking.'))
    : booking && !mine ? tr('This paper is not available for this booking.') : null
  if (problem) return <p role="alert" className="p-10 text-sm bg-[#fff] text-[#111] min-h-screen">{problem}</p>
  if (!booking || !rooms || !mine) return <p className="p-10 text-sm bg-[#fff] text-[#111] min-h-screen" data-testid="print-loading">{tr('Loading…')}</p>

  const room = rooms.find((r) => r.id === booking.room_id)
  document.title = `${PRINT_LABEL[mine]} #${booking.id}`

  return (
    <div className="min-h-screen bg-[#e5e5ea] print:bg-[#fff] py-8 print:py-0">
      <div className="print:hidden max-w-[210mm] mx-auto mb-4 flex justify-end px-4">
        <button type="button" onClick={() => window.print()}
          className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-[#B30000] hover:bg-[#8B0000] text-[#fff]">{tr('Print or save as PDF')}</button>
      </div>
      <article className="max-w-[210mm] min-h-[270mm] print:min-h-0 mx-auto p-[14mm] print:p-0 bg-[#fff] text-[#111] shadow-xl print:shadow-none">
        <header className="flex items-center justify-between gap-6 border-b-2 border-[#8B0000] pb-3">
          <div className="flex items-center gap-4">
            <img src="/ejust_logo.png" alt="" className="w-16 h-16 object-contain brightness-[0.25]" />
            <div>
              <p className="text-[16px] font-bold">{tr('E-JUST Guest House')}</p>
              <p className="text-[10px] text-[#555]">{tr('Egypt-Japan University of Science and Technology')}</p>
              <p className="text-[10px] text-[#555]">{ADDRESS}</p>
            </div>
          </div>
          <div className="text-end">
            <h1 className="text-[18px] font-bold">{PRINT_LABEL[mine]}</h1>
            <p className="text-[11px] text-[#555]">{tr('Booking #{0}', booking.id)}</p>
          </div>
        </header>
        {mine === 'registration' && <RegistrationCard booking={booking} room={room} nationality={data?.nationality} />}
        {mine === 'confirmation' && <Confirmation booking={booking} room={room} />}
        {mine === 'receipt' && <Receipt booking={booking} room={room} />}
        <footer className="mt-10 text-[10px] text-[#777]">{tr('Printed {0} by {1}', fmtWhen(new Date().toISOString()), me.full_name || me.email)}</footer>
      </article>
    </div>
  )
}
