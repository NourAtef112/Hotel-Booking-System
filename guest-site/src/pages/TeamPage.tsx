import { full, Section, Page, SITE } from '../layout'
import TeamHero from '../framer/team-section-1-hero'

export default function TeamPage() {
    return (
        <Page title={`Housing Office | ${SITE}`}>
            <Section>
                <TeamHero.Responsive style={full} />
            </Section>
        </Page>
    )
}
