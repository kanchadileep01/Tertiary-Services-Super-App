import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, money } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { MODULES } from '../modules.js';
import ActivityList from '../components/ActivityList.jsx';
import AISearchBar from '../components/AISearchBar.jsx';
import AIRecommendations from '../components/AIRecommendations.jsx';
import AIInsights from '../components/AIInsights.jsx';

export default function Dashboard() {
  const { user } = useAuth();
  const [s, setS] = useState(null);

  useEffect(() => { api.get('/dashboard/summary').then((r) => setS(r.data)).catch(() => setS(false)); }, []);

  const stat = {
    hospitality: s ? `${s.activeBookings} active booking${s.activeBookings === 1 ? '' : 's'}` : '…',
    finance: s ? `${money(s.demoBalance, s.currency)} demo balance` : '…',
    entertainment: s ? `${s.activeTickets} reserved ticket${s.activeTickets === 1 ? '' : 's'}` : '…',
    retail: s ? `${s.openOrders} open order${s.openOrders === 1 ? '' : 's'}` : '…',
  };

  return (
    <>
      <h1>Hello, {user.name.split(' ')[0]}</h1>
      <p className="muted lead">Everything you’ve booked, bought, and tracked, in one place.</p>

      {/* Global AI Smart Search */}
      <section className="dashboard-ai-search">
        <AISearchBar />
      </section>

      <section aria-label="Services" className="modules">
        {MODULES.map((m) => (
          <Link key={m.key} to={m.path} className={`module-tile mod-${m.key}`}>
            <span className="module-name">{m.label}</span>
            <span className="module-blurb">{m.blurb}</span>
            <span className="module-stat">{stat[m.key]}</span>
          </Link>
        ))}
      </section>
      {s === false && <p className="form-error" role="alert">Couldn’t load your summary. Refresh to try again.</p>}

      {/* AI Recommendations */}
      <AIRecommendations />

      {/* AI Insights */}
      <AIInsights />

      <section>
        <div className="section-head">
          <h2>Recent activity</h2>
          <Link to="/activity">See all</Link>
        </div>
        <ActivityList limit={8} />
      </section>
    </>
  );
}
