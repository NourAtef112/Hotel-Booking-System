import { full, Section, Page, Framer } from '../layout'
import NotFoundSection from '../framer/not-found-section-1-404'

export default function NotFoundPage() {
    return (
        <Page desktop={1200} frame={{ Desktop: { padding: '50px 0' } }}>
            <Section>
                <Framer C={NotFoundSection} style={full} />
            </Section>
        </Page>
    )
}
