import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { getToken, isTokenExpired, loginUrl } from '../lib/auth'

export default function PrivateRoute() {
  const location = useLocation()
  const token = getToken()

  if (isTokenExpired(token)) {
    // Had a token that is now dead → say so on the login page; never had one → plain login.
    // Rendering must stay side-effect free (StrictMode renders twice), so the dead
    // token is cleared by the login page, not here.
    return <Navigate to={loginUrl(token ? 'expired' : undefined, location.pathname + location.search)} replace />
  }
  return <Outlet />
}
