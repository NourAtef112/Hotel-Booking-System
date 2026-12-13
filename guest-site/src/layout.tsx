// Shared pieces for every page: the page frame and the per-section wrapper.
import { Component, Suspense, useEffect, type CSSProperties, type ReactNode } from 'react'

export const full: CSSProperties = { width: '100%' }

// Instance settings copied from the Framer page that the generated prop types
// don't list (internal Framer variable ids, or a prop unframer renamed).
export const framerProps = (props: Record<string, unknown>) => props as Record<string, never>

// Each exported section loads on its own. Sections that list CMS items
// (rooms, guides) fetch them from Framer's CDN, so if that fetch is slow or
// fails only that section waits or disappears, not the whole page.
class SectionBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
    state = { failed: false }
    static getDerivedStateFromError() {
        return { failed: true }
    }
    componentDidCatch(error: unknown) {
        console.error('A section failed to render', error)
    }
    render() {
        return this.state.failed ? null : this.props.children
    }
}

export function Section({ children }: { children: ReactNode }) {
    return (
        <SectionBoundary>
            <Suspense fallback={null}>{children}</Suspense>
        </SectionBoundary>
    )
}

// Page frame shared by every route, like a Framer page's Desktop frame
export function Page({ title, children, style }: { title: string; children: ReactNode; style?: CSSProperties }) {
    useEffect(() => {
        document.title = title
    }, [title])
    return (
        <main
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                width: '100%',
                background: 'rgb(255, 255, 255)',
                overflow: 'clip',
                ...style,
            }}
        >
            {children}
        </main>
    )
}

export const SITE = 'E-JUST Guest House'
