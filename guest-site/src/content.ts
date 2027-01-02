// Saved copy of the room and article detail pages (rooms/:slug, blog/:slug).
//
// The pages read the live Framer CMS ("services-posts", "blog-posts"); this
// copy is shown while the CMS loads and if Framer's CDN cannot be reached.
// Keep it roughly in step with the Framer CMS: when you add or edit a room or
// article in Framer, update the matching entry below.

export type RoomContent = {
    slug: string
    name: string
    tagline: string
    description: string
    image: string
}

export type ArticleContent = {
    slug: string
    title: string
    author: string
    authorImage: string
    date: string
    readTime: string
    image: string
    html: string
}

// A sample article of the Framer template that is still in the Framer CMS.
// The guest site hides it; delete it in Framer, then remove this.
export const TEMPLATE_ARTICLE_SLUG = "revitalize-your-old-roof-with-a-breathtaking-new-design"

const EJUST_LOGO = "https://framerusercontent.com/images/GGDNTclJDZakCIf6i0fyljdVJt0.png"

export const ROOMS: RoomContent[] = [
    {
        slug: "single-room",
        name: "Single Room",
        tagline: "A quiet room of your own, right on campus.",
        description:
            "A private room for one guest, suited to visiting researchers, external examiners and short academic stays. Book online in minutes and pay at reception when you arrive.",
        image: "https://framerusercontent.com/images/91ZW7ZKUprpnHjCL5RWY4xaSgsY.jpg",
    },
    {
        slug: "double-room",
        name: "Double Room",
        tagline: "Room for two, minutes from every lecture hall.",
        description:
            "A room for two guests, for colleagues travelling together or visitors attending conferences, workshops and university events. Choose your dates and see the total price before you book.",
        image: "https://framerusercontent.com/images/ShThCSk4CA8TzYm7mVxmH42w.jpg",
    },
    {
        slug: "suite",
        name: "Suite",
        tagline: "Space to work, rest and settle in.",
        description:
            "More space to work and rest during longer visits, such as visiting professorships, research collaborations and multi-week programmes. Stays of up to 30 nights can be booked online.",
        image: "https://framerusercontent.com/images/7m9z7cdpwir00OvyIupWjkl5hU.jpg",
    },
    {
        slug: "vip-suite",
        name: "VIP Suite",
        tagline: "Hospitality for the university's guests.",
        description:
            "Our most spacious accommodation, reserved for official university guests and visiting delegations. Requests are reviewed and confirmed by the housing office.",
        image: "https://framerusercontent.com/images/tIc6uopraRNbTOac4IAspSCxfA.jpg",
    },
]

