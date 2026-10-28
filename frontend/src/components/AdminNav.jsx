import { NavLink } from 'react-router-dom';

export default function AdminNav() {
  return (
    <nav aria-label="Admin" className="subnav">
      <NavLink to="/admin" end>Overview</NavLink>
      <NavLink to="/admin/users">Users and roles</NavLink>
      <NavLink to="/admin/audit">Audit log</NavLink>
    </nav>
  );
}
