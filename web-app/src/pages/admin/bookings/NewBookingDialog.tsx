import { useMemo, useState } from 'react'
import DatePicker from '../../../components/DatePicker'
import PhoneInput from '../../../components/PhoneInput'
import { useCreateManualBooking } from '../../../hooks/useAdminApi'
import { useUnavailableRooms } from '../../../hooks/useAdminApi'
import { getErrorMessage } from '../../../lib/apiClient'
import type { ManualBookingCreate, Room } from '../../../types/admin'
import { Button, ErrorState, Field, inputClass, Modal } from '../../../components/ui'
import RoomPicker from './RoomPicker'
import { tr } from '../../../lib/i18n'

const EMPTY: ManualBookingCreate = { guest_name: '', guest_email: '', guest_phone: '', university_id: '', national_id: '', room_id: 0, start_date: '', end_date: '' }
type Errors = Partial<Record<keyof ManualBookingCreate, string>>

/** A booking made by staff for a guest. */
export default function NewBookingDialog({ rooms, onClose }: { rooms: Room[]; onClose: () => void }) {
  const create = useCreateManualBooking()
  const [form, setForm] = useState(EMPTY)
  const [errors, setErrors] = useState<Errors>({})
  const put = (change: Partial<ManualBookingCreate>) => setForm((f) => ({ ...f, ...change }))
  const { data: unavailable } = useUnavailableRooms(form.start_date, form.end_date)
  const unavailableIds = useMemo(() => new Set(unavailable), [unavailable])

  function submit(evt: React.FormEvent) {
    evt.preventDefault()
    const e: Errors = {}
    if (!form.guest_name.trim()) e.guest_name = tr('Guest name is required')
    if (!form.room_id) e.room_id = tr('Pick a room')
    if (!form.start_date) e.start_date = tr('Check-in date is required')
    if (!form.end_date) e.end_date = tr('Check-out date is required')
    else if (form.start_date && form.end_date <= form.start_date) e.end_date = tr('Check-out must be after check-in')
    setErrors(e)
    if (Object.keys(e).length === 0) create.mutate(form, { onSuccess: onClose })
  }

  return (
    <Modal title={tr('New Manual Booking')} sub={tr('Create a booking on behalf of a guest')} onClose={onClose} footer={<>
      <Button className="flex-1" onClick={onClose}>{tr('Cancel')}</Button>
      <Button look="primary" className="flex-1" type="submit" form="new-booking" disabled={create.isPending}>
        {create.isPending ? tr('Saving…') : tr('Create Booking')}
      </Button>
    </>}>
      <form id="new-booking" onSubmit={submit} className="space-y-5">
        <Field label={tr('Guest Name')} error={errors.guest_name}>
          <input autoFocus type="text" aria-label={tr('Guest Name')} value={form.guest_name} maxLength={255} onChange={(e) => put({ guest_name: e.target.value })} placeholder={tr('e.g. John Doe')} className={inputClass} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label={tr('Email')}>
            <input type="email" aria-label={tr('Email')} value={form.guest_email} onChange={(e) => put({ guest_email: e.target.value })} placeholder="guest@example.com" className={inputClass} />
          </Field>
          <Field label={tr('Mobile Number')}>
            <PhoneInput value={form.guest_phone ?? ''} onChange={(guest_phone) => put({ guest_phone })} />
          </Field>
          <Field label={tr('University ID')}>
            <input type="text" aria-label={tr('University ID')} value={form.university_id} maxLength={50} onChange={(e) => put({ university_id: e.target.value })} placeholder={tr('Optional')} className={inputClass} />
          </Field>
          <Field label={tr('National ID')}>
            <input type="text" aria-label={tr('National ID')} value={form.national_id} maxLength={50} autoComplete="off" onChange={(e) => put({ national_id: e.target.value })} placeholder={tr('Optional')} className={inputClass} />
          </Field>
        </div>
        <Field label={tr('Room')} error={errors.room_id}>
          <RoomPicker rooms={rooms} value={form.room_id} onChange={(room_id) => put({ room_id })} unavailableIds={unavailableIds} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={tr('Check-in')} error={errors.start_date}>
            <DatePicker value={form.start_date} onChange={(start_date) => put({ start_date })} placeholder={tr('Check-in date')} />
          </Field>
          <Field label={tr('Check-out')} error={errors.end_date}>
            <DatePicker value={form.end_date} onChange={(end_date) => put({ end_date })} placeholder={tr('Check-out date')} min={form.start_date || undefined} />
          </Field>
        </div>
        {create.isError && <ErrorState>{getErrorMessage(create.error, tr('Failed to create booking. Please try again.'))}</ErrorState>}
      </form>
    </Modal>
  )
}
