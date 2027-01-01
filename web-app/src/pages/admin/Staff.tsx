import { FormEvent, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import CustomSelect from '../../components/CustomSelect'
import { useAuth } from '../../contexts/AuthContext'
import { useNotifications } from '../../contexts/NotificationContext'
import { adminApi, getErrorMessage } from '../../lib/apiClient'
import { ROLE_DESCRIPTION, ROLE_LABEL, STAFF_ROLES } from '../../lib/permissions'
import type { StaffMember, StaffRole } from '../../types/staff'
import { tr } from '../../lib/i18n'

const STAFF_KEY = ['admin', 'staff'] as const

const roleOptions = (roles: readonly StaffRole[]) => roles.map((r) => ({ value: r, label: ROLE_LABEL[r] }))
const inputCls =
  'w-full bg-white/[0.04] border border-white/[0.08] rounded-xl px-4 py-2.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-primary/50 focus:bg-white/[0.06] transition-all'

// ─── One-time password panel ──────────────────────────────────────────────────

function PasswordNotice({ who, password, onDone }: { who: string; password: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="glass rounded-2xl p-5 border border-amber-500/20 space-y-3" role="status">
      <p className="text-sm text-white">
        {tr('Temporary password for')}{' '}<span className="font-semibold">{who}</span>
      </p>
      <div className="flex items-center gap-2">
        <code className="flex-1 px-3 py-2 rounded-lg bg-white/[0.05] border border-white/[0.08] text-amber-300 font-mono text-sm" data-testid="temp-password">
          {password}
        </code>
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(password).then(() => setCopied(true))}
          className="px-3 py-2 rounded-lg text-xs text-white/60 bg-white/[0.05] hover:bg-white/[0.10] transition-all"
        >
          {copied ? tr('Copied') : tr('Copy')}
        </button>
      </div>
      <p className="text-[11px] text-white/35">
        {tr('It is shown only once. Give it to them in person; they should change it after signing in.')}
      </p>
      <button type="button" onClick={onDone} className="text-xs text-primary/80 hover:text-primary">{tr('Done')}</button>
    </div>
  )
}

// ─── Add staff form ───────────────────────────────────────────────────────────

