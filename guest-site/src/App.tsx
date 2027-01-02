// E-JUST Guest House site, rebuilt from the Framer project with unframer.
//
// Everything under ./framer is generated: refresh it with `npm run framer`
// after publishing in Framer, never edit it by hand. ./pages arranges the
// exported sections into pages, in the same order as the Framer pages.
// Pages load on demand, so visitors only download the page they open.
import { lazy, Suspense, useEffect } from 'react'
import { Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { UnframerProvider } from 'unframer'
import './framer/styles.css'

import Header from './framer/header'
import Footer from './framer/footer'
import { framerProps, full, LAYOUT_DESKTOP_MIN, Section, useBreakpoint, type Breakpoint } from './layout'

const HomePage = lazy(() => import('./pages/HomePage'))
const AboutPage = lazy(() => import('./pages/AboutPage'))
const RoomsPage = lazy(() => import('./pages/RoomsPage'))
const RoomPage = lazy(() => import('./pages/RoomPage'))
const BookingPage = lazy(() => import('./pages/BookingPage'))
const MyBookingsPage = lazy(() => import('./pages/MyBookingsPage'))
const LoginPage = lazy(() => import('./pages/LoginPage'))
const RegisterPage = lazy(() => import('./pages/RegisterPage'))
const ContactPage = lazy(() => import('./pages/ContactPage'))
const TeamPage = lazy(() => import('./pages/TeamPage'))
const ReviewPage = lazy(() => import('./pages/ReviewPage'))
const BlogPage = lazy(() => import('./pages/BlogPage'))
const ArticlePage = lazy(() => import('./pages/ArticlePage'))
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'))

function ScrollToTop() {
    const { pathname } = useLocation()
    useEffect(() => {
        window.scrollTo(0, 0)
    }, [pathname])
    return null
}

// The header floats over the page and stays on screen while scrolling, inset
// from the edges on tablets and phones, as on the published Framer site.
const HEADER_INSET: Record<Breakpoint, string> = { Desktop: '0px', Tablet: '16px 30px', Phone: '10px 20px' }

// The sign-in form and My Bookings keep the guest's session under this key
function isSignedIn() {
    try {
        return !!window.localStorage.getItem('ejust_guest_token')
    } catch {
        return false
    }
}

function SiteHeader() {
    const breakpoint = useBreakpoint(LAYOUT_DESKTOP_MIN)
    useLocation() // look at the session again on every page change
    // Read by the header fixes in framer-fixes.ts
    const account = framerProps({ 'data-signed-in': isSignedIn() || undefined })
    return (
        <header style={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 10, padding: HEADER_INSET[breakpoint], pointerEvents: 'none' }}>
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
        <Section>
            <Footer style={full} variant={breakpoint} locale="" />
        </Section>
    )
}

export default function App() {
    const navigate = useNavigate()
    return (
        <UnframerProvider navigate={navigate}>
            <ScrollToTop />
            <div style={{ position: 'relative', width: '100%' }}>
                <SiteHeader />
                <Suspense fallback={<div style={{ minHeight: '100vh' }} />}>
                    <Routes>
                        <Route path="/" element={<HomePage />} />
                        <Route path="/about" element={<AboutPage />} />
                        <Route path="/rooms" element={<RoomsPage />} />
                        <Route path="/rooms/:slug" element={<RoomPage />} />
                        <Route path="/booking" element={<BookingPage />} />
                        <Route path="/my-bookings" element={<MyBookingsPage />} />
                        <Route path="/login" element={<LoginPage />} />
                        <Route path="/register" element={<RegisterPage />} />
                        <Route path="/contact" element={<ContactPage />} />
                        <Route path="/team" element={<TeamPage />} />
                        <Route path="/review" element={<ReviewPage />} />
                        <Route path="/blog" element={<BlogPage />} />
                        <Route path="/blog/:slug" element={<ArticlePage />} />
                        <Route path="*" element={<NotFoundPage />} />
                    </Routes>
                </Suspense>
                <SiteFooter />
            </div>
        </UnframerProvider>
    )
}
