import { full, Section, Page } from '../layout'
import MyBookingsSection from '../framer/my-bookings-section-1'

export default function MyBookingsPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <MyBookingsSection style={full} locale="" />
            </Section>
        </Page>
    )
}
