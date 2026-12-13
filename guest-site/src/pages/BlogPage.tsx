import { full, Section, Page, SITE } from '../layout'
import BlogList from '../framer/blog-section-1-blog'

export default function BlogPage() {
    return (
        <Page title={`Guides | ${SITE}`}>
            <Section>
                <BlogList.Responsive style={full} />
            </Section>
        </Page>
    )
}
