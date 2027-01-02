// Corrections applied to the generated Framer code at build time.
//
// The Framer design still contains leftover template content (roofing text and
// photos) in its phone and tablet variants, which the live Framer site shows
// too. These replacements fix it in the guest site without editing the files
// in src/framer, so a fresh `npm run framer` export never silently loses them:
// if a replacement no longer finds its text, the build stops and says which.
//
// Each entry: the generated file, the exact text to find, its replacement, and
// how many times it must occur. Shared parts live in src/framer/chunks, whose
// file names change on every export: for those, use CHUNKS as the file and the
// text is looked for in all of them.

import { TEMPLATE_ARTICLE_SLUG } from './src/content.ts'

export const CHUNKS = 'chunks/*'

export type FramerFix = { file: string; find: string; replace: string; count: number; why: string }

// Text in the generated files is written with \u escapes, as below
const ONLINE_BOOKING_TEXT =
    'Our platform lets you reserve your room in minutes \\u2014 no phone calls, no waiting.'

// Framer CMS query condition: every guide except the template's roofing article
const notTemplateArticle = (alias: string) =>
    `where: { type: "BinaryOperation", operator: "!=", left: { type: "TypeCast", value: { type: "Identifier", collection: "${alias}", name: "fkkeZhHQH" }, dataType: "STRING" }, right: { type: "LiteralValue", value: "${TEMPLATE_ARTICLE_SLUG}" } },`

// A photo already used on the site, in the form the generated code expects
const photo = (file: string, width: number, height: number) =>
    `{ alt: "", pixelWidth: ${width}, pixelHeight: ${height}, src: "https://framerusercontent.com/images/${file}?scale-down-to=1024" }`

