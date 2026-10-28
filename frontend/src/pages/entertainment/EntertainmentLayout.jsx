import { Outlet } from 'react-router-dom';
import { ModuleNav } from '../../components/Common.jsx';

export default function EntertainmentLayout() {
  return (
    <div className="mod-entertainment">
      <h1 className="mod-entertainment module-title">Entertainment</h1>
      <ModuleNav module="entertainment" items={[['/entertainment', 'Events', true], ['/entertainment/tickets', 'My tickets']]} />
      <Outlet />
    </div>
  );
}
