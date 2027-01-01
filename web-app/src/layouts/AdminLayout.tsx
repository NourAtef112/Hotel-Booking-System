import { useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import ChangePassword from '../components/ChangePassword'
import CommandPalette, { isMac } from '../components/CommandPalette'
import ErrorBoundary from '../components/ErrorBoundary'
import Shortcuts from '../components/Shortcuts'
import LanguageSwitch from '../components/LanguageSwitch'
import NotificationBell from '../components/NotificationBell'
import { useNotifications } from '../contexts/NotificationContext'
import ScrollArea from '../components/ScrollArea'
import SessionExpiryBanner from '../components/SessionExpiryBanner'
import ToastContainer from '../components/ToastContainer'
import { useAuth } from '../contexts/AuthContext'
import { useTheme, type ThemeMode } from '../contexts/ThemeContext'
import { clearToken } from '../lib/auth'
import { revokeToken } from '../lib/apiClient'
import { ROLE_LABEL } from '../lib/permissions'
import type { Perm } from '../types/staff'
import { language, tr } from '../lib/i18n'

const navItems = [
  {
    to: '/admin/overview',
    perms: ['bookings.view', 'rooms.view'] as Perm[],
    label: tr('Overview'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </svg>
    ),
  },
  {
    to: '/admin/front-desk',
    perms: ['bookings.view', 'rooms.view'] as Perm[],
    label: tr('Front Desk'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M3 21h18M5 21V10h14v11M9 21v-5h6v5" />
        <path d="M12 3v3M8.5 6.5h7a3.5 3.5 0 0 1-7 0Z" />
      </svg>
    ),
  },
  {
    to: '/admin/bookings',
    perms: ['bookings.view', 'rooms.view'] as Perm[],
    label: tr('Bookings'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </svg>
    ),
  },
  {
    to: '/admin/rooms',
    perms: ['bookings.view', 'rooms.view'] as Perm[],
    label: tr('Rooms'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M3 9l9-7 9 7v11a2 2 0 01-2 2H5a2 2 0 01-2-2z" />
        <polyline points="9 22 9 12 15 12 15 22" />
      </svg>
    ),
  },
  {
    to: '/admin/calendar',
    perms: ['bookings.view', 'rooms.view'] as Perm[],
    label: tr('Calendar'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
        <path d="M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" />
      </svg>
    ),
  },
  {
    to: '/admin/guests',
    perms: ['guests.view', 'rooms.view'] as Perm[],
    label: tr('Guests'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" />
      </svg>
    ),
  },
  {
    to: '/admin/housekeeping',
    perms: ['bookings.view', 'rooms.view'] as Perm[],
    label: tr('Housekeeping'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" />
      </svg>
    ),
  },
  {
    to: '/admin/maintenance',
    perms: ['maintenance.view', 'rooms.view'] as Perm[],
    label: tr('Maintenance'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M14.7 6.3a4 4 0 005 5L21 10a6 6 0 01-8 7l-6 6-4-4 6-6a6 6 0 017-8z" transform="translate(0 -2)" />
      </svg>
    ),
  },
  {
    to: '/admin/messages',
    perms: ['messages.view'] as Perm[],
    label: tr('Messages'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2z" />
        <polyline points="22 6 12 13 2 6" />
      </svg>
    ),
  },
  {
    to: '/admin/night-audit',
    perms: ['night_audit.view'] as Perm[],
    label: tr('Night Audit'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M20 14.5A8.5 8.5 0 019.5 4a8.5 8.5 0 1010.5 10.5z" />
        <path d="M14 7l2 2 4-4" />
      </svg>
    ),
  },
  {
    to: '/admin/reports',
    perms: ['reports.view'] as Perm[],
    label: tr('Reports'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M3 3v18h18" />
        <path d="M8 17v-5M13 17V8M18 17v-7" />
      </svg>
    ),
  },
  {
    to: '/admin/staff',
    perms: ['staff.manage'] as Perm[],
    label: tr('Staff'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        <path d="M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    to: '/admin/audit',
    perms: ['audit.view'] as Perm[],
    label: tr('Audit Log'),
    icon: (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
        <path d="M14 2v6h6M8 13h8M8 17h5" />
      </svg>
    ),
  },
]

const THEME_OPTIONS: { key: ThemeMode; label: string; icon: React.ReactNode }[] = [
  {
    key: 'dark',
    label: tr('Dark'),
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
        <path d="M21 12.79A9 9 0 1111.21 3a7 7 0 009.79 9.79z"/>
      </svg>
    ),
  },
  {
    key: 'system',
    label: tr('System'),
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
        <rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>
      </svg>
    ),
  },
  {
    key: 'light',
    label: tr('Light'),
    icon: (
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
        <circle cx="12" cy="12" r="4.5"/>
        <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>
      </svg>
    ),
  },
]

