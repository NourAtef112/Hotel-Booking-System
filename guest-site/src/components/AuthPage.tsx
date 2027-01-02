// Sign-in and register. Both save the session and return to ?next= (the
// booking page sends visitors here and wants them back).
import { useState, type FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { Page, SITE } from '../layout'
import { api, GARDEN_PHOTO, readDraft, roomType, saveSession } from '../guest'
import { PageLink, useGo } from '../navigation'
import { SplitHero } from './SplitHero'

// Only paths of this site, so a prepared link cannot send a guest elsewhere
function nextPath(search: string): string {
    const next = new URLSearchParams(search).get('next') ?? ''
    return /^\/(?![/\\])/.test(next) ? next : ''
}

export function AuthPage({ mode }: { mode: 'login' | 'register' }) {
    const register = mode === 'register'
    const go = useGo()
    const next = nextPath(useLocation().search)
    const [draft] = useState(readDraft)
    const [name, setName] = useState([draft.firstName, draft.lastName].filter(Boolean).join(' '))
    const [email, setEmail] = useState(draft.email ?? '')
    const [password, setPassword] = useState('')
    const [showPassword, setShowPassword] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        setBusy(true)
        setError('')
        try {
            const account = { email: email.trim(), password }
            const body = await api(`/api/v1/auth/${mode}`, { method: 'POST', json: register ? { name: name.trim(), ...account } : account })
            saveSession(body.access_token, body.user?.full_name || name.trim() || email.trim())
            go(next || '/my-bookings')
        } catch (e) {
            setError((e as Error).message)
            setBusy(false)
        }
    }

    const other = (register ? '/login' : '/register') + (next ? `?next=${encodeURIComponent(next)}` : '')
    return (
        <Page desktop={1200} title={`${register ? 'Create an account' : 'Sign in'} - ${SITE}`}>
            <SplitHero
                photo={register ? GARDEN_PHOTO : roomType('suite').photo}
                alt={register ? 'The E-JUST campus garden' : 'A suite at the E-JUST Guest House'}
            >
                <h1 className="g-display">{register ? 'Create your account' : 'Welcome back'}</h1>
                <p className="g-lead">
                    {next === '/booking'
                        ? `${register ? 'Create an account' : 'Sign in'} to send your booking request. Your room and dates are kept.`
                        : register
                          ? 'You need an account once, to request a room and follow your bookings.'
                          : 'Sign in to request a room and follow your bookings.'}
                </p>
                <form className="g-form" onSubmit={submit}>
                    {register && (
                        <label className="g-field">
                            Full name
                            <input required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
                        </label>
                    )}
                    <label className="g-field">
                        Email
                        <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                    </label>
                    <div className="g-field">
                        <label htmlFor="password">Password</label>
                        <span className="g-password">
                            <input
                                id="password"
                                type={showPassword ? 'text' : 'password'}
                                required
                                minLength={register ? 8 : 1}
                                maxLength={128}
                                autoComplete={register ? 'new-password' : 'current-password'}
                                aria-describedby={register ? 'password-help' : undefined}
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                            />
                            <button type="button" aria-pressed={showPassword} aria-label="Show password" onClick={() => setShowPassword(!showPassword)}>
                                {showPassword ? 'Hide' : 'Show'}
                            </button>
                        </span>
                        {register && <small id="password-help">At least 8 characters.</small>}
                    </div>
                    {error && (
                        <p className="g-error" role="alert">
                            {error}
                        </p>
                    )}
                    <button className="g-button" type="submit" disabled={busy}>
                        {busy ? 'Please wait' : register ? 'Create account' : 'Sign in'}
                    </button>
                </form>
                <p className="g-note">
                    {register ? 'Already have an account? ' : 'New to the Guest House? '}
                    <PageLink href={other}>{register ? 'Sign in' : 'Create an account'}</PageLink>
                </p>
            </SplitHero>
        </Page>
    )
}
