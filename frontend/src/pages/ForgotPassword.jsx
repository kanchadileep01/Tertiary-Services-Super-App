import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api.js';
import Field from '../components/Field.jsx';
import AuthShell from './AuthShell.jsx';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try { await api.post('/auth/forgot-password', { email }); setDone(true); }
    catch (err) { setError(err.status === 422 ? 'Enter a valid email address.' : err.message); }
    finally { setBusy(false); }
  }

  return (
    <AuthShell title="Reset your password" subtitle="We’ll create a reset link for your account.">
      {done ? (
        <p className="notice" role="status">
          If that email is registered, a reset link has been created. In this prototype no email is sent: the link is printed in the server console.
        </p>
      ) : (
        <form onSubmit={submit} noValidate>
          {error && <p className="form-error" role="alert">{error}</p>}
          <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Working…' : 'Create reset link'}</button>
        </form>
      )}
      <p className="auth-links"><Link to="/login">Back to sign in</Link></p>
    </AuthShell>
  );
}