export const FRAMER_FIXES: FramerFix[] = [
    // Home page, booking form section: first feature card on phones
    {
        file: 'home-section-2-about.jsx',
        find: '"Our expert team ensures seamless roof installation."',
        replace: `"${ONLINE_BOOKING_TEXT}"`,
        count: 1,
        why: 'phone text of the "Instant Online Booking" card',
    },

    // Home page, third section ("Online Booking / On-Campus Stays / Housing
    // Office Support"): the tablet and phone cards kept the template text.
    {
        file: 'home-section-3-about.jsx',
        find: 'AylToIkrg={"Solutions"}',
        replace: 'AylToIkrg={"Online Booking"}',
        count: 2,
        why: 'tablet/phone card 1 title',
    },
    {
        file: 'home-section-3-about.jsx',
        find: '"We\\u2019ll work with you to identify, prioritize, and focus on the right opportunities that not only maximize your competitive advantage but also position your business for sustainable growth and success."',
        replace: '"Choose your room and dates, see the total price and send your request in minutes, without a phone call."',
        count: 2,
        why: 'tablet/phone card 1 text',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'eePBwMGx4={"Commercial Services"}',
        replace: 'eePBwMGx4={"On-Campus Stays"}',
        count: 2,
        why: 'tablet/phone card 2 title',
    },
    {
        file: 'home-section-3-about.jsx',
        find: '"We\\u2019ll ensure you stay focused on the right opportunities that amplify your strengths, maximize your competitive advantage, and create a clear path toward long-term growth and success."',
        replace:
            '"Stay in New Borg El Arab City, close to E-JUST\'s lecture halls, labs and meeting rooms for the length of your visit."',
        count: 2,
        why: 'tablet/phone card 2 text',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'RE8VvuabW={"Supervision"}',
        replace: 'RE8VvuabW={"Housing Office Support"}',
        count: 2,
        why: 'tablet/phone card 3 title',
    },
    {
        file: 'home-section-3-about.jsx',
        find: '"We\\u2019ll ensure that you stay focused on the most impactful opportunities\\u2014those that enhance your strengths, maximize your competitive advantage, and position you for lasting success in a dynamic market."',
        replace:
            '"The E-JUST housing office reviews every request, confirms your stay and helps with any changes to your booking."',
        count: 2,
        why: 'tablet/phone card 3 text',
    },
    // Template photos of roofers in the same section (card 2 and card 3
    // images, also shown on desktop while scrolling): use room photos
    {
        file: 'home-section-3-about.jsx',
        find: 'w2BwG6yB6KmcZ26YxEqVq42ezbw.png',
        replace: 'ShThCSk4CA8TzYm7mVxmH42w.jpg',
        count: 8,
        why: 'card 2 photo (roofers on a ladder) -> double room photo',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'NXF6qikncehbrpd8ja2u2VHE8M.png',
        replace: '7m9z7cdpwir00OvyIupWjkl5hU.jpg',
        count: 12,
        why: 'card 3 photo (roofer on a roof) -> suite photo',
    },

    // Guide pages: the big heading was never linked to the guide's title in
    // Framer, so every guide showed "E-JUST Guest House Guide". The page
    // passes the title as articleTitle (src/pages/ArticlePage.tsx).
    {
        file: 'article-section-1-blog-details.jsx',
        find: '{"E-JUST Guest House Guide"}',
        replace: '{props.articleTitle ?? "E-JUST Guest House Guide"}',
        count: 1,
        why: 'guide page heading shows the guide title',
    },

    // Guides list: hide the template's roofing article
    {
        file: 'blog-section-1-blog.jsx',
        find: 'select: [',
        replace: `${notTemplateArticle('UUEKiiQma')} select: [`,
        count: 1,
        why: 'guides list without the template article',
    },

    // Home page guides: every card had the first guide's title, author, date and
    // link typed in; use each guide's own, as the guides page does
    {
        file: 'home-section-7-blog.jsx',
        find: 'select: [',
        replace:
            `${notTemplateArticle('WPQ2YYso0')} select: [${['ypRnrcTVs', 'opDK3R51O', 'BR6VHpAss'].map((name) => `{ collection: "WPQ2YYso0", name: "${name}", type: "Identifier" }, `).join('')}`,
        count: 1,
        why: 'home guide cards: read title, author and date',
    },
    {
        file: 'home-section-7-blog.jsx',
        find: 'id: idWPQ2YYso02,',
        replace: 'id: idWPQ2YYso02, ypRnrcTVs: guideTitle, opDK3R51O: guideAuthor, BR6VHpAss: guideDate,',
        count: 1,
        why: 'home guide cards: title, author and date of each guide',
    },
    {
        file: 'home-section-7-blog.jsx',
        find: '"How to book a room at the E-JUST Guest House"',
        replace: 'guideTitle ?? ""',
        count: 1,
        why: 'home guide cards: title',
    },
    {
        file: 'home-section-7-blog.jsx',
        find: '"E-JUST Housing Office"',
        replace: 'guideAuthor ?? ""',
        count: 1,
        why: 'home guide cards: author',
    },
    {
        file: 'home-section-7-blog.jsx',
        find: '"Oct 25, 2026"',
        replace: 'guideDate ? new Date(guideDate).toLocaleDateString("en-US", { dateStyle: "medium", timeZone: "UTC" }) : ""',
        count: 1,
        why: 'home guide cards: date',
    },
    {
        file: 'home-section-7-blog.jsx',
        find: 'fkkeZhHQH: "how-to-book-a-room"',
        replace: 'fkkeZhHQH: fkkeZhHQHWPQ2YYso02',
        count: 3,
        why: 'home guide cards: link',
    },
    {
        file: 'home-section-7-blog.jsx',
        find: 'unresolvedPathSlugs: {',
        replace: 'unusedPathSlugs: {',
        count: 3,
        why: 'home guide cards: link not tied to the first guide',
    },

    // Scroll effects: the export lost the link between the effect and the empty
    // spacers that drive it, so the home cards stayed on "Online Booking" and the
    // photos on the Review page never moved
    {
        file: 'home-section-3-about.jsx',
        find: 'className={"framer-1n24ibl"}',
        replace: 'className={"framer-1n24ibl"} ref={ref1}',
        count: 1,
        why: 'home scrolling cards: spacer 1',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'ref: ZW416ZSxQ2,',
        replace: 'ref: ZW416ZSxQ2 ?? ref1,',
        count: 1,
        why: 'home scrolling cards: desktop card 1',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'className={"framer-odj50m"}',
        replace: 'className={"framer-odj50m"} ref={ref2}',
        count: 1,
        why: 'home scrolling cards: spacer 2',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'ref: tCQ7S6dKD2,',
        replace: 'ref: tCQ7S6dKD2 ?? ref2,',
        count: 1,
        why: 'home scrolling cards: desktop card 2',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'className={"framer-13a8sf1"}',
        replace: 'className={"framer-13a8sf1"} ref={ref3}',
        count: 1,
        why: 'home scrolling cards: spacer 3',
    },
    {
        file: 'home-section-3-about.jsx',
        find: 'ref: cKoBmLDtn2,',
        replace: 'ref: cKoBmLDtn2 ?? ref3,',
        count: 1,
        why: 'home scrolling cards: desktop card 3',
    },
    {
        file: CHUNKS,
        find: 'ClR4bL6zf: image2 ?? props.ClR4bL6zf,',
        replace: `ClR4bL6zf: image2 ?? props.ClR4bL6zf ?? ${photo('ShThCSk4CA8TzYm7mVxmH42w.jpg', 1024, 683)},`,
        count: 1,
        why: 'home scrolling cards: card 2 had no photo -> double room photo',
    },
    {
        file: 'review-section-1-hero.jsx',
        find: 'className={"framer-1m16pgn"}',
        replace: 'className={"framer-1m16pgn"} ref={ref1}',
        count: 1,
        why: 'review photos: spacer',
    },
    {
        file: 'review-section-1-hero.jsx',
        find: 'ref: FCN8Ftq902,',
        replace: 'ref: FCN8Ftq902 ?? ref1,',
        count: 1,
        why: 'review photos: desktop',
    },

    // "How it works" steps (Rooms, room, About and Review pages): the template's
    // workshop photos -> a room, a suite and the campus
    {
        file: CHUNKS,
        find: 'UIywzP_A4: image ?? props.UIywzP_A4 ??',
        replace:
            `UIywzP_A4: { "01": ${photo('91ZW7ZKUprpnHjCL5RWY4xaSgsY.jpg', 1024, 683)}, "02": ${photo('7m9z7cdpwir00OvyIupWjkl5hU.jpg', 1024, 683)}, "03": ${photo('3pdygEiS3IDUobrARN3O81ums.jpeg', 1280, 721)} }[props.Ak37AqdjY] ?? image ?? props.UIywzP_A4 ??`,
        count: 1,
        why: 'step photos',
    },

    // My Bookings: statuses added with the front desk. Also in
    // ../framer/MyBookings.tsx: paste that into Framer, then remove this.
    {
        file: CHUNKS,
        find: 'completed: { label: "Completed",',
        replace:
            'checked_in: { label: "Checked in", color: "#34C17B", note: "You are checked in. Enjoy your stay." }, checked_out: { label: "Checked out", color: "#9A9393", note: "Stay completed. Thank you for staying with us." }, no_show: { label: "No-show", color: "#FF8090", note: "You did not arrive for this stay. Please contact the housing office if this is a mistake." }, completed: { label: "Completed",',
        count: 1,
        why: 'My Bookings: checked in, checked out and no-show',
    },

    // Header: link to My Bookings once signed in, and the same link in the
    // phone menu, which had none (src/App.tsx passes data-signed-in)
    {
        file: 'header.jsx',
        find: 'webPageId: "fpZdBbP5K"',
        replace: 'webPageId: props["data-signed-in"] ? "Azm7DXD_M" : "fpZdBbP5K"',
        count: 1,
        why: 'header button link',
    },
    {
        file: 'header.jsx',
        find: 'kMo1RWb8Q: "sign in / sign up"',
        replace: 'kMo1RWb8Q: props["data-signed-in"] ? "my bookings" : "sign in / sign up"',
        count: 1,
        why: 'header button text',
    },
    {
        file: 'header.jsx',
        find: '</MotionDivWithFX>',
        replace:
            '{isDisplayed() && <div style={{ order: 6 }}>{_jsx(stdin_default2, { bPi4IaiRQ: false, id: "account", layoutId: "account", lVEmtUyC7: { webPageId: props["data-signed-in"] ? "Azm7DXD_M" : "fpZdBbP5K" }, mnWPnKmc0: JvjDccEab2y0vrb, ZZHX1Vyng: props["data-signed-in"] ? "my bookings" : "sign in / sign up" })}</div>}</MotionDivWithFX>',
        count: 1,
        why: 'phone menu: account link',
    },
    {
        file: 'header.jsx',
        find: 'top: -300px;',
        replace: 'top: -340px;',
        count: 1,
        why: 'phone menu: closed position, one line taller',
    },

    // Contact form: its button said "book now" (shared with the home form), and
    // an empty message was sent and refused
    {
        file: CHUNKS,
        find: 'children: "book now"',
        replace: 'children: props["data-label"] ?? "book now"',
        count: 1,
        why: 'form button text',
    },
    {
        file: 'contact-section-1-contact.jsx',
        find: 'id: "ExBawWoJ_",',
        replace: 'id: "ExBawWoJ_", "data-label": "send message",',
        count: 1,
        why: 'contact button text',
    },
    {
        file: 'contact-section-1-contact.jsx',
        find: 'type={"textarea"}',
        replace: 'type={"textarea"} {...{ required: true }}',
        count: 1,
        why: 'contact message is required',
    },
]
