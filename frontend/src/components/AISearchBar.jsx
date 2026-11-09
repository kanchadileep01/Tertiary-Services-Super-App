import React, { useState, useEffect, useRef } from 'react';
import { api } from '../services/api.js';
import AISearchResults from './AISearchResults.jsx';

export default function AISearchBar({ onResultsChange }) {
  const [query, setQuery] = useState('');
  const [selectedModule, setSelectedModule] = useState('all');
  const [suggestions, setSuggestions] = useState([]);
  const [history, setHistory] = useState([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [results, setResults] = useState(null);

  const containerRef = useRef(null);

  useEffect(() => {
    // Close dropdown on click outside
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Fetch search history on focus
  const handleFocus = async () => {
    setShowDropdown(true);
    if (!query) {
      try {
        const res = await api.get('/ai/search/history?limit=5');
        setHistory(res.data?.history || []);
      } catch {
        // quiet ignore
      }
    }
  };

  const handleClearHistory = async () => {
    try {
      await api.delete('/ai/search/history');
      setHistory([]);
    } catch (err) {
      setError('Unable to clear search history. Please try again.');
    }
  };

  // Debounced autocomplete suggestions
  useEffect(() => {
    if (!query || query.trim().length < 2) {
      setSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/ai/search/suggest?q=${encodeURIComponent(query.trim())}`);
        setSuggestions(res.data?.suggestions || []);
      } catch {
        setSuggestions([]);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query]);

  const handleSearch = async (searchTerm) => {
    const term = (searchTerm || query).trim();
    if (!term) return;

    setShowDropdown(false);
    setLoading(true);
    setError(null);

    try {
      const res = await api.post('/ai/search', {
        query: term,
        module: selectedModule,
      });
      setResults(res.data);
      if (onResultsChange) onResultsChange(res.data);
    } catch (err) {
      setError(err.message || 'Smart search could not be completed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSearch();
    } else if (e.key === 'Escape') {
      setShowDropdown(false);
    }
  };

  return (
    <div className="ai-search-wrapper" ref={containerRef}>
      <div className="ai-search-bar-container">
        <div className="ai-search-input-group">
          <span className="ai-search-sparkle-icon" aria-hidden="true">✨</span>
          <input
            type="search"
            className="ai-search-input"
            placeholder="AI Smart Search (e.g. 'Hotels in Mumbai under ₹15,000', 'kurtas', 'concerts in Delhi')..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setShowDropdown(true);
            }}
            onFocus={handleFocus}
            onKeyDown={handleKeyDown}
            aria-label="AI Global Smart Search"
          />

          <select
            className="ai-search-module-select"
            value={selectedModule}
            onChange={(e) => setSelectedModule(e.target.value)}
            aria-label="Filter search module"
          >
            <option value="all">All Sectors</option>
            <option value="hospitality">Hospitality</option>
            <option value="entertainment">Entertainment</option>
            <option value="retail">Retail</option>
            <option value="finance">Finance</option>
          </select>

          <button
            type="button"
            className="btn btn-primary ai-search-btn"
            onClick={() => handleSearch()}
            disabled={loading || !query.trim()}
          >
            {loading ? 'Searching...' : 'Search'}
          </button>
        </div>

        {/* Dropdown with Autocomplete & Search History */}
        {showDropdown && (suggestions.length > 0 || history.length > 0) && (
          <div className="ai-search-dropdown" role="listbox">
            {suggestions.length > 0 && (
              <div className="ai-dropdown-section">
                <span className="ai-dropdown-heading">Suggestions</span>
                {suggestions.map((s, idx) => (
                  <div
                    key={idx}
                    className="ai-dropdown-item"
                    role="option"
                    aria-selected="false"
                    onClick={() => {
                      setQuery(s.text);
                      handleSearch(s.text);
                    }}
                  >
                    <span className="ai-item-type badge">{s.type}</span>
                    <span className="ai-item-text">{s.text}</span>
                    <span className="ai-item-mod muted small">in {s.module}</span>
                  </div>
                ))}
              </div>
            )}

            {!query && history.length > 0 && (
              <div className="ai-dropdown-section">
                <div className="ai-dropdown-header">
                  <span className="ai-dropdown-heading">Recent Searches</span>

                  <button
                    type="button"
                    className="ai-clear-history-btn"
                    onClick={handleClearHistory}
                  >
                    <span aria-hidden="true">✕</span> Clear All
                  </button>
                </div>

                {history.map((h) => (
                  <div
                    key={h.id}
                    className="ai-dropdown-item"
                    role="option"
                    aria-selected="false"
                    onClick={() => {
                      setQuery(h.query);
                      handleSearch(h.query);
                    }}
                  >
                    <span className="ai-history-icon">🕒</span>
                    <span className="ai-item-text">{h.query}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Render structured search results inline if search was executed */}
      {results && (
        <AISearchResults
          results={results}
          loading={loading}
          error={error}
          onClose={() => setResults(null)}
        />
      )}
    </div>
  );
}

