// Moving between pages: the old page fades softly into the new one while the
// header stays still. Browsers without view transitions, and visitors who ask
// for reduced motion, get the plain change of page.
import { createContext, useCallback, useContext, useLayoutEffect, useRef, type AnchorHTMLAttributes, type MouseEvent } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'

type Go = (to: string) => void

const GoContext = createContext<Go>(() => {})
export const GoProvider = GoContext.Provider
export const useGo = () => useContext(GoContext)

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// "Book this room" on a room's page: the booking page opens with that room chosen
function withRoom(target: URL) {
    const slug = /^\/rooms\/([^/]+)/.exec(window.location.pathname)?.[1]
    if (slug && target.pathname === '/booking' && !target.search) target.searchParams.set('room', slug)
}

// `preload` downloads a page's code, so that the fade starts only when the new
// page can be drawn at once.
export function usePageTransition(preload: (pathname: string) => Promise<unknown>): Go {
    const navigate = useNavigate()
    const location = useLocation()
    const drawn = useRef<(() => void) | undefined>(undefined)
    useLayoutEffect(() => {
        drawn.current?.()
        drawn.current = undefined
    }, [location])

    return useCallback(
        async (to: string) => {
            const target = new URL(to, window.location.href)
            if (target.origin !== window.location.origin) return window.location.assign(to)
            withRoom(target)
            const path = target.pathname + target.search + target.hash
            const plain =
                !document.startViewTransition ||
                target.pathname === window.location.pathname ||
                window.matchMedia('(prefers-reduced-motion: reduce)').matches
            if (plain) return navigate(path)
            await Promise.race([preload(target.pathname).catch(() => {}), wait(1500)])
            const transition = document.startViewTransition(() => {
                const shown = new Promise<void>((resolve) => (drawn.current = resolve))
                navigate(path)
                return Promise.race([shown, wait(500)])
            })
            // Another click during the fade skips it, which is not an error
            transition.ready.catch(() => {})
        },
        [navigate, preload],
    )
}

// A link inside the site. Opening it in a new tab works as usual.
export function PageLink({ href, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
    const go = useGo()
    return (
        <a
            {...props}
            href={href}
            onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                onClick?.(event)
                if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                event.preventDefault()
                go(href)
            }}
        />
    )
}
