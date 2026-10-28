import { Navigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';

export default function ManageHome() {
  const { user } = useAuth();
  const r = user.roles;
  if (r.includes('hospitality_operator') || r.includes('admin')) return <Navigate to="/manage/hospitality" replace />;
  if (r.includes('event_operator')) return <Navigate to="/manage/events" replace />;
  if (r.includes('retail_operator')) return <Navigate to="/manage/retail" replace />;
  if (r.includes('finance_operator')) return <Navigate to="/manage/finance" replace />;
  return <p className="empty">You don’t manage any service yet.</p>;
}
