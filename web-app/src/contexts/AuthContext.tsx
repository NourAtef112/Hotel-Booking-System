import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { adminApi } from '../lib/apiClient'
import { endSession } from '../lib/auth'
import { hasPerm, isStaff } from '../lib/permissions'
import type { Me, Perm } from '../types/staff'
import { tr } from '../lib/i18n'

interface AuthValue {
  me: Me
  can: (perm: Perm) => boolean
}

const AuthContext = createContext<AuthValue | null>(null)

export const ME_KEY = ['auth', 'me'] as const

/**
 * Loads the signed-in staff member (role + permissions) once, and re-checks
 * every few minutes so a role change or deactivation reaches an open tab.
 * The UI uses it only to hide what the role can't do; the server enforces it.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { data: me, isError } = useQuery({
    queryKey: ME_KEY,
    queryFn: () => adminApi.getMe().then((r) => r.data),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: true,
    retry: 1,
  })

  const notStaff = !!me && !isStaff(me)
  useEffect(() => {
    if (notStaff) endSession('not_staff')
  }, [notStaff])

  if (!me || notStaff) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#080808]">
        {isError ? (
          <div className="text-center space-y-3">
            <p className="text-sm text-white/50">{tr('Could not load your account.')}</p>
            <button onClick={() => window.location.reload()} className="text-xs text-primary/80 hover:text-primary">
              {tr('Try again')}
            </button>
          </div>
        ) : (
          <div className="w-6 h-6 rounded-full border-2 border-white/10 border-t-primary animate-spin" aria-label={tr('Loading')} />
        )}
      </div>
    )
  }

  return <AuthContext.Provider value={{ me, can: (p) => hasPerm(me, p) }}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

export function useCan(perm: Perm): boolean {
  return useAuth().can(perm)
}