export const ARTICLES: ArticleContent[] = [
    {
        slug: "how-to-book-a-room",
        title: "How to book a room at the E-JUST Guest House",
        author: "E-JUST Housing Office",
        authorImage: EJUST_LOGO,
        date: "2026-10-25T00:00:00.000Z",
        readTime: "3 min read",
        image: "https://framerusercontent.com/images/91ZW7ZKUprpnHjCL5RWY4xaSgsY.jpg",
        html: `<p>Booking a room at the E-JUST Guest House takes a few minutes and replaces the old phone-call process. Here is how it works from start to finish.</p><h6>1. Create your account</h6><p>Select <strong>Sign in / Sign up</strong> at the top of any page and register with your name, email and a password of at least 8 characters. You only do this once.</p><h6>2. Choose your room and dates</h6><p>Open the <strong>Booking</strong> page, pick a room and select your check-in and check-out dates. The total price is calculated for you as you go: the number of nights multiplied by the nightly rate. A single booking can cover up to 30 nights.</p><h6>3. Add your details</h6><p>Enter a phone number so the housing office can reach you. E-JUST students and staff can add their university ID, and visitors can add a national ID or passport number. Use the special requests box for anything the office should know before you arrive.</p><h6>4. Send your request</h6><p>When you select <strong>Request booking</strong>, your booking is created with the status <em>Pending</em> and you receive a reference number. If the room is already taken for any of your nights, you will see a message straight away so you can pick different dates or another room.</p><h6>5. Wait for confirmation</h6><p>The housing office reviews each request and confirms it. You can follow the status at any time on the <strong>My Bookings</strong> page.</p><h6>6. Pay at reception</h6><p>Payment is made at reception when you arrive. To change or cancel a booking, contact the housing office.</p>`,
    },
    {
        slug: "booking-status-explained",
        title: "Your booking status, explained",
        author: "E-JUST Housing Office",
        authorImage: EJUST_LOGO,
        date: "2026-10-25T00:00:00.000Z",
        readTime: "2 min read",
        image: "https://framerusercontent.com/images/7m9z7cdpwir00OvyIupWjkl5hU.jpg",
        html: `<p>Every booking shows a status on your <strong>My Bookings</strong> page. Here is what each one means.</p><h6>Pending</h6><p>Your request has been received and the room is held for your dates while the housing office reviews it. Nobody else can book the same room for those nights.</p><h6>Confirmed</h6><p>The housing office has approved your stay. Bring your ID and pay at reception when you arrive.</p><h6>Not approved</h6><p>The housing office could not approve this request. The dates are released, and you are welcome to request different dates or another room.</p><h6>Cancelled</h6><p>The booking has been cancelled and the dates are free again. A cancelled booking cannot be reopened, so please make a new request if your plans change back.</p><h6>Completed</h6><p>Your stay is over and you have checked out. Thank you for staying with us.</p><h6>Back-to-back stays</h6><p>Check-out day and the next guest's check-in day can be the same date, so you can book a room starting on the day another guest leaves.</p>`,
    },
    {
        slug: "paying-for-your-stay",
        title: "Paying for your stay",
        author: "E-JUST Housing Office",
        authorImage: EJUST_LOGO,
        date: "2026-10-25T00:00:00.000Z",
        readTime: "2 min read",
        image: "https://framerusercontent.com/images/ShThCSk4CA8TzYm7mVxmH42w.jpg",
        html: `<p>Prices are shown in Egyptian pounds (EGP) and depend on the room you choose.</p><h6>How the price is calculated</h6><p>Your total is the number of nights multiplied by the room's nightly rate. The booking form shows the breakdown, for example <em>3 nights x 500 EGP = 1,500 EGP</em>, before you send your request, and the same total appears on your My Bookings page.</p><h6>When you pay</h6><p>No payment is taken online. Pay at reception when you arrive, once the housing office has confirmed your booking.</p><h6>Changes and cancellations</h6><p>If your dates change or you need to cancel, contact the housing office so the room can be released for other guests.</p>`,
    },
    {
        slug: "about-e-just",
        title: "Staying at E-JUST in New Borg El Arab",
        author: "E-JUST Housing Office",
        authorImage: EJUST_LOGO,
        date: "2026-10-25T00:00:00.000Z",
        readTime: "2 min read",
        image: "https://framerusercontent.com/images/xfOV9cPxl2uKJuG7znAg83UmWlE.jpeg",
        html: `<p>The Egypt-Japan University of Science and Technology (E-JUST) was established in 2009 under a bilateral agreement between the governments of Egypt and Japan, and welcomed its first students in 2010.</p><h6>Where we are</h6><p>The university is in New Borg El Arab City, west of Alexandria. Postal address: P.O. Box 179, New Borg El-Arab City, Postal Code 21934, Alexandria, Egypt.</p><h6>Who the Guest House is for</h6><p>The Guest House hosts visiting academics, researchers, examiners, conference participants and other guests of the university, so they can stay close to lectures, labs and meetings.</p><h6>Before you travel</h6><p>Book your room online, then contact the housing office if you need help planning your arrival. More information about the university is available at <a href="https://www.ejust.edu.eg">ejust.edu.eg</a>.</p>`,
    },
]
