import { full, Section, Page, Framer } from '../layout'
import TeamHero from '../framer/team-section-1-hero'

export default function TeamPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <Framer C={TeamHero} style={full} />
            </Section>
        </Page>
    )
}
