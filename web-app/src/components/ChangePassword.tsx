import { FormEvent, useId, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { adminApi, getErrorMessage } from '../lib/apiClient'
import { tr } from '../lib/i18n'
import { Button, inputClass, Modal } from './ui'

/** The signed-in person changes their own password. */
export default function ChangePassword({ email, onClose }: { email: string; onClose: () => void }) {
  const form = useId()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [show, setShow] = useState(false)
  const [differ, setDiffer] = useState(false)
  const save = useMutation({ mutationFn: () => adminApi.changeMyPassword(current, next) })

  function submit(e: FormEvent) {
    e.preventDefault()
    setDiffer(next !== again)
    if (next === again) save.mutate()
    else save.reset()
  }

  if (save.isSuccess) {
    return (
      <Modal title={tr('Change password')} onClose={onClose} footer={<Button look="primary" className="flex-1" onClick={onClose}>{tr('Done')}</Button>}>
        <p role="status" className="text-sm text-emerald-300">{tr('Your password is changed. Use the new one the next time you sign in.')}</p>
      </Modal>
    )
  }

  const field = (label: string, value: string, set: (v: string) => void, autoComplete: string, hint?: string) => (
    <label className="block">
      <span className="block text-xs font-medium text-white/50 uppercase tracking-wider mb-2">{label}</span>
      <input className={inputClass} type={show ? 'text' : 'password'} dir="ltr" required value={value} autoComplete={autoComplete}
        minLength={autoComplete === 'new-password' ? 8 : undefined} maxLength={128} onChange={(e) => set(e.target.value)} />
      {hint && <span className="block mt-1.5 text-xs text-white/40">{hint}</span>}
    </label>
  )

  return (
    <Modal title={tr('Change password')} onClose={onClose} footer={<>
      <Button className="flex-1" onClick={onClose}>{tr('Cancel')}</Button>
      <Button look="primary" className="flex-1" type="submit" form={form} disabled={save.isPending}>
        {save.isPending ? tr('Saving…') : tr('Change password')}
      </Button>
    </>}>
      <form id={form} onSubmit={submit} className="space-y-4">
        {/* Tells a password manager which account this is. */}
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        {field(tr('Current password'), current, setCurrent, 'current-password')}
        {field(tr('New password'), next, setNext, 'new-password', tr('At least 8 characters'))}
        {field(tr('New password again'), again, setAgain, 'new-password')}
        <label className="flex items-center gap-2 text-sm text-white/60 cursor-pointer w-fit">
          <input type="checkbox" className="accent-primary" checked={show} onChange={(e) => setShow(e.target.checked)} />
          {tr('Show the passwords')}
        </label>
        {(differ || save.isError) && (
          <p role="alert" className="text-sm text-red-400">
            {differ ? tr('The two new passwords are not the same.') : getErrorMessage(save.error)}
          </p>
        )}
      </form>
    </Modal>
  )
}
