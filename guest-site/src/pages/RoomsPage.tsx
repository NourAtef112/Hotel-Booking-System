import { full, Section, Page, SITE } from '../layout'
import RoomsHero from '../framer/rooms-section-1-hero'
import RoomsAbout from '../framer/rooms-section-2-about'
import RoomsList from '../framer/rooms-section-3-services'
import RoomsHowItWorks from '../framer/rooms-section-4-how-it-works'

export default function RoomsPage() {
    return (
        <Page title={`Rooms | ${SITE}`}>
            <Section>
                <RoomsHero.Responsive style={full} />
            </Section>
            <Section>
                <RoomsAbout.Responsive style={full} />
            </Section>
            <Section>
                <RoomsList.Responsive style={full} />
            </Section>
            <Section>
                <RoomsHowItWorks.Responsive style={full} />
            </Section>
        </Page>
    )
}
