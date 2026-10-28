import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';

// UI convenience only. The real authorization check always happens on the API.
export default function ProtectedRoute({ role, roles }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <p className="page-loading" role="status">Loading…</p>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  const need = roles || (role ? [role] : null);
  if (need && !need.some((r) => user.roles.includes(r))) {
    return (
      <div className="page narrow">
        <h1>You don’t have access to this page</h1>
        <p className="muted">This area is restricted. If you need access, ask an administrator.</p>
      </div>
    );
  }
  return <Outlet />;
}