function ThemeToggle() {
  const { mode, setMode } = useTheme()

  return (
    <div className="px-1 mb-2">
      <p className="text-[10px] uppercase tracking-widest text-white/25 font-medium mb-2 px-2">{tr('Appearance')}</p>
      <div className="flex items-center p-1 rounded-xl bg-white/[0.05] border border-white/[0.06] gap-0.5">
        {THEME_OPTIONS.map(({ key, label, icon }) => {
          const isActive = mode === key
          return (
            <button
              key={key}
              onClick={() => setMode(key)}
              title={label}
              className={`
                flex-1 flex flex-col items-center gap-1 py-2 rounded-lg text-[10px] font-medium
                transition-all duration-200
                ${isActive
                  ? 'bg-primary text-white shadow-glow-sm'
                  : 'text-white/35 hover:text-white/60 hover:bg-white/[0.05]'
                }
              `}
            >
              {icon}
              {label}
            </button>
          )
        })}
      </div>
      <LanguageSwitch className="flex gap-0.5 mt-1.5 p-1 rounded-xl bg-white/[0.05] border border-white/[0.06]"
        on="bg-primary text-white" off="text-white/35 hover:text-white/60 hover:bg-white/[0.05]" />
    </div>
  )
}

export default function AdminLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { me, can } = useAuth()
  const { live } = useNotifications()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [changingPassword, setChangingPassword] = useState(false)
  const pages = useMemo(() => navItems.filter(({ perms }) => perms.every(can)).map(({ to, label }) => ({ to, label })), [can])

  const { pathname } = useLocation()

  // Ctrl/Cmd+K opens search from anywhere (toggles when already open).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  function handleLogout() {
    revokeToken() // not awaited: signing out here must work even when the server is away
    clearToken()
    queryClient.clear() // the next person to sign in must not see this one's cached data
    navigate('/login')
  }

  return (
    <div className="app-shell flex h-screen overflow-hidden bg-[#080808]">
      <ToastContainer />
      <a href="#page" className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-[300] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-primary focus:text-white text-sm">{tr('Skip to the page')}</a>
      <Shortcuts pages={pages} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} pages={pages} />
      {changingPassword && <ChangePassword email={me.email} onClose={() => setChangingPassword(false)} />}
      {/* Background glows */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute top-0 end-0 w-[700px] h-[500px] bg-radial-red" />
        <div className="absolute bottom-0 start-0 w-[600px] h-[400px] bg-radial-subtle" />
      </div>

      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/60 backdrop-blur-sm md:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`
          fixed inset-y-0 start-0 z-30 w-64 flex flex-col
          glass-strong border-e border-white/[0.06]
          transform transition-transform duration-300 ease-out
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full max-md:rtl:translate-x-full'}
          md:relative md:translate-x-0
        `}
      >
        {/* Brand */}
        <div className="flex items-center gap-3 px-6 py-6 border-b border-white/[0.06]">
          <img
            src="/ejust_logo.png"
            alt={tr('E-JUST Guest House')}
            className="w-16 h-16 object-contain brightness-[0.25] dark:brightness-100 transition-[filter] duration-300"
          />
          <div>
            <span className="font-semibold text-white text-sm tracking-wide">{tr('E-JUST')}</span>
            <p className="text-white/40 text-[11px] tracking-widest uppercase">{tr('Admin Portal')}</p>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 min-h-0 overflow-y-auto scroll-area-viewport px-3 py-4 space-y-0.5">
          <p className="px-3 mb-3 text-[10px] uppercase tracking-widest text-white/25 font-medium">
            {tr('Navigation')}
          </p>
          {navItems.filter(({ perms }) => perms.every(can)).map(({ to, label, icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={() => setSidebarOpen(false)}
              className={({ isActive }) =>
                `group flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 ${
                  isActive
                    ? 'bg-primary/15 text-primary border border-primary/20 shadow-glow-sm'
                    : 'text-white/50 hover:text-white hover:bg-white/[0.05] border border-transparent'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <span className={isActive ? 'text-primary' : 'text-white/40 group-hover:text-white/70 transition-colors'}>
                    {icon}
                  </span>
                  {label}
                  {/* Active indicator dot */}
                  <span className={`ms-auto w-1.5 h-1.5 rounded-full transition-opacity ${isActive ? 'bg-primary opacity-100' : 'opacity-0'}`} />
                </>
              )}
            </NavLink>
          ))}
        </nav>

        {/* Theme + User / Logout */}
        <div className="p-4 border-t border-white/[0.06]">
          <ThemeToggle />
          <div className="flex items-center gap-3 px-3 py-2.5 rounded-xl mb-2">
            <div className="w-8 h-8 shrink-0 rounded-full bg-primary/20 border border-primary/30 flex items-center justify-center text-primary text-xs font-bold">
              {(me.full_name || me.email).charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-white text-sm font-medium leading-none truncate">{me.full_name}</p>
              <p className="text-white/30 text-xs mt-0.5 truncate">{me.email}</p>
              <p className="text-primary/70 text-[10px] mt-0.5 uppercase tracking-wider" data-testid="my-role">{ROLE_LABEL[me.role]}</p>
            </div>
          </div>
          <button
            onClick={() => { setSidebarOpen(false); setChangingPassword(true) }}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm text-white/40 hover:text-white/70 hover:bg-white/[0.04] transition-all border border-transparent"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M16 7l3 3" />
            </svg>
            {tr('Change password')}
          </button>
          <button
            onClick={handleLogout}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm text-white/40 hover:text-white/70 hover:bg-white/[0.04] transition-all border border-transparent"
          >
            <svg className="rtl:-scale-x-100" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />
            </svg>
            {tr('Sign out')}
          </button>
        </div>
      </aside>

      {/* Main */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="sticky top-0 z-10 h-16 glass border-b border-white/[0.06] flex items-center px-4 md:px-6 gap-4">
          <button
            className="md:hidden p-2 rounded-lg text-white/40 hover:text-white hover:bg-white/[0.05] transition-colors"
            onClick={() => setSidebarOpen(true)}
            aria-label={tr('Open menu')}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 12h18M3 6h18M3 18h18" />
            </svg>
          </button>

          {/* Search */}
          <button onClick={() => setPaletteOpen(true)} data-testid="open-search"
            className="flex items-center gap-2 px-3 py-1.5 rounded-xl glass border-white/[0.08] text-xs text-white/40 hover:text-white/70 w-full max-w-xs">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
            <span className="flex-1 text-start">{tr('Search…')}</span>
            <kbd className="hidden sm:inline text-[10px] border border-white/[0.12] rounded px-1.5 py-px">{isMac ? '⌘' : tr('Ctrl')} K</kbd>
          </button>

          <div className="flex-1" />

          {/* Live connection */}
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full glass border-white/[0.08] text-xs text-white/50"
            data-testid="live-status" data-status={live}
            title={live === 'live' ? tr('Changes by other staff appear here at once')
              : live === 'connecting' ? tr('Connecting for live updates…') : tr('Live updates are off; refreshing every minute')}>
            <span className={`w-1.5 h-1.5 rounded-full ${live === 'live' ? 'bg-emerald-400 animate-pulse' : live === 'connecting' ? 'bg-amber-400' : 'bg-white/30'}`} />
            {live === 'live' ? tr('Live') : live === 'connecting' ? tr('Connecting…') : tr('Offline')}
          </div>

          <a href={`/guide/${language}.html`} target="_blank" rel="noopener" aria-label={tr('Staff guide')} title={tr('Staff guide')}
            className="w-9 h-9 shrink-0 rounded-xl flex items-center justify-center text-white/50 hover:text-white hover:bg-white/[0.06] transition-all">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.5 9.2a2.5 2.5 0 1 1 3.6 2.3c-.7.4-1.1.9-1.1 1.7M12 16.6v.1" />
            </svg>
          </a>

          <NotificationBell />

          {/* Avatar */}
          <div className="w-8 h-8 shrink-0 rounded-full bg-primary/20 border border-primary/30 flex items-center justify-center text-primary text-xs font-bold">
            {(me.full_name || me.email).charAt(0).toUpperCase()}
          </div>
        </header>

        <SessionExpiryBanner />

        {/* Page content */}
        <ScrollArea className="flex-1 min-h-0">
          <main id="page" tabIndex={-1} className="p-4 md:p-6 lg:p-8 focus:outline-none">
            <ErrorBoundary key={pathname}><Outlet /></ErrorBoundary>
          </main>
        </ScrollArea>
      </div>
    </div>
  )
}
