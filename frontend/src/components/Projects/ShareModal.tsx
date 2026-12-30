import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Form, Modal } from '@govtechsg/sgds-react';
import { User, UserMinus, UserPlus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getProject, setProjectMembers } from '../../services/projectsApi';
import type { ApiError } from '../../types/api';
import type { ProjectDetail } from '../../types/projects';

interface ShareModalProps {
  projectUuid: string;
  members: NonNullable<ProjectDetail['members']>;
  onHide: () => void;
  /** After any change, to reload the project. */
  onChanged: () => Promise<void>;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Who has access to the project: users are added and removed one at a time, saved at once. */
export default function ShareModal({ projectUuid, members, onHide, onChanged }: ShareModalProps) {
  const { t } = useTranslation();
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Saves the usernames with one change made; the ones that then have access, or null. */
  const save = async (change: (current: string[]) => string[], failed?: string) => {
    setBusy(true);
    setError(null);
    try {
      // As they are now, not as when the page was loaded: all are saved.
      const current = ((await getProject(projectUuid)).members ?? []).map((m) => m.username);
      const saved = await setProjectMembers(projectUuid, change(current));
      await onChanged();
      return saved.map((m) => m.username);
    } catch (err) {
      setError((err as ApiError).status === 422 && failed ? failed : (err as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const name = username.trim();
    if (!name) return;
    if (members.some((m) => same(m.username, name))) {
      setError(t('projects.members.already', { name }));
      return;
    }
    const saved = await save(
      (current) => [...current, name],
      t('projects.members.unknown', { name })
    );
    if (!saved) return;
    // The server leaves the owner out: they already have access.
    if (saved.some((n) => same(n, name))) setUsername('');
    else setError(t('projects.members.owner', { name }));
  };

  return (
    <Modal show onHide={() => !busy && onHide()}>
      <Modal.Header closeButton>
        <Modal.Title>{t('projects.members.title')}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <p className="text-muted small">{t('projects.members.hint')}</p>
        <Form onSubmit={add}>
          <Form.Label htmlFor="share-username">{t('projects.members.add')}</Form.Label>
          <div className="d-flex gap-2">
            <Form.Control
              id="share-username"
              autoFocus
              autoComplete="off"
              value={username}
              placeholder={t('projects.members.placeholder')}
              onChange={(e) => setUsername(e.target.value)}
            />
            <Button
              type="submit"
              variant="primary"
              className="text-nowrap"
              disabled={busy || !username.trim()}
            >
              <UserPlus size={16} className="me-1" />
              {t('projects.members.submit')}
            </Button>
          </div>
        </Form>
        {error && (
          <p className="text-danger small mt-2 mb-0" role="alert">
            {error}
          </p>
        )}
        <h6 className="mt-4">{t('projects.members.list')}</h6>
        {members.length === 0 ? (
          <p className="text-muted mb-0">{t('projects.members.none')}</p>
        ) : (
          <ul className="list-group">
            {members.map((member) => (
              <li key={member.uuid} className="list-group-item d-flex align-items-center gap-2">
                <User size={16} className="text-muted" aria-hidden />
                <span className="me-auto text-break">{member.username}</span>
                <Button
                  variant="link"
                  size="sm"
                  className="text-danger text-nowrap p-1"
                  disabled={busy}
                  onClick={() =>
                    save((current) => current.filter((n) => !same(n, member.username)))
                  }
                  aria-label={t('projects.members.removeNamed', { name: member.username })}
                >
                  <UserMinus size={14} className="me-1" />
                  {t('projects.members.remove')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onHide} disabled={busy}>
          {t('common.close')}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
