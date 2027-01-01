import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import DatePicker from '../../../components/DatePicker'
import PhoneInput from '../../../components/PhoneInput'
import { useFrontDeskAction, useUpdateBooking } from '../../../hooks/useAdminApi'
import { asksFirst, getErrorMessage } from '../../../lib/apiClient'
import { useCan } from '../../../contexts/AuthContext'
import FolioPanel from '../../../components/FolioPanel'
import GuestMessages from '../../../components/GuestMessages'
import GuestFlags from '../../../components/GuestFlags'
import PrintLinks from '../../../components/PrintLinks'
import HistoryList from '../../../components/HistoryList'
import {
  BOOKING_STATUS_CONFIG as STATUS_CONFIG, bookingActions, frontDeskActions, guestLink, roomTypeColor,
  roomTypeText, roomTypeLabel,
} from '../../../lib/constants'
import type { Booking, BookingStatus, BookingUpdate, FrontDeskAction, Room } from '../../../types/admin'
import { calcNights, fmtEGP, initials } from '../../../lib/format'
import { useDialog } from '../../../hooks/useDialog'
import { inputClass } from '../../../components/ui'
import StatusFlowBar from './StatusFlowBar'
import { tr } from '../../../lib/i18n'

// ─── Booking Detail Modal ─────────────────────────────────────────────────────