function AddStaff({ roles, onCreated, onCancel }: {
  roles: StaffRole[]
  onCreated: (m: StaffMember, password: string | null) => void
  onCancel: () => void
}) {
  const qc = useQueryClient()
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<StaffRole>('front_desk')
  const create = useMutation({
    mutationFn: () => adminApi.createStaff({ full_name: fullName.trim(), email: email.trim(), role }).then((r) => r.data),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: STAFF_KEY })
      onCreated(data.member, data.temporary_password)
    },
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate()
  }

  return (
    <form onSubmit={submit} className="glass rounded-2xl p-5 space-y-4" aria-label={tr('Add staff member')}>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <input className={inputCls} placeholder={tr('Full name')} value={fullName} required maxLength={255}
          onChange={(e) => setFullName(e.target.value)} aria-label={tr('Full name')} />
        <input className={inputCls} placeholder="name@ejust.edu.eg" type="email" value={email} required
          onChange={(e) => setEmail(e.target.value)} aria-label={tr('Email')} />
        <CustomSelect value={role} onChange={(v) => setRole(v as StaffRole)} options={roleOptions(roles)} ariaLabel={tr('Role')} />
      </div>
      <p className="text-[11px] text-white/35">{ROLE_DESCRIPTION[role]}</p>
      {create.isError && (
        <p className="text-xs text-red-400" role="alert">{getErrorMessage(create.error, tr('Could not add this account.'))}</p>
      )}
      <div className="flex gap-2 justify-end">
        <button type="button" onClick={onCancel}
          className="px-4 py-2 rounded-xl text-sm text-white/50 bg-white/[0.04] hover:bg-white/[0.07] transition-all">
          {tr('Cancel')}
        </button>
        <button type="submit" disabled={create.isPending}
          className="px-4 py-2 rounded-xl text-sm font-medium bg-primary hover:bg-primary-dark text-white disabled:opacity-50 transition-all">
          {create.isPending ? tr('Adding…') : tr('Add account')}
        </button>
      </div>
    </form>
  )
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function Staff() {
  const { me } = useAuth()
  const qc = useQueryClient()
  const { showError } = useNotifications()
  const { data: staff = [], isLoading, isError, error } = useQuery({
    queryKey: STAFF_KEY,
    queryFn: () => adminApi.getStaff().then((r) => r.data),
  })
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<{ who: string; password: string } | null>(null)

  const isAdmin = me.role === 'admin'
  const assignable = STAFF_ROLES.filter((r) => r !== 'admin' || isAdmin)
  const onError = (err: unknown) => showError(tr('Staff change failed'), getErrorMessage(err))
  const refresh = () => qc.invalidateQueries({ queryKey: STAFF_KEY })

  const changeRole = useMutation({
    mutationFn: ({ id, role }: { id: number; role: StaffRole }) => adminApi.updateStaff(id, { role }),
    onSuccess: refresh, onError,
  })
  const setActive = useMutation({
    mutationFn: ({ id, active }: { id: number; active: boolean }) => adminApi.setStaffActive(id, active),
    onSuccess: refresh, onError,
  })
  const resetPassword = useMutation({
    mutationFn: (m: StaffMember) => adminApi.resetStaffPassword(m.id).then((r) => ({ who: m.full_name, password: r.data.temporary_password })),
    onSuccess: setNotice, onError,
  })

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-white/30 font-medium mb-1">{tr('Management')}</p>
          <h1 className="text-2xl font-semibold text-white tracking-tight">{tr('Staff')}</h1>
        </div>
        {!adding && (
          <button onClick={() => { setAdding(true); setNotice(null) }}
            className="flex items-center gap-2 px-4 py-2.5 bg-primary hover:bg-primary-dark text-white text-sm font-medium rounded-xl transition-all shadow-glow-sm hover:shadow-glow-red">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 5v14M5 12h14" /></svg>
            {tr('Add Staff')}
          </button>
        )}
      </div>

      {adding && (
        <AddStaff
          roles={assignable}
          onCancel={() => setAdding(false)}
          onCreated={(m, password) => {
            setAdding(false)
            if (password) setNotice({ who: m.full_name, password })
          }}
        />
      )}
      {notice && <PasswordNotice who={notice.who} password={notice.password} onDone={() => setNotice(null)} />}

      {isLoading ? (
        <div className="glass rounded-2xl h-48 animate-pulse" />
      ) : isError ? (
        <p className="text-sm text-red-400" role="alert">{getErrorMessage(error, tr('Could not load staff.'))}</p>
      ) : (
        <div className="glass rounded-2xl overflow-hidden">
          <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="text-start text-[10px] uppercase tracking-widest text-white/30 border-b border-white/[0.06]">
                <th className="px-5 py-3 font-medium">{tr('Name')}</th>
                <th className="px-5 py-3 font-medium">{tr('Role')}</th>
                <th className="px-5 py-3 font-medium">{tr('Status')}</th>
                <th className="px-5 py-3 font-medium text-end">{tr('Actions')}</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((m) => {
                const self = m.id === me.id
                const locked = m.role === 'admin' && !isAdmin // only admins change admin accounts
                return (
                  <tr key={m.id} className={`border-b border-white/[0.04] ${m.is_active ? '' : 'opacity-50'}`} data-testid={`staff-${m.email}`}>
                    <td className="px-5 py-3">
                      <p className="text-white font-medium">{m.full_name}{self && <span className="ms-2 text-[10px] text-white/30">{tr('(you)')}</span>}</p>
                      <p className="text-[11px] text-white/35">{m.email}</p>
                    </td>
                    <td className="px-5 py-3">
                      <CustomSelect
                        size="sm"
                        className="w-36"
                        value={m.role}
                        disabled={self || locked || changeRole.isPending}
                        ariaLabel={tr('Role for {0}', m.full_name)}
                        title={self ? tr('You can\'t change your own role') : locked ? tr('Only an admin can change admin accounts') : ROLE_DESCRIPTION[m.role]}
                        onChange={(v) => changeRole.mutate({ id: m.id, role: v as StaffRole })}
                        options={roleOptions(locked ? [m.role] : assignable)}
                      />
                    </td>
                    <td className="px-5 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        m.is_active
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : 'bg-white/[0.04] text-white/40 border-white/[0.08]'
                      }`}>
                        {m.is_active ? tr('Active') : tr('Deactivated')}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1.5">
                        <button
                          disabled={locked || resetPassword.isPending}
                          onClick={() => resetPassword.mutate(m)}
                          className="px-3 py-1.5 rounded-lg text-[11px] font-medium text-white/50 bg-white/[0.05] border border-white/[0.08] hover:bg-white/[0.10] disabled:opacity-30 transition-all"
                        >
                          {tr('Reset password')}
                        </button>
                        <button
                          disabled={self || locked || setActive.isPending}
                          onClick={() => setActive.mutate({ id: m.id, active: !m.is_active })}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-medium border disabled:opacity-30 transition-all ${
                            m.is_active
                              ? 'text-red-400 bg-red-500/[0.08] border-red-500/[0.15] hover:bg-red-500/20'
                              : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20 hover:bg-emerald-500/20'
                          }`}
                        >
                          {m.is_active ? tr('Deactivate') : tr('Activate')}
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table></div>
        </div>
      )}

      <div className="glass rounded-2xl p-5">
        <p className="text-[10px] uppercase tracking-widest text-white/30 font-medium mb-3">{tr('What each role can do')}</p>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2">
          {STAFF_ROLES.map((r) => (
            <div key={r} className="flex gap-2 text-xs">
              <dt className="w-28 shrink-0 text-white/70 font-medium">{ROLE_LABEL[r]}</dt>
              <dd className="text-white/40">{ROLE_DESCRIPTION[r]}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
