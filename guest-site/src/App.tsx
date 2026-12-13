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
import { full, Section } from './layout'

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

export default function App() {
    const navigate = useNavigate()
    return (
        <UnframerProvider navigate={navigate}>
            <ScrollToTop />
            <div style={{ position: 'relative', width: '100%' }}>
                <header style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 10 }}>
                    <Section>
                        <Header.Responsive style={full} variants={{ base: 'Phone Close', md: 'Desktop' }} />
                    </Section>
                </header>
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
                <Section>
                    <Footer.Responsive style={full} variants={{ base: 'Phone', md: 'Tablet', lg: 'Desktop' }} />
                </Section>
            </div>
        </UnframerProvider>
    )
}
