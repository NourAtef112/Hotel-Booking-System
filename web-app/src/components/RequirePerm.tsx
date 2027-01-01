import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { landingPath } from '../lib/permissions'
import type { Perm } from '../types/staff'
import { tr } from '../lib/i18n'

/** Shows `children` only to roles holding every perm; others get a short explanation. */
export default function RequirePerm({ perms, children }: { perms: Perm[]; children: ReactNode }) {
  const { me, can } = useAuth()
  if (perms.every(can)) return <>{children}</>
  return (
    <div className="flex flex-col items-center justify-center py-24 glass rounded-2xl gap-3" role="alert">
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" className="text-white/15">
        <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0110 0v4" />
      </svg>
      <p className="text-sm text-white/40">{tr('Your role doesn\'t have access to this page.')}</p>
      <Link to={landingPath(me)} className="text-xs text-primary/70 hover:text-primary transition-colors">
        {tr('Go to your start page')}
      </Link>
    </div>
  )
}
