import { full, Section, Page, SITE } from '../layout'
import RegisterSection from '../framer/register-section-1'

export default function RegisterPage() {
    return (
        <Page title={`Create account | ${SITE}`}>
            <Section>
                <RegisterSection style={full} locale="" />
            </Section>
        </Page>
    )
}
