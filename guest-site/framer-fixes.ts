// Corrections applied to the generated Framer code at build time.
//
// The Framer design still contains leftover template content (roofing text and
// photos) in its phone and tablet variants, which the live Framer site shows
// too. These replacements fix it in the guest site without editing the files
// in src/framer, so a fresh `npm run framer` export never silently loses them:
// if a replacement no longer finds its text, the build stops and says which.
//
// Each entry: the generated file, the exact text to find, its replacement, and
// how many times it must occur.

export type FramerFix = { file: string; find: string; replace: string; count: number; why: string }

// Text in the generated files is written with \u escapes, as below
const ONLINE_BOOKING_TEXT =
    'Our platform lets you reserve your room in minutes \\u2014 no phone calls, no waiting.'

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
]
