import { full, Section, Page, SITE } from '../layout'
import LoginSection from '../framer/login-section-1'

export default function LoginPage() {
    return (
        <Page title={`Sign in | ${SITE}`}>
            <Section>
                <LoginSection style={full} locale="" />
            </Section>
        </Page>
    )
}
