import { Outlet } from 'react-router-dom';
import SimulatedBanner from '../../components/SimulatedBanner.jsx';
import { ModuleNav } from '../../components/Common.jsx';

// PRD 7.1 / 14.2: the SIMULATED notice is on every finance screen, not just the wallet.
export default function FinanceLayout() {
  return (
    <div className="mod-finance">
      <SimulatedBanner />
      <h1 className="module-title">Finance</h1>
      <ModuleNav module="finance" items={[['/finance', 'Overview', true], ['/finance/expenses', 'Expenses'], ['/finance/wallet', 'Demo wallet']]} />
      <Outlet />
    </div>
  );
}
