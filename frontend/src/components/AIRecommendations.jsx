import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api, money, when } from '../services/api.js';

export default function AIRecommendations({ module = 'all', limit = 4 }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let unmounted = false;
    api.get(`/ai/recommendations?module=${module}&limit=${limit}`)
      .then((res) => {
        if (!unmounted) setData(res.data);
      })
      .catch((err) => {
        if (!unmounted) setError(err.message || 'Could not load recommendations');
      })
      .finally(() => {
        if (!unmounted) setLoading(false);
      });

    return () => { unmounted = true; };
  }, [module, limit]);

  if (loading) {
    return (
      <div className="panel ai-recs-panel">
        <div className="page-loading">
          <span className="ai-spinner" /> Curating grounded recommendations for you...
        </div>
      </div>
    );
  }

  if (error || !data) {
    return null; // non-critical UI enhancement
  }

  const { products = [], events = [], hotels = [], reasons = [] } = data;
  const hasItems = products.length > 0 || events.length > 0 || hotels.length > 0;

  if (!hasItems) return null;

  return (
    <section className="panel ai-recs-panel" aria-label="Personalized Recommendations">
      <div className="section-head">
        <div className="ai-recs-title-group">
          <span className="ai-sparkle-icon" aria-hidden="true">✨</span>
          <h2>Recommended for You</h2>
        </div>
        {reasons.length > 0 && (
          <span className="ai-reason-pill">{reasons[0]}</span>
        )}
      </div>

      <div className="ai-recs-container">
        {/* Recommended Products */}
        {products.length > 0 && (
          <div className="ai-recs-sector">
            <h3 className="ai-recs-subtitle">Curated Products</h3>
            <div className="ai-recs-grid">
              {products.slice(0, 3).map((p) => (
                <Link key={p.id} to={`/retail/products/${p.id}`} className="ai-rec-card mod-retail">
                  <span className="ai-rec-cat">{p.category}</span>
                  <strong className="ai-rec-name">{p.name}</strong>
                  <span className="ai-rec-price">{money(p.price)}</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Recommended Events */}
        {events.length > 0 && (
          <div className="ai-recs-sector">
            <h3 className="ai-recs-subtitle">Upcoming Events & Concerts</h3>
            <div className="ai-recs-grid">
              {events.slice(0, 2).map((e) => (
                <Link key={e.id} to={`/entertainment/events/${e.id}`} className="ai-rec-card mod-entertainment">
                  <span className="ai-rec-cat">{e.category} • {e.city}</span>
                  <strong className="ai-rec-name">{e.title}</strong>
                  <span className="ai-rec-meta">{when(e.startsAt)}</span>
                  <span className="ai-rec-price">From {money(e.minPrice)}</span>
                </Link>
              ))}
            </div>
          </div>
        )}

        {/* Recommended Hotels */}
        {hotels.length > 0 && (
          <div className="ai-recs-sector">
            <h3 className="ai-recs-subtitle">Luxury Stays & Getaways</h3>
            <div className="ai-recs-grid">
              {hotels.slice(0, 2).map((h) => (
                <Link key={h.id} to="/hospitality" className="ai-rec-card mod-hospitality">
                  <span className="ai-rec-cat">{h.location}</span>
                  <strong className="ai-rec-name">{h.name}</strong>
                  <span className="ai-rec-price">From {money(h.minPrice)}/night</span>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

