import { Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { ModuleNav } from '../../components/Common.jsx';

export default function ManageLayout() {
  const { user } = useAuth();
  const items = [];
  if (user.roles.some((r) => ['admin', 'hospitality_operator'].includes(r))) items.push(['/manage/hospitality', 'Hotels and bookings']);
  if (user.roles.some((r) => ['admin', 'event_operator'].includes(r))) items.push(['/manage/events', 'Events and attendees']);
  if (user.roles.some((r) => ['admin', 'retail_operator'].includes(r))) items.push(['/manage/retail', 'Store: orders and stock']);
  if (user.roles.some((r) => ['admin', 'finance_operator'].includes(r))) items.push(['/manage/finance', 'Finance oversight']);
  return (
    <>
      <h1>Manage</h1>
      <p className="muted lead">{user.roles.includes('admin') ? 'You can manage every listing as an administrator.' : 'You can manage the listings assigned to you.'}</p>
      <ModuleNav module="manage" items={items} />
      <Outlet />
    </>
  );
}
