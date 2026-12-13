import { useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, Form } from '@govtechsg/sgds-react';
import { useTranslation } from 'react-i18next';
import ThemeToggle from '../ThemeToggle';
import GlyphBackground from '../Common/GlyphBackground';
import { login } from '../../services/authApi';
import type { ApiError } from '../../types/api';
import type { Me } from '../../types/auth';

interface LoginViewProps {
  onSignedIn: (me: Me) => void;
  /** A problem reaching the session, shown above the form. */
  notice?: string | null;
}

/** Sign-in for user accounts (created by the administrator; there is no sign-up):
 *  a brand panel beside the form, as in Auditus. */
export default function LoginView({ onSignedIn, notice = null }: LoginViewProps) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const me = await login(username.trim(), password);
      setPassword('');
      onSignedIn(me);
    } catch (err) {
      const status = (err as ApiError).status;
      if (status === 401) setError(t('auth.login.invalid'));
      else if (status === 429) setError(t('auth.login.tooMany'));
      else setError((err as Error).message || t('errors.unknown'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-screen">
      <section className="login-brand">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          {t('app.name')}
        </div>
        <div>
          <p className="login-lead">{t('auth.login.lead')}</p>
          <ul>
            <li>{t('auth.login.point1')}</li>
            <li>{t('auth.login.point2')}</li>
            <li>{t('auth.login.point3')}</li>
          </ul>
        </div>
        <p className="small login-restricted">{t('auth.login.restricted')}</p>
      </section>
      <GlyphBackground className="login-form">
        <div className="login-theme">
          <ThemeToggle />
        </div>
        <div className="login-card">
          <div>
            <h1>{t('auth.login.heading')}</h1>
            <p className="login-subtitle">{t('auth.login.intro')}</p>
          </div>
          {notice && (
            <Alert show variant="danger" role="alert">
              {notice}
            </Alert>
          )}
          {error && (
            <Alert show variant="danger" role="alert">
              {error}
            </Alert>
          )}
          <Form onSubmit={handleSubmit}>
            <Form.Group controlId="login-username" className="mb-3">
              <Form.Label>{t('auth.login.username')}</Form.Label>
              <Form.Control
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                autoFocus
              />
            </Form.Group>
            <Form.Group controlId="login-password" className="mb-3">
              <Form.Label>{t('auth.login.password')}</Form.Label>
              <Form.Control
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </Form.Group>
            <Button type="submit" variant="primary" className="w-100" disabled={submitting}>
              {submitting ? t('auth.login.submitting') : t('auth.login.submit')}
            </Button>
          </Form>
        </div>
      </GlyphBackground>
    </div>
  );
}
