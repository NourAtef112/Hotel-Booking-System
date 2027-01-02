// The contact form is a native Framer form. Framer's form service only
// accepts messages from sites hosted on Framer (it answers "Form config not
// found" to this copy), so the form's submission is sent to the housing API
// instead, where staff read it under Messages in the admin dashboard. The
// form itself, its checks and its success/error states stay Framer's own.

import { api, OFFICE_PHONE } from './guest'

// Framer's form only says "Something went wrong"; the Contact page shows the
// reason sent with this event.
export const CONTACT_PROBLEM = 'ejust-contact-problem'

const FRAMER_FORMS = 'https://api.framer.com/forms/'

function field(data: FormData, pattern: RegExp): string {
    for (const [key, value] of data) {
        if (pattern.test(key) && typeof value === 'string' && value.trim()) return value.trim()
    }
    return ''
}

export function sendFramerFormsToApi() {
    const originalFetch = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.startsWith(FRAMER_FORMS) && init?.body instanceof FormData) {
            const data = init.body
            // The form has two "Name" fields: first and last name
            const name = data
                .getAll('Name')
                .map((v) => String(v).trim())
                .filter(Boolean)
                .join(' ')
            const json = {
                name: name || field(data, /name/i),
                email: field(data, /mail/i),
                phone: field(data, /phone/i) || null,
                message: field(data, /message/i),
            }
            return api('/api/v1/contact/', { method: 'POST', json }).then(
                () => new Response('{}', { status: 200 }),
                (error: Error) => {
                    const detail = `${error.message} You can also call the housing office on ${OFFICE_PHONE}.`
                    window.dispatchEvent(new CustomEvent(CONTACT_PROBLEM, { detail }))
                    return new Response('{}', { status: 400 })
                },
            )
        }
        return originalFetch(input, init)
    }
}
