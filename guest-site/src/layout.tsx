// Shared pieces for every page: Framer's breakpoints, the page frame, the
// per-section wrapper and the page's <head> tags.
import {
    Component,
    createContext,
    Suspense,
    useContext,
    useEffect,
    useSyncExternalStore,
    type ComponentType,
    type CSSProperties,
    type ReactNode,
} from 'react'

export const full: CSSProperties = { width: '100%' }

// Instance settings copied from the Framer page that the generated prop types
// don't list (internal Framer variable ids, or a prop unframer renamed).
export const framerProps = (props: Record<string, unknown>) => props as Record<string, never>

// ---------------------------------------------------------------------------
// Breakpoints, exactly as the published Framer site uses them: Phone below
// 810 px, Tablet from 810 px, Desktop from the page's desktop width (1400 px
// for pages designed at 1400, 1200 px for the rest). The header and footer
// belong to the site layout, which is designed at 1200 px.

export type Breakpoint = 'Desktop' | 'Tablet' | 'Phone'
export const TABLET_MIN = 810
export const LAYOUT_DESKTOP_MIN = 1200

const subscribe = (onChange: () => void) => {
    window.addEventListener('resize', onChange)
    return () => window.removeEventListener('resize', onChange)
}

export function useBreakpoint(desktopMin: number): Breakpoint {
    const width = useSyncExternalStore(subscribe, () => window.innerWidth)
    if (width >= desktopMin) return 'Desktop'
    if (width >= TABLET_MIN) return 'Tablet'
    return 'Phone'
}

const PageDesktopMin = createContext(LAYOUT_DESKTOP_MIN)

export function usePageBreakpoint(): Breakpoint {
    return useBreakpoint(useContext(PageDesktopMin))
}

// The variant each exported component shows per unframer breakpoint (base,
// sm, md, lg, xl, 2xl), read from the export by vite.config.ts.
type VariantMap = Partial<Record<'base' | 'sm' | 'md' | 'lg' | 'xl' | '2xl', string>>
const ORDER = ['base', 'sm', 'md', 'lg', 'xl', '2xl'] as const

function variantFor(map: VariantMap | undefined, breakpoint: Breakpoint): string | undefined {
    if (!map || !Object.keys(map).length) return undefined
    const filled: VariantMap = {}
    let last: string | undefined
    for (const key of ORDER) {
        last = map[key] ?? last
        filled[key] = last
    }
    // unframer maps Framer's Desktop to xl and Tablet to md. Phone is sm (it
    // falls back to base), since phones are 320 px wide and up.
    return breakpoint === 'Desktop' ? filled.xl : breakpoint === 'Tablet' ? filled.md : filled.sm
}

// Renders an exported Framer section in the variant Framer would show at the
// current screen width on this page. `byBreakpoint` holds instance settings
// the Framer page changes per breakpoint (e.g. a section's padding).
export function Framer({
    C,
    byBreakpoint,
    ...props
}: { C: ComponentType<any>; byBreakpoint?: Partial<Record<Breakpoint, Record<string, unknown>>> } & Record<string, unknown>) {
    const breakpoint = usePageBreakpoint()
    const variant = variantFor((C as { breakpointVariants?: VariantMap }).breakpointVariants, breakpoint)
    return <C {...props} {...byBreakpoint?.[breakpoint]} {...(variant ? { variant } : {})} />
}

// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// <head> tags, matching the published Framer site's settings

export const SITE = 'E-JUST Guest House'
export const SITE_TITLE = 'E-JUST Guest House | Book Your Stay on Campus'
export const SITE_DESCRIPTION =
    'Book a room at the Egypt-Japan University of Science and Technology Guest House in New Borg El Arab. Choose your dates online and pay at reception.'

function setMeta(attr: 'name' | 'property', key: string, content: string | undefined) {
    let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`)
    if (!content) {
        tag?.remove()
        return
    }
    if (!tag) {
        tag = document.createElement('meta')
        tag.setAttribute(attr, key)
        document.head.appendChild(tag)
    }
    tag.setAttribute('content', content)
}

function useHead(title: string, image?: string) {
    useEffect(() => {
        document.title = title
        setMeta('property', 'og:title', title)
        setMeta('name', 'twitter:title', title)
        setMeta('property', 'og:url', window.location.origin + window.location.pathname)
        setMeta('property', 'og:image', image)
        setMeta('name', 'twitter:image', image)
    }, [title, image])
}

// ---------------------------------------------------------------------------

type PageProps = {
    // The page's desktop width in Framer (1400 or 1200)
    desktop: 1200 | 1400
    // Browser tab title; pages without one use the site title, like Framer
    title?: string
    // Link preview image (CMS detail pages)
    image?: string
    // Page frame styles that differ by breakpoint, as set on the Framer page
    frame?: Partial<Record<Breakpoint, CSSProperties>>
    children: ReactNode
}

// Page frame shared by every route, like a Framer page's breakpoint frame
export function Page({ desktop, title = SITE_TITLE, image, frame, children }: PageProps) {
    useHead(title, image)
    const breakpoint = useBreakpoint(desktop)
    return (
        <PageDesktopMin.Provider value={desktop}>
            <main
                style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    width: '100%',
                    background: 'rgb(255, 255, 255)',
                    overflow: 'clip',
                    ...frame?.[breakpoint],
                }}
            >
                {children}
            </main>
        </PageDesktopMin.Provider>
    )
}