export default function BookingDialog({
  booking,
  rooms,
  isOpen,
  onClose,
  onStatusChange,
  onSaved,
  isStatusUpdating,
}: {
  booking: Booking | null
  rooms: Room[]
  isOpen: boolean
  onClose: () => void
  onStatusChange: (id: number, status: BookingStatus) => void
  onSaved: (updated: Booking) => void
  isStatusUpdating: boolean
}) {
  const updateBooking = useUpdateBooking()
  const frontDesk = useFrontDeskAction()
  const canEdit = useCan('bookings.edit')
  const canStatus = useCan('bookings.status')
  const canAudit = useCan('audit.view')
  const canFolio = useCan('payments.view')
  const canGuests = useCan('guests.view')

  const panel = useDialog<HTMLDivElement>(isOpen, onClose)

  const [form, setForm] = useState<BookingUpdate>({})
  const [saveError, setSaveError] = useState<string | null>(null)
  // The server asked "anyway?": a room that isn't clean, or a guest who still owes money.
  const [question, setQuestion] = useState<{ action: FrontDeskAction; text: string } | null>(null)
  // `visible` lags one rAF behind `isOpen` so the CSS transition always plays from the hidden state
  const [visible, setVisible] = useState(false)
  // keep last non-null booking alive so content doesn't vanish during the close animation
  const [staleBooking, setStaleBooking] = useState<Booking | null>(null)

  useEffect(() => {
    if (booking) setStaleBooking(booking)
  }, [booking])

  useEffect(() => {
    if (isOpen) {
      const raf = requestAnimationFrame(() => setVisible(true))
      return () => cancelAnimationFrame(raf)
    } else {
      setVisible(false)
      const t = setTimeout(() => setStaleBooking(null), 320)
      return () => clearTimeout(t)
    }
  }, [isOpen])

  const b = booking ?? staleBooking

  // Re-sync form when the displayed booking changes
  useEffect(() => {
    if (b) {
      setForm({ guest_name: b.guest_name, guest_email: b.guest_email ?? '', guest_phone: b.guest_phone ?? '', university_id: b.university_id ?? '', national_id: '', start_date: b.start_date, end_date: b.end_date })
      setSaveError(null)
      setQuestion(null)
    }
  }, [b?.id])

  // Fully unmount only once closed and animation complete
  if (!isOpen && !visible && !staleBooking) return null
  if (!b) return null

  const guestName  = form.guest_name  ?? b.guest_name
  const guestEmail = form.guest_email ?? (b.guest_email ?? '')
  const guestPhone = form.guest_phone ?? (b.guest_phone ?? '')
  const universityId = form.university_id ?? (b.university_id ?? '')
  const nationalId = form.national_id ?? '' // never prefilled: blank keeps the stored number
  const startDate  = form.start_date  ?? b.start_date
  const endDate    = form.end_date    ?? b.end_date

  const isDirty =
    guestName  !== b.guest_name ||
    guestEmail !== (b.guest_email ?? '') ||
    guestPhone !== (b.guest_phone ?? '') ||
    universityId !== (b.university_id ?? '') ||
    nationalId.trim() !== '' ||
    startDate  !== b.start_date ||
    endDate    !== b.end_date

  const datesChanged = startDate !== b.start_date || endDate !== b.end_date
  const nights = calcNights(startDate, endDate)
  const datesInvalid = datesChanged && nights === 0

  const room = rooms.find((r) => r.id === b.room_id)
  // Changing dates keeps the nightly rate the booking was made at (as the server does).
  const bookedNights = calcNights(b.start_date, b.end_date)
  const rate = b.total_price != null && bookedNights > 0 ? b.total_price / bookedNights : null
  const cost = rate !== null && nights > 0 ? nights * rate : null
  const transitions = canStatus ? bookingActions(b.status) : []
  const deskActions = canStatus ? frontDeskActions(b.status) : []
  const st = STATUS_CONFIG[b.status]

  /** Checking out early moves the departure, so the dates in the form follow. */
  function deskDone(updated: Booking) {
    setQuestion(null)
    setForm((f) => ({ ...f, start_date: updated.start_date, end_date: updated.end_date }))
    onSaved(updated)
  }

  function handleSave() {
    if (!b) return
    setSaveError(null)
    const payload: BookingUpdate = {}
    if (guestName  !== b.guest_name)          payload.guest_name  = guestName
    if (guestEmail !== (b.guest_email ?? ''))  payload.guest_email = guestEmail
    if (guestPhone !== (b.guest_phone ?? ''))  payload.guest_phone = guestPhone
    if (universityId !== (b.university_id ?? '')) payload.university_id = universityId
    if (nationalId.trim() !== '')              payload.national_id = nationalId.trim()
    if (startDate  !== b.start_date)           payload.start_date  = startDate
    if (endDate    !== b.end_date)             payload.end_date    = endDate
    updateBooking.mutate(
      { id: b.id, data: payload },
      {
        onSuccess: (updated) => {
          onSaved(updated)
          onClose()
        },
        onError: (err: unknown) => {
          setSaveError(getErrorMessage(err, tr('Failed to save changes. Please try again.')))
        },
      },
    )
  }


  return (
    <>
      {/* Backdrop */}
      <div
        className={`fixed inset-0 z-40 bg-black/55 backdrop-blur-sm transition-opacity duration-300 ${
          visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        onClick={onClose}
      />

      {/* Centered modal */}
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 pointer-events-none">
        <div
          ref={panel}
          role="dialog"
          aria-modal="true"
          aria-label={booking ? tr('Booking #{0}', booking.id) : tr('Booking details')}
          aria-hidden={!isOpen}
          className={`relative focus:outline-none w-full max-w-xl glass-strong rounded-2xl pointer-events-auto flex flex-col
            transform transition-all duration-300 ease-out
            ${visible ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-95 translate-y-4'}`}
          style={{ boxShadow: '0 32px 80px rgba(0,0,0,0.7), 0 0 0 1px rgba(255,255,255,0.07)', maxHeight: '90vh' }}
          onClick={(e) => e.stopPropagation()}
        >
          {/* ── Header ── */}
          <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-white/[0.06] shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-primary/15 border border-primary/25 flex items-center justify-center text-primary font-bold text-sm shrink-0">
                {initials(b.guest_name)}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-white">{tr('Booking #{0}', b.id)}</h2>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.className}`}>
                    <span className="w-1 h-1 rounded-full bg-current" />
                    {st.label}
                  </span>
                </div>
                <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/35 mt-0.5">
                  {canGuests && b.guest_id ? (
                    <Link to={guestLink(b.guest_id, b.guest_email, b.guest_phone, b.guest_name)} title={tr('Open the guest\'s profile')}
                      className="underline underline-offset-2 decoration-white/20 hover:text-white">{b.guest_name}</Link>
                  ) : b.guest_name}
                  <GuestFlags flags={b.guest_flags} />
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              aria-label={tr('Close')}
              className="w-8 h-8 rounded-xl bg-white/[0.05] hover:bg-white/[0.09] flex items-center justify-center text-white/40 hover:text-white transition-all shrink-0"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* ── Status Flow ── */}
          <div className="px-6 py-4 border-b border-white/[0.06] shrink-0">
            <StatusFlowBar status={b.status} />
          </div>

          {/* ── Scrollable body ── */}
          {/* The div scrolls, not the fieldset: a fieldset doesn't shrink, so it ran under the footer. */}
          <div className="flex-1 min-h-0 overflow-y-auto scroll-area-viewport" data-testid="booking-body">
          {b.guest_flags?.includes('do_not_rent') && (
            <p className="mx-6 mt-5 px-3.5 py-2.5 rounded-xl text-xs text-red-300 bg-red-500/10 border border-red-500/25" role="note">
              {tr('This guest is marked “do not rent”. A manager must remove that before this booking can be confirmed or checked in.')}
            </p>
          )}
          <fieldset disabled={!canEdit} className="px-6 py-5 space-y-5 min-w-0">

            {/* Guest details */}
            <div className="space-y-3">
              <div>
                <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Guest Name')}</p>
                <input
                  type="text"
                  value={guestName}
                  onChange={(e) => setForm((f) => ({ ...f, guest_name: e.target.value }))}
                  className={inputClass}
                  placeholder={tr('Guest name')}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Email')}</p>
                  <input
                    type="email"
                    value={guestEmail}
                    onChange={(e) => setForm((f) => ({ ...f, guest_email: e.target.value }))}
                    className={inputClass}
                    placeholder="guest@example.com"
                  />
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Mobile Number')}</p>
                  <PhoneInput
                    value={guestPhone}
                    onChange={(val) => setForm((f) => ({ ...f, guest_phone: val }))}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('University ID')}</p>
                  <input
                    type="text"
                    value={universityId}
                    maxLength={50}
                    onChange={(e) => setForm((f) => ({ ...f, university_id: e.target.value }))}
                    className={inputClass}
                    placeholder={tr('Optional')}
                    aria-label={tr('University ID')}
                  />
                </div>
                <div>
                  <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('National ID')}</p>
                  <input
                    type="text"
                    value={nationalId}
                    maxLength={50}
                    autoComplete="off"
                    onChange={(e) => setForm((f) => ({ ...f, national_id: e.target.value }))}
                    className={inputClass}
                    placeholder={b.national_id_masked ? tr('{0} · type to replace', b.national_id_masked) : tr('Optional')}
                    aria-label={tr('National ID')}
                  />
                </div>
              </div>
              {b.guest_id != null && (
                <p className="text-[11px] text-white/30">
                  {tr('Guest details are shared by all of this guest\'s bookings.')}
                </p>
              )}
            </div>

            {/* Room info (read-only display) */}
            <div>
              <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Room')}</p>
              {room ? (
                <div className="flex items-center gap-3 p-3.5 bg-white/[0.04] rounded-xl border border-white/[0.06]">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: `${roomTypeColor(room.type)}18` }}
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
                      style={{ color: roomTypeText(room.type) }}>
                      <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
                      <polyline points="9 22 9 12 15 12 15 22" />
                    </svg>
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-white">{tr('Room {0}', room.room_number)}</p>
                    <p className="text-xs text-white/40 ">{tr('{0} · {1} / night', roomTypeLabel(room.type), fmtEGP(room.price_per_night))}</p>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 bg-white/[0.04] rounded-xl border border-white/[0.06]">
                  <p className="text-sm text-white/40">{tr('Room #{0}', b.room_id)}</p>
                </div>
              )}
            </div>

            {/* Stay period */}
            <div>
              <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Stay Period')}</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-[10px] text-white/30 mb-1.5">{tr('Check-in')}</p>
                  <DatePicker
                    value={startDate}
                    onChange={(val) => setForm((f) => ({ ...f, start_date: val }))}
                    placeholder={tr('Check-in')}
                  />
                </div>
                <div>
                  <p className="text-[10px] text-white/30 mb-1.5">{tr('Check-out')}</p>
                  <DatePicker
                    value={endDate}
                    onChange={(val) => setForm((f) => ({ ...f, end_date: val }))}
                    placeholder={tr('Check-out')}
                    min={startDate || undefined}
                  />
                </div>
              </div>

              {/* Live cost summary */}
              {nights > 0 && (
                <div className={`mt-3 flex items-center justify-between px-4 py-3 rounded-xl border transition-all ${
                  cost !== null
                    ? 'bg-emerald-500/[0.05] border-emerald-500/15'
                    : 'bg-white/[0.03] border-white/[0.06]'
                }`}>
                  <div className="flex items-center gap-2 text-xs text-white/40">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
                    </svg>
                    {tr('{0} night{1}{2}', nights, nights !== 1 ? 's' : '', rate !== null ? ` × ${fmtEGP(rate)}` : '')}
                  </div>
                  {cost !== null && (
                    <p className="text-base font-bold text-emerald-400">{fmtEGP(cost)}</p>
                  )}
                </div>
              )}

              {/* Date format hint when both are set */}
              {startDate && endDate && nights === 0 && (
                <p className="mt-2 text-xs text-red-400">{tr('Check-out must be after check-in')}</p>
              )}
            </div>

          </fieldset>
          <div className="px-6 pb-5 space-y-5">
            <PrintLinks booking={b} />
            {canGuests && (
              <div>
                <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Messages to the guest')}</p>
                <GuestMessages key={`${b.id}-${b.status}`} bookingId={b.id} />
              </div>
            )}
            {canFolio && (
              <div>
                <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('Folio')}</p>
                <FolioPanel key={b.id} bookingId={b.id} />
              </div>
            )}

            {canAudit && (
              <div>
                <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-2.5">{tr('History')}</p>
                <HistoryList entity="booking" entityId={b.id} />
              </div>
            )}
          </div>
          </div>

          {/* ── Footer ── */}
          <div className="px-6 py-4 border-t border-white/[0.06] shrink-0 space-y-3">
            {/* Front desk: check in / check out / no-show (the server checks dates and the room) */}
            {deskActions.length > 0 && (
              <div className="flex gap-2" data-testid="front-desk-actions">
                {deskActions.map(({ action, label, cls }) => (
                  <button
                    key={action}
                    disabled={frontDesk.isPending || isStatusUpdating}
                    onClick={() => {
                      setSaveError(null)
                      setQuestion(null)
                      frontDesk.mutate({ id: b.id, action }, {
                        onSuccess: deskDone,
                        onError: (err) => asksFirst(err)
                          ? setQuestion({ action, text: getErrorMessage(err) })
                          : setSaveError(getErrorMessage(err)),
                      })
                    }}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${cls}`}
                  >
                    {frontDesk.isPending && frontDesk.variables?.action === action ? '…' : label}
                  </button>
                ))}
              </div>
            )}

            {question && (
              <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300" role="alert">
                <span className="flex-1">{question.text}</span>
                <button
                  disabled={frontDesk.isPending}
                  className="px-3 py-1.5 rounded-lg font-semibold text-sky-300 bg-sky-500/10 border border-sky-500/25 hover:bg-sky-500/20"
                  onClick={() => frontDesk.mutate({ id: b.id, action: question.action, anyway: true }, {
                    onSuccess: deskDone,
                    onError: (err) => { setQuestion(null); setSaveError(getErrorMessage(err)) },
                  })}
                >
                  {question.action === 'check-out' ? tr('Check out anyway') : tr('Check in anyway')}
                </button>
                <button className="px-2 py-1.5 text-white/50" onClick={() => setQuestion(null)}>{tr('Not now')}</button>
              </div>
            )}

            {/* Status actions */}
            {transitions.length > 0 && (
              <div className="flex gap-2">
                {transitions.map(({ status, label, cls }) => (
                  <button
                    key={status}
                    disabled={isStatusUpdating}
                    onClick={() => onStatusChange(b.id, status)}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${cls}`}
                  >
                    {isStatusUpdating ? '…' : label}
                  </button>
                ))}
              </div>
            )}

            {/* Error message */}
            {saveError && (
              <div className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" />
                </svg>
                {saveError}
              </div>
            )}

            {/* Dates invalid warning */}
            {datesInvalid && (
              <p className="text-xs text-amber-400">{tr('Check-out must be after check-in before saving.')}</p>
            )}

            {/* Save / Close row */}
            <div className="flex gap-2">
              <button
                onClick={onClose}
                className="flex-1 py-2.5 text-sm font-medium text-white/60 bg-white/[0.04] hover:bg-white/[0.07] border border-white/[0.07] rounded-xl transition-all"
              >
                {tr('Close')}
              </button>
              <button
                disabled={!isDirty || updateBooking.isPending || datesInvalid}
                onClick={handleSave}
                className={`${canEdit ? 'flex-1' : 'hidden'} py-2.5 text-sm font-semibold rounded-xl transition-all
                  ${isDirty && !datesInvalid
                    ? 'bg-primary hover:bg-primary-dark text-white shadow-glow-sm'
                    : 'bg-white/[0.04] text-white/20 border border-white/[0.06] cursor-not-allowed'
                  } disabled:opacity-50`}
              >
                {updateBooking.isPending ? tr('Saving…') : isDirty ? tr('Save Changes') : tr('No Changes')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </>
  )
}

