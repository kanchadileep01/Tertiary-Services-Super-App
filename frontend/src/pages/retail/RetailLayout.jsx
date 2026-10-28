import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { api } from '../../services/api.js';
import { ModuleNav } from '../../components/Common.jsx';

export default function RetailLayout() {
  const [count, setCount] = useState(0);
  const location = useLocation();
  useEffect(() => {
    const refresh = () => api.get('/cart').then((r) => setCount(r.data.itemCount)).catch(() => {});
    refresh();
    window.addEventListener('tssa:cart', refresh);
    return () => window.removeEventListener('tssa:cart', refresh);
  }, [location.pathname]);

  return (
    <div className="mod-retail">
      <h1 className="module-title">Retail</h1>
      <ModuleNav module="retail" items={[['/retail', 'Shop', true], ['/retail/cart', count ? `Cart (${count})` : 'Cart'], ['/retail/orders', 'My orders']]} />
      <Outlet />
    </div>
  );
}
