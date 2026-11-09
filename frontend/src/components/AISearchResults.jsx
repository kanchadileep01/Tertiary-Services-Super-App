import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { money, when } from '../services/api.js';

export default function AISearchResults({ results, loading, error, onClose }) {
  const [activeTab, setActiveTab] = useState('all');

  if (loading) {
    return (
      <div className="ai-search-results-panel">
        <div className="page-loading">
          <span className="ai-spinner" /> Finding real records across Hospitality, Entertainment, Retail, and Finance...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="ai-search-results-panel">
        <div className="form-error">{error}</div>
      </div>
    );
  }

  if (!results) return null;

  const { query, filters, hospitality = [], entertainment = [], retail = [], finance = [], totalCount } = results;

  const tabs = [
    { key: 'all', label: `All (${totalCount})` },
    { key: 'hospitality', label: `Hotels (${hospitality.length})` },
    { key: 'entertainment', label: `Events (${entertainment.length})` },
    { key: 'retail', label: `Products (${retail.length})` },
    { key: 'finance', label: `Expenses (${finance.length})` },
  ];

  return (
    <div className="ai-search-results-panel" role="region" aria-label="AI Search Results">
      <div className="ai-results-header">
        <div>
          <h3>Smart Search Results</h3>
          <p className="small muted">
            Query: <strong>"{query}"</strong>
            {filters?.location && ` • Location: ${filters.location}`}
            {filters?.budgetMax && ` • Max Budget: ${money(filters.budgetMax)}`}
          </p>
        </div>
        {onClose && (
          <button className="btn btn-quiet btn-sm" onClick={onClose} aria-label="Close search results">
            ✕ Close
          </button>
        )}
      </div>

      <div className="ai-results-tabs">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`ai-tab-btn ${activeTab === t.key ? 'active' : ''}`}
            onClick={() => setActiveTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {totalCount === 0 ? (
        <div className="empty">
          No records found matching "{query}". Try checking your spelling or adjusting budget limits.
        </div>
      ) : (
        <div className="ai-results-grid">
          {/* Hospitality Results */}
          {(activeTab === 'all' || activeTab === 'hospitality') && hospitality.length > 0 && (
            <div className="ai-sector-group">
              <h4 className="ai-sector-title mod-hospitality">🏨 Hospitality & Stays</h4>
              <div className="ai-cards-list">
                {hospitality.map((h) => (
                  <div key={h.id} className="ai-result-card mod-hospitality">
                    <div className="ai-card-main">
                      <span className="ai-card-subtitle">{h.propertyName}</span>
                      <strong className="ai-card-title">{h.roomType}</strong>
                      <span className="ai-card-meta">📍 {h.location} • Max {h.capacity} guests</span>
                      {h.amenities?.length > 0 && (
                        <div className="ai-amenities-tags">
                          {h.amenities.map((a, i) => (
                            <span key={i} className="ai-tag">{a.trim()}</span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="ai-card-side">
                      <span className="ai-card-price">{money(h.price)} <small>/ night</small></span>
                      <Link to={`/hospitality/rooms/${h.id}`} className="btn btn-sm btn-primary">
                        View Room
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Entertainment Results */}
          {(activeTab === 'all' || activeTab === 'entertainment') && entertainment.length > 0 && (
            <div className="ai-sector-group">
              <h4 className="ai-sector-title mod-entertainment">🎟️ Entertainment & Events</h4>
              <div className="ai-cards-list">
                {entertainment.map((e) => (
                  <div key={e.id} className="ai-result-card mod-entertainment">
                    <div className="ai-card-main">
                      <span className="ai-card-subtitle">{e.category} • {e.city}</span>
                      <strong className="ai-card-title">{e.title}</strong>
                      <span className="ai-card-meta">📅 {when(e.startsAt)} @ {e.venue}</span>
                    </div>
                    <div className="ai-card-side">
                      <span className="ai-card-price">From {money(e.minPrice)}</span>
                      <Link to={`/entertainment/events/${e.id}`} className="btn btn-sm btn-primary">
                        View Tickets
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Retail Results */}
          {(activeTab === 'all' || activeTab === 'retail') && retail.length > 0 && (
            <div className="ai-sector-group">
              <h4 className="ai-sector-title mod-retail">🛍️ Retail & Store</h4>
              <div className="ai-cards-list">
                {retail.map((p) => (
                  <div key={p.id} className="ai-result-card mod-retail">
                    <div className="ai-card-main">
                      <span className="ai-card-subtitle">{p.category} • SKU: {p.sku}</span>
                      <strong className="ai-card-title">{p.name}</strong>
                      <span className="ai-card-meta">
                        {p.inStock ? (
                          <span className="badge-instock">In Stock</span>
                        ) : (
                          <span className="badge-outstock">Out of stock</span>
                        )}
                      </span>
                    </div>
                    <div className="ai-card-side">
                      <span className="ai-card-price">{money(p.price)}</span>
                      <Link to={`/retail/products/${p.id}`} className="btn btn-sm btn-primary">
                        View Product
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Finance Results */}
          {(activeTab === 'all' || activeTab === 'finance') && finance.length > 0 && (
            <div className="ai-sector-group">
              <h4 className="ai-sector-title mod-finance">💳 Finance & Personal Expenses</h4>
              <div className="ai-cards-list">
                {finance.map((f) => (
                  <div key={f.id} className="ai-result-card mod-finance">
                    <div className="ai-card-main">
                      <span className="ai-card-subtitle">{f.category} • {f.date}</span>
                      <strong className="ai-card-title">{f.description || 'Expense'}</strong>
                      <span className="ai-sim-badge">Simulated Demo Record</span>
                    </div>
                    <div className="ai-card-side">
                      <span className="ai-card-price">{money(f.amount, f.currency)}</span>
                      <Link to="/finance/expenses" className="btn btn-sm btn-quiet">
                        Manage Expenses
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

