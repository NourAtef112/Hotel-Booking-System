import ReactDOM from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { sendFramerFormsToApi } from './contactForm'

// Booking, sign-in and My Bookings call the housing API at this address.
// Empty (the default) means the same origin: nginx forwards /api to the
// backend in production, and the Vite dev server proxies it locally.
// The Framer components read window.EJUST_API_BASE instead of the API URL
// typed into Framer, so the same export works on any server.
;(window as any).EJUST_API_BASE = import.meta.env.VITE_API_BASE_URL ?? ''
sendFramerFormsToApi((window as any).EJUST_API_BASE)

// No <StrictMode>: unframer advises against it because it breaks some
// Framer animations.
ReactDOM.createRoot(document.getElementById('root')!).render(
    <BrowserRouter>
        <App />
    </BrowserRouter>,
)
