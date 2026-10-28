import { Outlet } from 'react-router-dom';
import { ModuleNav } from '../../components/Common.jsx';

export default function HospitalityLayout() {
  return (
    <div className="mod-hospitality">
      <h1 className="mod-hospitality module-title">Hospitality</h1>
      <ModuleNav module="hospitality" items={[['/hospitality', 'Find a room', true], ['/hospitality/bookings', 'My bookings']]} />
      <Outlet />
    </div>
  );
}
