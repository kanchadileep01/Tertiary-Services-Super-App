import { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import Field from '../components/Field.jsx';
import AuthShell from './AuthShell.jsx';

export default function Register() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to="/" replace />;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErrors({}); setFormError('');
    try {
      await register(form);
      navigate('/', { replace: true });
    } catch (err) {
      if (err.status === 422) setErrors(err.details);
      else setFormError(err.message);
    } finally { setBusy(false); }
  }

  return (
    <AuthShell title="Create your account" subtitle="One account gives you access to all four services.">
      <form onSubmit={submit} noValidate>
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <Field label="Full name" autoComplete="name" value={form.name} onChange={set('name')} error={errors.name} required />
        <Field label="Email" type="email" autoComplete="email" value={form.email} onChange={set('email')} error={errors.email} required />
        <Field label="Password" type="password" autoComplete="new-password" value={form.password} onChange={set('password')}
          error={errors.password} hint="At least 10 characters with upper case, lower case, and a number." required />
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
      </form>
      <p className="auth-links">Already registered? <Link to="/login">Sign in</Link></p>
    </AuthShell>
  );
}
