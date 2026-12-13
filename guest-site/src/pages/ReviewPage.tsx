import { full, Section, Page, SITE } from '../layout'
import ReviewHero from '../framer/review-section-1-hero'
import ReviewComingSoon from '../framer/review-section-2-review'
import ReviewHowItWorks from '../framer/review-section-5-how-it-works'

export default function ReviewPage() {
    return (
        <Page title={`Guest Feedback | ${SITE}`}>
            <Section>
                <ReviewHero.Responsive style={full} />
            </Section>
            <Section>
                <ReviewComingSoon.Responsive style={full} />
            </Section>
            <Section>
                <ReviewHowItWorks.Responsive style={full} />
            </Section>
        </Page>
    )
}
