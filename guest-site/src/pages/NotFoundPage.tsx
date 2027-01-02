import { Page, SITE } from '../layout'
import { CAMPUS_PHOTO } from '../guest'
import { PageLink } from '../navigation'
import { Photo } from '../components/Photo'

export default function NotFoundPage() {
    return (
        <Page desktop={1200} title={`Page not found - ${SITE}`}>
            <section className="g-lost">
                <Photo src={CAMPUS_PHOTO} sizes="100vw" />
                <div>
                    <h1 className="g-display">Page not found</h1>
                    <p className="g-lead">The address may have changed or been typed wrong.</p>
                    <div className="g-actions">
                        <PageLink className="g-button" href="/">
                            Home page
                        </PageLink>
                        <PageLink className="g-button g-white" href="/rooms">
                            See our rooms
                        </PageLink>
                    </div>
                </div>
            </section>
        </Page>
    )
}
