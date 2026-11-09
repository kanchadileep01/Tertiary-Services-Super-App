import { useEffect, useState } from 'react';
import { NavLink, Outlet, Link, useLocation } from 'react-router-dom';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { MODULES } from '../modules.js';
import AIChatbot from './AIChatbot.jsx';

export default function Layout() {
  const { user, isAdmin, logout } = useAuth();
  const location = useLocation();
  const [unread, setUnread] = useState(0);
  const canManage = user.roles.some((r) => ['admin', 'hospitality_operator', 'event_operator', 'retail_operator', 'finance_operator'].includes(r));

  useEffect(() => {
    const refresh = () => api.get('/notifications?pageSize=1').then((r) => setUnread(r.meta.unread)).catch(() => {});
    refresh();
    window.addEventListener('tssa:notifications', refresh);
    return () => window.removeEventListener('tssa:notifications', refresh);
  }, [location.pathname]);

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand" aria-label="TSSA home">
            <span className="brand-mark" aria-hidden="true" />
            <span>TSSA</span>
          </Link>
          <nav aria-label="Main" className="nav">
            <NavLink to="/" end>Dashboard</NavLink>
            {MODULES.map((m) => (
              <NavLink key={m.key} to={m.path} className={`mod-${m.key}`}>{m.label}</NavLink>
            ))}
            <NavLink to="/activity">Activity</NavLink>
            {canManage && <NavLink to="/manage">Manage</NavLink>}
            {isAdmin && <NavLink to="/admin">Admin</NavLink>}
          </nav>
          <div className="account">
            <Link to="/notifications" className="bell" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
              {unread > 0 && <span className="bell-count">{unread > 9 ? '9+' : unread}</span>}
            </Link>
            <Link to="/profile" className="account-name">{user.name}</Link>
            <button className="btn btn-quiet" onClick={logout}>Sign out</button>
          </div>
        </div>
      </header>
      <main id="main" className="page">
        <Outlet />
      </main>
      <AIChatbot />
    </>
  );
}
