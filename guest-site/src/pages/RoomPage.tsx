import { useParams } from 'react-router-dom'
import { full, Section, Page, SITE } from '../layout'
import { ROOMS } from '../content'
import NotFoundPage from './NotFoundPage'
import RoomHero from '../framer/room-section-1-hero'
import RoomHowItWorks from '../framer/room-section-2-how-it-works'
import RoomAbout from '../framer/room-section-3-about'
import RoomReviews from '../framer/room-section-4-review'
import RoomFaqs from '../framer/room-section-5-fa-qs'

export default function RoomPage() {
    const { slug } = useParams()
    const room = ROOMS.find((r) => r.slug === slug)
    if (!room) return <NotFoundPage />
    return (
        <Page title={`${room.name} | ${SITE}`} style={{ gap: 160, padding: '140px 20px' }}>
            <Section>
                <RoomHero.Responsive
                    style={full}
                    title={room.name}
                    title2={room.tagline}
                    paragraph={room.description}
                    image={{ src: room.image, alt: room.name }}
                />
            </Section>
            <Section>
                <RoomHowItWorks.Responsive style={full} />
            </Section>
            <Section>
                <RoomAbout.Responsive style={full} />
            </Section>
            <Section>
                <RoomReviews.Responsive style={full} />
            </Section>
            <Section>
                <RoomFaqs.Responsive style={full} />
            </Section>
        </Page>
    )
}
