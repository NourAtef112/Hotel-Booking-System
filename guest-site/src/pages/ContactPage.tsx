import { useEffect, useState } from 'react'
import { full, Section, Page, Framer } from '../layout'
import { CONTACT_PROBLEM } from '../contactForm'
import ContactSection from '../framer/contact-section-1-contact'
import ContactFaqs from '../framer/contact-section-2-fa-qs'

// Why a message was not sent, e.g. too many messages in a short time
function ContactProblem() {
    const [problem, setProblem] = useState('')
    useEffect(() => {
        const show = (event: Event) => setProblem((event as CustomEvent<string>).detail)
        window.addEventListener(CONTACT_PROBLEM, show)
        return () => window.removeEventListener(CONTACT_PROBLEM, show)
    }, [])
    return (
        <div role="alert">
            {problem && (
                <div className="g-notice">
                    <span>{problem}</span>
                    <button type="button" onClick={() => setProblem('')}>
                        Close
                    </button>
                </div>
            )}
        </div>
    )
}

export default function ContactPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <Framer C={ContactSection} style={full} />
            </Section>
            <Section>
                <Framer C={ContactFaqs} style={full} />
            </Section>
            <ContactProblem />
        </Page>
    )
}
