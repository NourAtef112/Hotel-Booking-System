import { full, Section, Page, Framer } from '../layout'
import BlogList from '../framer/blog-section-1-blog'

export default function BlogPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <Framer C={BlogList} style={full} />
            </Section>
        </Page>
    )
}
