import { full, Section, Page, SITE } from '../layout'
import NotFoundSection from '../framer/not-found-section-1-404'

export default function NotFoundPage() {
    return (
        <Page title={`Page not found | ${SITE}`}>
            <Section>
                <NotFoundSection.Responsive style={full} />
            </Section>
        </Page>
    )
}
