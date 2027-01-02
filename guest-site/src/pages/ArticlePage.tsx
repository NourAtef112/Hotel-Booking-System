import { useParams } from 'react-router-dom'
import type { ReactNode } from 'react'
import { framerProps, full, Section, Page, Framer, SITE } from '../layout'
import { ARTICLES, TEMPLATE_ARTICLE_SLUG, type ArticleContent } from '../content'
import { CmsPage, image, richText, text, useCmsItem } from '../cms'
import NotFoundPage from './NotFoundPage'
import ArticleDetails from '../framer/article-section-1-blog-details'

type Img = { src: string; srcSet?: string; alt?: string }
type ArticleProps = { title: string; author: string; authorImage?: Img; date?: string | Date; readTime: string; image?: Img; content: ReactNode }

// Framer CMS "blog-posts" field ids
const F = {
    title: 'ypRnrcTVs',
    slug: 'fkkeZhHQH',
    image: 'SreH2v3Hd',
    authorImage: 'XnHOUdovs',
    author: 'opDK3R51O',
    date: 'BR6VHpAss',
    readTime: 'Upvs54pWp',
    content: 'h4mzqQ_st',
}

function fromSaved(a: ArticleContent): ArticleProps {
    return {
        title: a.title,
        author: a.author,
        authorImage: { src: a.authorImage, alt: a.author },
        date: a.date,
        readTime: a.readTime,
        image: { src: a.image, alt: a.title },
        content: <div dangerouslySetInnerHTML={{ __html: a.html }} />,
    }
}

function ArticleView({ article }: { article: ArticleProps }) {
    return (
        <Page desktop={1400} title={`${article.title} - ${SITE}`} image={article.image?.src}>
            <Section>
                <Framer C={ArticleDetails}
                    style={full}
                    // unframer names this prop "name" in its types but reads "name1";
                    // articleTitle is read by a fix in framer-fixes.ts
                    {...framerProps({ name1: article.author, articleTitle: article.title })}
                    authorImage={article.authorImage}
                    date={article.date}
                    readTime={article.readTime}
                    image={article.image}
                    content={article.content}
                />
            </Section>
        </Page>
    )
}

function dateValue(value: unknown): string | Date | undefined {
    if (value instanceof Date || (typeof value === 'string' && value)) return value
    if (typeof value === 'number') return new Date(value)
    return undefined
}

function LiveArticle({ slug, saved }: { slug: string; saved?: ArticleContent }) {
    const item = useCmsItem('blog-posts', F.slug, Object.values(F), slug)
    if (!item) return saved ? <ArticleView article={fromSaved(saved)} /> : <NotFoundPage />
    const fallback = saved ? fromSaved(saved) : undefined
    return (
        <ArticleView
            article={{
                title: text(item[F.title]) ?? fallback?.title ?? '',
                author: text(item[F.author]) ?? fallback?.author ?? '',
                authorImage: image(item[F.authorImage]) ?? fallback?.authorImage,
                date: dateValue(item[F.date]) ?? fallback?.date,
                readTime: text(item[F.readTime]) ?? fallback?.readTime ?? '',
                image: image(item[F.image]) ?? fallback?.image,
                content: richText(item[F.content]) ?? fallback?.content ?? null,
            }}
        />
    )
}

export default function ArticlePage() {
    const { slug = '' } = useParams()
    const saved = ARTICLES.find((a) => a.slug === slug)
    if (slug === TEMPLATE_ARTICLE_SLUG) return <NotFoundPage />
    return (
        <CmsPage
            key={slug}
            live={<LiveArticle slug={slug} saved={saved} />}
            loading={saved ? <ArticleView article={fromSaved(saved)} /> : <Page desktop={1400}><div style={{ minHeight: '100vh' }} /></Page>}
            failed={saved ? <ArticleView article={fromSaved(saved)} /> : <NotFoundPage />}
        />
    )
}
