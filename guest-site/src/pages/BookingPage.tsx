import { full, Section, Page, SITE } from '../layout'
import BookingSection from '../framer/booking-section-1-quote'

export default function BookingPage() {
    return (
        <Page title={`Book a Room | ${SITE}`}>
            <Section>
                <BookingSection.Responsive style={full} />
            </Section>
        </Page>
    )
}
