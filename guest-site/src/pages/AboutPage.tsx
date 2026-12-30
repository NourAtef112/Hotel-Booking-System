import { full, Section, Page, Framer } from '../layout'
import AboutHero from '../framer/about-section-1-hero'
import AboutJourney from '../framer/about-section-2-our-journey'
import AboutHowItWorks from '../framer/about-section-3-how-it-works'

export default function AboutPage() {
    return (
        <Page desktop={1400}>
            <Section>
                <Framer C={AboutHero} style={full} />
            </Section>
            <Section>
                <Framer C={AboutJourney} style={full} />
            </Section>
            <Section>
                <Framer
                    C={AboutHowItWorks}
                    style={full}
                    byBreakpoint={{
                        Desktop: { padding: '0px 30px 140px 30px' },
                        Tablet: { padding: '0px 30px 80px 30px' },
                        Phone: { padding: '0px 30px 100px 30px' },
                    }}
                    subtitle="How it works"
                    title="Your stay, from request to check-in"
                    text01="Choose your room and dates online and see the total price before you send your request."
                    text02="The housing office reviews your request and confirms it. Follow the status on My Bookings."
                    text03="Arrive, show your ID and pay at reception. Your room is ready for you on campus."
                />
            </Section>
        </Page>
    )
}
