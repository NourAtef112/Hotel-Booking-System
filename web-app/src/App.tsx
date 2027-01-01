import { Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { NotificationProvider } from './contexts/NotificationContext'
import { ThemeProvider } from './contexts/ThemeContext'
import PrivateRoute from './components/PrivateRoute'
import RequirePerm from './components/RequirePerm'
import AdminLayout from './layouts/AdminLayout'
import { landingPath } from './lib/permissions'
import Login from './pages/admin/Login'
import Bookings from './pages/admin/Bookings'
import Calendar from './pages/admin/Calendar'
import Guests from './pages/admin/Guests'
import Housekeeping from './pages/admin/Housekeeping'
import Maintenance from './pages/admin/Maintenance'
import Messages from './pages/admin/Messages'
import NightAudit from './pages/admin/NightAudit'
import Overview from './pages/admin/Overview'
import FrontDesk from './pages/admin/FrontDesk'
import Rooms from './pages/admin/Rooms'
import Staff from './pages/admin/Staff'
import Audit from './pages/admin/Audit'
import Print from './pages/admin/Print'
import Reports from './pages/admin/Reports'
import type { Perm } from './types/staff'

const BOARD: Perm[] = ['bookings.view', 'rooms.view']

function Landing() {
  const { me } = useAuth()
  return <Navigate to={landingPath(me)} replace />
}

export default function App() {
  return (
    <ThemeProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route element={<PrivateRoute />}>
          <Route path="/admin/print/:kind/:id" element={<AuthProvider><Print /></AuthProvider>} />
          {/* Notifications poll the admin API, so they only run behind the auth guard. */}
          <Route
            element={
              <AuthProvider>
                <NotificationProvider>
                  <AdminLayout />
                </NotificationProvider>
              </AuthProvider>
            }
          >
            <Route path="/admin/overview" element={<RequirePerm perms={BOARD}><Overview /></RequirePerm>} />
            <Route path="/admin/front-desk" element={<RequirePerm perms={BOARD}><FrontDesk /></RequirePerm>} />
            <Route path="/admin/bookings" element={<RequirePerm perms={BOARD}><Bookings /></RequirePerm>} />
            <Route path="/admin/rooms" element={<RequirePerm perms={BOARD}><Rooms /></RequirePerm>} />
            <Route path="/admin/calendar" element={<RequirePerm perms={BOARD}><Calendar /></RequirePerm>} />
            <Route path="/admin/guests" element={<RequirePerm perms={['guests.view', 'rooms.view']}><Guests /></RequirePerm>} />
            <Route path="/admin/housekeeping" element={<RequirePerm perms={BOARD}><Housekeeping /></RequirePerm>} />
            <Route path="/admin/maintenance" element={<RequirePerm perms={['maintenance.view', 'rooms.view']}><Maintenance /></RequirePerm>} />
            <Route path="/admin/messages" element={<RequirePerm perms={['messages.view']}><Messages /></RequirePerm>} />
            <Route path="/admin/night-audit" element={<RequirePerm perms={['night_audit.view']}><NightAudit /></RequirePerm>} />
            <Route path="/admin/reports" element={<RequirePerm perms={['reports.view']}><Reports /></RequirePerm>} />
            <Route path="/admin/audit" element={<RequirePerm perms={['audit.view']}><Audit /></RequirePerm>} />
            <Route path="/admin/staff" element={<RequirePerm perms={['staff.manage']}><Staff /></RequirePerm>} />
            <Route path="/admin" element={<Landing />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    </ThemeProvider>
  )
}
