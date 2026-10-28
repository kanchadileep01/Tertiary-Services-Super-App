import { useEffect, useState } from 'react';
import { api } from '../services/api.js';
import AdminNav from '../components/AdminNav.jsx';

const CARDS = [
  ['users', 'Active users'], ['activeListings', 'Active listings'], ['bookings', 'Hotel bookings'],
  ['reservations', 'Event reservations'], ['orders', 'Orders'], ['demoTransactions', 'Demo transactions'],
];

export default function AdminOverview() {
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get('/admin/summary').then((r) => setS(r.data)).catch((e) => setError(e.message)); }, []);

  return (
    <>
      <h1>Admin</h1>
      <AdminNav />
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="stats">
        {CARDS.map(([k, label]) => (
          <div key={k} className="stat"><span className="stat-num">{s ? s[k] : '…'}</span><span className="stat-label">{label}</span></div>
        ))}
      </div>
      <p className="muted small">Totals are counted live from the database.</p>
    </>
  );
}
