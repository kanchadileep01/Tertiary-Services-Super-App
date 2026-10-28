import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../services/api.js';
import Field from '../components/Field.jsx';
import AuthShell from './AuthShell.jsx';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErrors({}); setFormError('');
    try { await api.post('/auth/reset-password', { token, password }); setDone(true); }
    catch (err) {
      if (err.status === 422 && err.details.password) setErrors(err.details);
      else setFormError(err.message);
    } finally { setBusy(false); }
  }

  if (!token) {
    return (
      <AuthShell title="Reset link missing">
        <p className="form-error">Open the full link from your reset message, or request a new one.</p>
        <p className="auth-links"><Link to="/forgot-password">Request a new link</Link></p>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Choose a new password">
      {done ? (
        <p className="notice" role="status">Password updated. <Link to="/login">Sign in</Link> with your new password.</p>
      ) : (
        <form onSubmit={submit} noValidate>
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <Field label="New password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
            error={errors.password} hint="At least 10 characters with upper case, lower case, and a number." required />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
        </form>
      )}
    </AuthShell>
  );
}
