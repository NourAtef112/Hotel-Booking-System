import { full, Section, Page, SITE } from '../layout'
import MyBookingsSection from '../framer/my-bookings-section-1'

export default function MyBookingsPage() {
    return (
        <Page title={`My Bookings | ${SITE}`}>
            <Section>
                <MyBookingsSection style={full} locale="" />
            </Section>
        </Page>
    )
}
