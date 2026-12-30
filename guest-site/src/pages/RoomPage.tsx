import { useParams } from 'react-router-dom'
import { full, Section, Page, SITE, Framer } from '../layout'
import { ROOMS, type RoomContent } from '../content'
import { CmsPage, image, text, useCmsItem } from '../cms'
import NotFoundPage from './NotFoundPage'
import RoomHero from '../framer/room-section-1-hero'
import RoomHowItWorks from '../framer/room-section-2-how-it-works'
import RoomAbout from '../framer/room-section-3-about'
import RoomReviews from '../framer/room-section-4-review'
import RoomFaqs from '../framer/room-section-5-fa-qs'

type HeroProps = { title: string; title2: string; paragraph: string; image?: { src: string; srcSet?: string; alt?: string } }

// Framer CMS "services-posts" field ids
const F = { title: 'rvjjLRQEC', slug: 'h9WoxN2gj', paragraph: 'HtZvcFSFQ', title2: 'STsXGfJKl', image: 'Uxdsphe1C' }

function fromSaved(room: RoomContent): HeroProps {
    return { title: room.name, title2: room.tagline, paragraph: room.description, image: { src: room.image, alt: room.name } }
}

function RoomView({ hero }: { hero: HeroProps }) {
    return (
        <Page desktop={1400} title={`${hero.title} - ${SITE}`} image={hero.image?.src}>
            <Section>
                <Framer C={RoomHero} style={full} {...hero} />
            </Section>
            <Section>
                <Framer C={RoomHowItWorks} style={full} />
            </Section>
            <Section>
                <Framer C={RoomAbout} style={full} />
            </Section>
            <Section>
                <Framer C={RoomReviews} style={full} />
            </Section>
            <Section>
                <Framer C={RoomFaqs} style={full} />
            </Section>
        </Page>
    )
}

function LiveRoom({ slug, saved }: { slug: string; saved?: RoomContent }) {
    const item = useCmsItem('services-posts', F.slug, Object.values(F), slug)
    if (!item) return saved ? <RoomView hero={fromSaved(saved)} /> : <NotFoundPage />
    const fallback = saved ? fromSaved(saved) : undefined
    return (
        <RoomView
            hero={{
                title: text(item[F.title]) ?? fallback?.title ?? '',
                title2: text(item[F.title2]) ?? fallback?.title2 ?? '',
                paragraph: text(item[F.paragraph]) ?? fallback?.paragraph ?? '',
                image: image(item[F.image]) ?? fallback?.image,
            }}
        />
    )
}

export default function RoomPage() {
    const { slug = '' } = useParams()
    const saved = ROOMS.find((r) => r.slug === slug)
    return (
        <CmsPage
            key={slug}
            live={<LiveRoom slug={slug} saved={saved} />}
            loading={saved ? <RoomView hero={fromSaved(saved)} /> : <Page desktop={1400}><div style={{ minHeight: '100vh' }} /></Page>}
            failed={saved ? <RoomView hero={fromSaved(saved)} /> : <NotFoundPage />}
        />
    )
}
