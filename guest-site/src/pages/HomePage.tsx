import { full, framerProps, Section, Page, SITE } from '../layout'
import HomeHero from '../framer/home-section-1-hero'
import HomeBookingForm from '../framer/home-section-2-about'
import HomeHighlights from '../framer/home-section-3-about'
import HomeRooms from '../framer/home-section-4-services'
import HomeReviews from '../framer/home-section-6-review'
import HomeGuides from '../framer/home-section-7-blog'
import HomeFaqs from '../framer/home-section-8-fa-qs'

export default function HomePage() {
    return (
        <Page title={`${SITE} | Book Your Stay on Campus`}>
            <Section>
                <HomeHero.Responsive style={full} />
            </Section>
            <Section>
                <HomeBookingForm.Responsive style={full} />
            </Section>
            <Section>
                <HomeHighlights.Responsive style={full} />
            </Section>
            <Section>
                <HomeRooms.Responsive style={full} {...framerProps({ UPX6wv6Ad: true })} />
            </Section>
            <Section>
                <HomeReviews.Responsive style={full} />
            </Section>
            <Section>
                <HomeGuides.Responsive style={full} />
            </Section>
            <Section>
                <HomeFaqs.Responsive style={full} {...framerProps({ aNiw4w8vb: '0px 30px 140px 30px' })} />
            </Section>
        </Page>
    )
}
