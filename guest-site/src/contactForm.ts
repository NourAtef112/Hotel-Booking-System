// The contact form is a native Framer form. Framer's form service only
// accepts messages from sites hosted on Framer (it answers "Form config not
// found" to this copy), so the form's submission is sent to the housing API
// instead, where staff read it under Messages in the admin dashboard. The
// form itself, its checks and its success/error states stay Framer's own.

const FRAMER_FORMS = 'https://api.framer.com/forms/'

function field(data: FormData, pattern: RegExp): string {
    for (const [key, value] of data) {
        if (pattern.test(key) && typeof value === 'string' && value.trim()) return value.trim()
    }
    return ''
}

export function sendFramerFormsToApi(apiBase: string) {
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
            return originalFetch(`${apiBase}/api/v1/contact/`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: name || field(data, /name/i),
                    email: field(data, /mail/i),
                    phone: field(data, /phone/i) || null,
                    message: field(data, /message/i),
                }),
            })
        }
        return originalFetch(input, init)
    }
}
