import { MODULES } from '../modules.js';

// Shared frame for public auth screens: the pitch on one side, the form on the other.
export default function AuthShell({ title, subtitle, children }) {
  return (
    <div className="auth">
      <aside className="auth-aside">
        <p className="auth-brand"><span className="brand-mark" aria-hidden="true" /> Tertiary Services Super App</p>
        <h2>One login for stays, money, events, and shopping.</h2>
        <ul className="auth-modules">
          {MODULES.map((m) => (
            <li key={m.key} className={`mod-${m.key}`}><strong>{m.label}</strong> <span>{m.blurb}</span></li>
          ))}
        </ul>
        <p className="auth-note">Student prototype. Payments and finance are simulated; no real money moves.</p>
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-card">
          <h1>{title}</h1>
          {subtitle && <p className="muted">{subtitle}</p>}
          {children}
        </div>
      </main>
    </div>
  );
}
