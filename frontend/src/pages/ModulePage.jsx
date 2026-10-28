import SimulatedBanner from '../components/SimulatedBanner.jsx';

// Phase 1 shell: each module has a routed, access-controlled home. Real screens arrive in Phases 2-4.
export default function ModulePage({ module: m }) {
  return (
    <>
      {m.key === 'finance' && <SimulatedBanner />}
      <h1 className={`mod-${m.key} module-title`}>{m.label}</h1>
      <p className="muted lead">{m.blurb}.</p>
      <div className="coming">
        <p><strong>Coming in {m.phase}.</strong> This service is signed in with your one TSSA account and will include:</p>
        <ul>{m.planned.map((p) => <li key={p}>{p}</li>)}</ul>
      </div>
    </>
  );
}
