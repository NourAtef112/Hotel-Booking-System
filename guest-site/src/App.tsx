// E-JUST Guest House site, rebuilt from the Framer project with unframer.
//
// Everything under ./framer is generated: refresh it with `npm run framer`
// after publishing in Framer, never edit it by hand. ./pages arranges the
// exported sections into pages, in the same order as the Framer pages. Sign-in,
// register, booking, My Bookings and "Page not found" are written here instead,
// in the same style (./site.css).
// Pages load on demand, so visitors only download the page they open.
import { lazy, Suspense, useLayoutEffect, type ComponentType } from 'react'
import { matchPath, Route, Routes, useLocation } from 'react-router-dom'
import { UnframerProvider } from 'unframer'
import './framer/styles.css'
import './site.css'

import Header from './framer/header'
import Footer from './framer/footer'
import { framerProps, full, LAYOUT_DESKTOP_MIN, Section, useBreakpoint, type Breakpoint } from './layout'
import { readToken } from './guest'
import { GoProvider, usePageTransition } from './navigation'

// A page that can also be downloaded ahead of the visit (src/navigation.tsx)
const page = (load: () => Promise<{ default: ComponentType }>) => Object.assign(lazy(load), { load })

const HomePage = page(() => import('./pages/HomePage'))
const AboutPage = page(() => import('./pages/AboutPage'))
const RoomsPage = page(() => import('./pages/RoomsPage'))
const RoomPage = page(() => import('./pages/RoomPage'))
const BookingPage = page(() => import('./pages/BookingPage'))
const MyBookingsPage = page(() => import('./pages/MyBookingsPage'))
const LoginPage = page(() => import('./pages/LoginPage'))
const RegisterPage = page(() => import('./pages/RegisterPage'))
const ContactPage = page(() => import('./pages/ContactPage'))
const TeamPage = page(() => import('./pages/TeamPage'))
const ReviewPage = page(() => import('./pages/ReviewPage'))
const BlogPage = page(() => import('./pages/BlogPage'))
const ArticlePage = page(() => import('./pages/ArticlePage'))
const NotFoundPage = page(() => import('./pages/NotFoundPage'))

const PAGES = [
    { path: '/', Page: HomePage },
    { path: '/about', Page: AboutPage },
    { path: '/rooms', Page: RoomsPage },
    { path: '/rooms/:slug', Page: RoomPage },
    { path: '/booking', Page: BookingPage },
    { path: '/my-bookings', Page: MyBookingsPage },
    { path: '/login', Page: LoginPage },
    { path: '/register', Page: RegisterPage },
    { path: '/contact', Page: ContactPage },
    { path: '/team', Page: TeamPage },
    { path: '/review', Page: ReviewPage },
    { path: '/blog', Page: BlogPage },
    { path: '/blog/:slug', Page: ArticlePage },
    { path: '*', Page: NotFoundPage },
]

const loadPage = (pathname: string) => PAGES.find(({ path }) => matchPath(path, pathname))!.Page.load()

function ScrollToTop() {
    const { pathname } = useLocation()
    // Before the new page is drawn, so that the fade shows its top
    useLayoutEffect(() => {
        window.scrollTo(0, 0)
    }, [pathname])
    return null
}

// The header floats over the page and stays on screen while scrolling, inset
// from the edges on tablets and phones, as on the published Framer site.
const HEADER_INSET: Record<Breakpoint, string> = { Desktop: '0px', Tablet: '16px 30px', Phone: '10px 20px' }

function SiteHeader() {
    const breakpoint = useBreakpoint(LAYOUT_DESKTOP_MIN)
    useLocation() // look at the session again on every page change
    // Read by the header fixes in framer-fixes.ts
    const account = framerProps({ 'data-signed-in': !!readToken() || undefined })
    return (
        <header style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 10, viewTransitionName: 'site-header', padding: HEADER_INSET[breakpoint], pointerEvents: 'none' }}>
            <div style={{ pointerEvents: 'auto' }}>
                <Section>
                    <Header style={full} variant={breakpoint === 'Desktop' ? 'Desktop' : 'Phone Close'} locale="" {...account} />
                </Section>
            </div>
        </header>
    )
}

function SiteFooter() {
    const breakpoint = useBreakpoint(LAYOUT_DESKTOP_MIN)
    return (
        <footer className="g-footer" style={full}>
            <Section>
                <Footer style={full} variant={breakpoint} locale="" />
            </Section>
        </footer>
    )
}

export default function App() {
    const go = usePageTransition(loadPage)
    return (
        <UnframerProvider navigate={go}>
            <GoProvider value={go}>
                <ScrollToTop />
                <div style={{ position: 'relative', width: '100%' }}>
                    <SiteHeader />
                    <Suspense fallback={<div style={{ minHeight: '100vh' }} />}>
                        <Routes>
                            {PAGES.map(({ path, Page }) => (
                                <Route key={path} path={path} element={<Page />} />
                            ))}
                        </Routes>
                    </Suspense>
                    <SiteFooter />
                </div>
            </GoProvider>
        </UnframerProvider>
    )
}
