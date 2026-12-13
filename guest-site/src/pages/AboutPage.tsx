import { full, Section, Page, SITE } from '../layout'
import AboutHero from '../framer/about-section-1-hero'
import AboutJourney from '../framer/about-section-2-our-journey'
import AboutHowItWorks from '../framer/about-section-3-how-it-works'

export default function AboutPage() {
    return (
        <Page title={`About the Guest House | ${SITE}`}>
            <Section>
                <AboutHero.Responsive style={full} />
            </Section>
            <Section>
                <AboutJourney.Responsive style={full} />
            </Section>
            <Section>
                <AboutHowItWorks.Responsive style={full} />
            </Section>
        </Page>
    )
}
