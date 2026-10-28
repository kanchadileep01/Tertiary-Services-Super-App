import { useState } from 'react';
import { api } from '../services/api.js';
import { useAuth } from '../context/AuthContext.jsx';
import Field from '../components/Field.jsx';

export default function Profile() {
  const { user, setUser } = useAuth();
  const [form, setForm] = useState({ name: user.name, phone: user.phone || '' });
  const [errors, setErrors] = useState({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const [pwErrors, setPwErrors] = useState({});
  const [pwMsg, setPwMsg] = useState('');

  async function saveProfile(e) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErrors({}); setMsg('');
    try {
      const r = await api.patch('/users/me', { name: form.name, phone: form.phone.trim() || null });
      setUser((u) => ({ ...u, ...r.data.user }));
      setMsg('Profile saved.');
    } catch (err) {
      if (err.status === 422) setErrors(err.details); else setMsg(err.message);
    } finally { setBusy(false); }
  }

  async function changePassword(e) {
    e.preventDefault();
    setPwErrors({}); setPwMsg('');
    try {
      await api.post('/users/me/password', pw);
      setPw({ currentPassword: '', newPassword: '' });
      setPwMsg('Password updated.');
    } catch (err) {
      if (err.status === 422) setPwErrors(err.details); else setPwMsg(err.message);
    }
  }

  return (
    <div className="narrow">
      <h1>Profile</h1>
      <form onSubmit={saveProfile} noValidate className="panel">
        <h2>Your details</h2>
        <Field label="Email" value={user.email} disabled hint="Your email is your sign-in and can’t be changed here." readOnly />
        <Field label="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} />
        <Field label="Phone (optional)" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} error={errors.phone} />
        <p className="muted small">Roles: {user.roles.join(', ')}</p>
        {msg && <p className="notice" role="status">{msg}</p>}
        <button className="btn btn-primary" disabled={busy}>Save changes</button>
      </form>

      <form onSubmit={changePassword} noValidate className="panel">
        <h2>Change password</h2>
        <Field label="Current password" type="password" autoComplete="current-password" value={pw.currentPassword}
          onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} error={pwErrors.currentPassword} />
        <Field label="New password" type="password" autoComplete="new-password" value={pw.newPassword}
          onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} error={pwErrors.newPassword}
          hint="At least 10 characters with upper case, lower case, and a number." />
        {pwMsg && <p className="notice" role="status">{pwMsg}</p>}
        <button className="btn">Update password</button>
      </form>
    </div>
  );
}
