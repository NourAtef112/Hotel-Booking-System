import { useParams } from 'react-router-dom'
import { full, framerProps, Section, Page, SITE } from '../layout'
import { ARTICLES } from '../content'
import NotFoundPage from './NotFoundPage'
import ArticleDetails from '../framer/article-section-1-blog-details'

export default function ArticlePage() {
    const { slug } = useParams()
    const article = ARTICLES.find((a) => a.slug === slug)
    if (!article) return <NotFoundPage />
    return (
        <Page title={`${article.title} | ${SITE}`}>
            <Section>
                <ArticleDetails.Responsive
                    style={full}
                    {...framerProps({ name1: article.author })}
                    authorImage={{ src: article.authorImage, alt: article.author }}
                    date={article.date}
                    readTime={article.readTime}
                    image={{ src: article.image, alt: article.title }}
                    content={<div dangerouslySetInnerHTML={{ __html: article.html }} />}
                />
            </Section>
        </Page>
    )
}
