import { full, Section, Page } from '../layout'
import LoginSection from '../framer/login-section-1'

export default function LoginPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <LoginSection style={full} locale="" />
            </Section>
        </Page>
    )
}
