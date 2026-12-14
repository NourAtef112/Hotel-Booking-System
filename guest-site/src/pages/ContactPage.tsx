import { full, Section, Page, Framer } from '../layout'
import ContactSection from '../framer/contact-section-1-contact'
import ContactFaqs from '../framer/contact-section-2-fa-qs'

export default function ContactPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <Framer C={ContactSection} style={full} />
            </Section>
            <Section>
                <Framer C={ContactFaqs} style={full} />
            </Section>
        </Page>
    )
}
