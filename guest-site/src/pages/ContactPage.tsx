import { full, Section, Page, SITE } from '../layout'
import ContactSection from '../framer/contact-section-1-contact'
import ContactFaqs from '../framer/contact-section-2-fa-qs'

export default function ContactPage() {
    return (
        <Page title={`Contact the Housing Office | ${SITE}`}>
            <Section>
                <ContactSection.Responsive style={full} />
            </Section>
            <Section>
                <ContactFaqs.Responsive style={full} />
            </Section>
        </Page>
    )
}
