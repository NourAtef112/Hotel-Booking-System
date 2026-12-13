import { full, Section, Page, Framer } from '../layout'
import RoomsHero from '../framer/rooms-section-1-hero'
import RoomsAbout from '../framer/rooms-section-2-about'
import RoomsList from '../framer/rooms-section-3-services'
import RoomsHowItWorks from '../framer/rooms-section-4-how-it-works'

export default function RoomsPage() {
    return (
        <Page desktop={1400}>
            <Section>
                <Framer C={RoomsHero} style={full} />
            </Section>
            <Section>
                <Framer C={RoomsAbout} style={full} />
            </Section>
            <Section>
                <Framer C={RoomsList} style={full} />
            </Section>
            <Section>
                <Framer C={RoomsHowItWorks} style={full} />
            </Section>
        </Page>
    )
}
