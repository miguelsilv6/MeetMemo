import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button, Card, Form, Modal } from '@govtechsg/sgds-react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  createProjectControl,
  deleteProjectControl,
  renameProjectControl,
} from '../../services/projectsApi';
import type { ProjectAudio, ProjectControl } from '../../types/projects';

interface ProjectControlsProps {
  projectUuid: string;
  controls: ProjectControl[];
  audios: ProjectAudio[];
  /** After a change, to reload the project. */
  onChanged: () => void;
  onError: (message: string) => void;
}

/** The project's controls (sub-groups of its audios): create, rename, delete. */
export default function ProjectControls({
  projectUuid,
  controls,
  audios,
  onChanged,
  onError,
}: ProjectControlsProps) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ uuid: string; name: string } | null>(null);
  const [deleting, setDeleting] = useState<ProjectControl | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      onChanged();
      return true;
    } catch (err) {
      onError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    if (await run(() => createProjectControl(projectUuid, name.trim()))) setName('');
  };

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing || !editing.name.trim()) return;
    if (await run(() => renameProjectControl(projectUuid, editing.uuid, editing.name.trim()))) {
      setEditing(null);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    await run(() => deleteProjectControl(projectUuid, deleting.uuid));
    setDeleting(null);
  };

  const countOf = (uuid: string) => audios.filter((a) => a.control_uuid === uuid).length;

  return (
    <Card className="mb-4">
      <Card.Header>
        <h5 className="mb-0">{t('projects.controls.title')}</h5>
      </Card.Header>
      <Card.Body>
        <p className="text-muted small">{t('projects.controls.hint')}</p>
        {controls.length > 0 && (
          <ul className="list-unstyled mb-3">
            {controls.map((control) => (
              <li key={control.uuid} className="d-flex align-items-center gap-2 mb-2">
                {editing?.uuid === control.uuid ? (
                  <Form onSubmit={rename} className="d-flex gap-2 flex-grow-1">
                    <Form.Control
                      size="sm"
                      value={editing.name}
                      maxLength={200}
                      autoFocus
                      aria-label={t('projects.controls.name')}
                      onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="primary"
                      disabled={busy || !editing.name.trim()}
                      aria-label={t('common.save')}
                    >
                      <Check size={14} />
                    </Button>
                    <Button
                      size="sm"
                      variant="outline-secondary"
                      onClick={() => setEditing(null)}
                      aria-label={t('common.cancel')}
                    >
                      <X size={14} />
                    </Button>
                  </Form>
                ) : (
                  <>
                    <span className="flex-grow-1">
                      {control.name}{' '}
                      <small className="text-muted">
                        ({t('projects.controls.audioCount', { count: countOf(control.uuid) })})
                      </small>
                    </span>
                    <Button
                      size="sm"
                      variant="link"
                      onClick={() => setEditing({ uuid: control.uuid, name: control.name })}
                      aria-label={t('projects.controls.renameNamed', { name: control.name })}
                    >
                      <Pencil size={14} />
                    </Button>
                    <Button
                      size="sm"
                      variant="link"
                      className="text-danger"
                      onClick={() => setDeleting(control)}
                      aria-label={t('projects.controls.deleteNamed', { name: control.name })}
                    >
                      <Trash2 size={14} />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <Form onSubmit={add} className="d-flex gap-2">
          <Form.Control
            size="sm"
            value={name}
            maxLength={200}
            placeholder={t('projects.controls.placeholder')}
            aria-label={t('projects.controls.name')}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            type="submit"
            size="sm"
            variant="outline-primary"
            className="text-nowrap"
            disabled={busy || !name.trim()}
          >
            <Plus size={14} className="me-1" />
            {t('projects.controls.add')}
          </Button>
        </Form>
      </Card.Body>

      <Modal show={!!deleting} onHide={() => !busy && setDeleting(null)}>
        <Modal.Header closeButton>
          <Modal.Title>{t('projects.controls.deleteTitle')}</Modal.Title>
        </Modal.Header>
        <Modal.Body>{t('projects.controls.deleteBody', { name: deleting?.name ?? '' })}</Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={() => setDeleting(null)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" onClick={remove} disabled={busy}>
            {t('common.delete')}
          </Button>
        </Modal.Footer>
      </Modal>
    </Card>
  );
}
