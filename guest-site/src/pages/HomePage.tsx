import { full, framerProps, Section, Page, Framer } from '../layout'
import HomeHero from '../framer/home-section-1-hero'
import HomeBookingForm from '../framer/home-section-2-about'
import HomeHighlights from '../framer/home-section-3-about'
import HomeRooms from '../framer/home-section-4-services'
import HomeReviews from '../framer/home-section-6-review'
import HomeGuides from '../framer/home-section-7-blog'
import HomeFaqs from '../framer/home-section-8-fa-qs'

export default function HomePage() {
    return (
        <Page desktop={1400}>
            <Section>
                <Framer C={HomeHero} style={full} />
            </Section>
            <Section>
                <Framer C={HomeBookingForm} style={full} />
            </Section>
            <Section>
                <Framer C={HomeHighlights} style={full} />
            </Section>
            <Section>
                <Framer C={HomeRooms} style={full} {...framerProps({ UPX6wv6Ad: true })} />
            </Section>
            <Section>
                <Framer C={HomeReviews} style={full} />
            </Section>
            <Section>
                <Framer C={HomeGuides} style={full} />
            </Section>
            <Section>
                <Framer
                    C={HomeFaqs}
                    style={full}
                    byBreakpoint={{
                        Desktop: { aNiw4w8vb: '0px 30px 140px 30px' },
                        Tablet: { aNiw4w8vb: '0px 30px 80px 30px' },
                        Phone: { aNiw4w8vb: '0px 20px 60px 20px' },
                    }}
                />
            </Section>
        </Page>
    )
}
