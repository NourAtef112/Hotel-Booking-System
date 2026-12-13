import { full, Section, Page } from '../layout'
import RegisterSection from '../framer/register-section-1'

export default function RegisterPage() {
    return (
        <Page desktop={1200}>
            <Section>
                <RegisterSection style={full} locale="" />
            </Section>
        </Page>
    )
}
