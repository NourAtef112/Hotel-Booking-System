import { full, Section, Page, Framer } from '../layout'
import ReviewHero from '../framer/review-section-1-hero'
import ReviewComingSoon from '../framer/review-section-2-review'
import ReviewHowItWorks from '../framer/review-section-5-how-it-works'

export default function ReviewPage() {
    return (
        <Page desktop={1400}>
            <Section>
                <Framer C={ReviewHero} style={full} />
            </Section>
            <Section>
                <Framer C={ReviewComingSoon} style={full} />
            </Section>
            <Section>
                <Framer C={ReviewHowItWorks} style={full} />
            </Section>
        </Page>
    )
}
