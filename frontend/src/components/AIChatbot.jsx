import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import AIChatWindow from './AIChatWindow.jsx';

export default function AIChatbot() {
  const [isOpen, setIsOpen] = useState(false);
  const location = useLocation();

  // Detect active module from path
  const path = location.pathname.toLowerCase();
  let moduleContext = 'general';
  if (path.includes('/hospitality')) moduleContext = 'hospitality';
  else if (path.includes('/entertainment')) moduleContext = 'entertainment';
  else if (path.includes('/retail')) moduleContext = 'retail';
  else if (path.includes('/finance')) moduleContext = 'finance';

  return (
    <div className="ai-chatbot-root">
      {isOpen ? (
        <AIChatWindow
          moduleContext={moduleContext}
          onClose={() => setIsOpen(false)}
        />
      ) : (
        <button
          className="ai-fab-btn"
          onClick={() => setIsOpen(true)}
          aria-label="Open AI Assistant"
          title="TSSA AI Assistant"
        >
          <span className="ai-fab-sparkle">✨</span>
          <span className="ai-fab-text">AI Concierge</span>
        </button>
      )}
    </div>
  );
}

