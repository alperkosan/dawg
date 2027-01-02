import { useState } from 'react';
import { failureReason } from '@/services/api.js';
import { authService } from '@/services/authService.js';
import { useLocale } from '@/store/useLocaleStore';

const EMPTY = { email: '', username: '', displayName: '', password: '' };
/** Where an answer of the server belongs; anything else stands below the form */
const FIELD_OF = { EMAIL_TAKEN: 'email', USERNAME_TAKEN: 'username' };

/** The rules of server/src/routes/auth.ts, so a mistake is told before anything is sent. */
function mistakes(mode, { email, username, password }) {
  const wrong = {};
  if (!email.trim()) wrong.email = 'auth.emailMissing';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) wrong.email = 'auth.emailWrong';
  if (!password) wrong.password = 'auth.passwordMissing';
  if (mode !== 'register') return wrong;
  if (!username) wrong.username = 'auth.usernameMissing';
  else if (username.length < 3) wrong.username = 'auth.usernameShort';
  else if (!/^[a-zA-Z0-9_]+$/.test(username)) wrong.username = 'auth.usernameSigns';
  if (password && password.length < 8) wrong.password = 'auth.passwordShort';
  else if (password && !/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/.test(password)) wrong.password = 'auth.passwordWeak';
  return wrong;
}

/** Signing in and up, for the page and for the window in the studio. */
export function useAuthForm(onDone, initialMode) {
  const { t } = useLocale();
  const [mode, setMode] = useState(initialMode === 'register' ? 'register' : 'login');
  const [values, setValues] = useState(EMPTY);
  const [errors, setErrors] = useState({}); // texts of the fields, and `form` for the whole
  const [busy, setBusy] = useState(false);

  const change = ({ target: { name, value } }) => {
    setValues((now) => ({ ...now, [name]: value }));
    setErrors((now) => ({ ...now, [name]: undefined, form: undefined }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const wrong = mistakes(mode, values);
    setErrors(wrong);
    if (Object.keys(wrong).length) return;
    setBusy(true);
    try {
      const email = values.email.trim();
      if (mode === 'register') {
        await authService.register({ email, username: values.username, password: values.password, displayName: values.displayName.trim() || values.username });
      } else await authService.login(email, values.password);
    } catch (error) {
      setErrors({ [FIELD_OF[error.code] || 'form']: failureReason(error) });
      setBusy(false);
      return;
    }
    setBusy(false);
    setValues(EMPTY);
    onDone?.();
  };

  return {
    mode,
    busy,
    change,
    submit,
    values,
    setMode: (next) => { setMode(next); setErrors({}); },
    error: (name) => errors[name] && t(errors[name]),
  };
}
