import React, { useState, useEffect } from 'react';
import { api, money } from '../services/api.js';

export default function AIInsights() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let unmounted = false;
    api.get('/ai/insights')
      .then((res) => {
        if (!unmounted) setData(res.data);
      })
      .catch((err) => {
        if (!unmounted) setError(err.message || 'Could not load insights');
      })
      .finally(() => {
        if (!unmounted) setLoading(false);
      });

    return () => { unmounted = true; };
  }, []);

  if (loading) {
    return (
      <div className="panel ai-insights-panel">
        <div className="page-loading">
          <span className="ai-spinner" /> Generating financial and super-app insights...
        </div>
      </div>
    );
  }

  if (error || !data) return null;

  const { notice, summary, superAppEngagement, tips = [] } = data;

  return (
    <section className="panel ai-insights-panel" aria-label="AI Spending & Activity Insights">
      <div className="section-head">
        <div className="ai-recs-title-group">
          <span className="ai-sparkle-icon" aria-hidden="true">📊</span>
          <h2>AI Spending & Activity Insights</h2>
        </div>
        <span className="ai-sim-badge" title={notice}>
          Simulated Finance Demo
        </span>
      </div>

      <div className="ai-insights-grid">
        {/* Monthly Spending & Category Breakdown */}
        <div className="ai-insight-card">
          <div className="ai-card-stat-header">
            <div>
              <span className="muted small">This Month's Spending (Simulated)</span>
              <div className="ai-stat-big">{money(summary.currentTotal)}</div>
            </div>
            {summary.topCategory && summary.topCategory !== 'None' && (
              <div className="ai-badge-top-cat">
                Top: <strong>{summary.topCategory}</strong>
              </div>
            )}
          </div>

          <div className="ai-category-bars">
            {summary.categoryBreakdown?.slice(0, 4).map((c, idx) => (
              <div key={idx} className="ai-cat-bar-item">
                <div className="ai-cat-bar-labels">
                  <span>{c.name}</span>
                  <span className="muted">{money(c.amount)} ({c.percentage}%)</span>
                </div>
                <div className="ai-progress-track">
                  <div
                    className="ai-progress-fill"
                    style={{ width: `${Math.min(c.percentage, 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Super App Engagement Stats */}
        <div className="ai-insight-card">
          <span className="muted small">Super App Connected Activity</span>
          <div className="ai-engagement-stats">
            <div className="ai-eng-box mod-hospitality">
              <span className="ai-eng-num">{superAppEngagement.activeHotelBookings}</span>
              <span className="ai-eng-label">Active Stays</span>
            </div>
            <div className="ai-eng-box mod-entertainment">
              <span className="ai-eng-num">{superAppEngagement.activeEventReservations}</span>
              <span className="ai-eng-label">Event Tickets</span>
            </div>
            <div className="ai-eng-box mod-retail">
              <span className="ai-eng-num">{superAppEngagement.retailOrders}</span>
              <span className="ai-eng-label">Store Orders</span>
            </div>
          </div>

          {/* AI Tips */}
          {tips.length > 0 && (
            <div className="ai-tips-container">
              {tips.map((t, idx) => (
                <div key={idx} className="ai-tip-box">
                  <strong>{t.title}</strong>
                  <p className="small muted">{t.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

