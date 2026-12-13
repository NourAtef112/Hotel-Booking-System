import { full, Section, Page, Framer } from '../layout'
import BookingSection from '../framer/booking-section-1-quote'

export default function BookingPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <Framer C={BookingSection} style={full} />
            </Section>
        </Page>
    )
}
