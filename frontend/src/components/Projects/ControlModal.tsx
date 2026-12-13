import { useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, Form, Modal } from '@govtechsg/sgds-react';
import { ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  createProjectControl,
  deleteProjectControl,
  renameProjectControl,
  setProjectAudioControl,
} from '../../services/projectsApi';
import type { ApiError } from '../../types/api';
import type { ProjectAudio, ProjectControl } from '../../types/projects';

interface ControlModalProps {
  projectUuid: string;
  /** The control to edit; null to create one. */
  control: ProjectControl | null;
  controls: ProjectControl[];
  audios: ProjectAudio[];
  onHide: () => void;
  /** After any change, to reload the project. */
  onSaved: () => void;
}

/**
 * Create a control, or edit one: its name, which audios are in it (the same
 * as dragging them), and deleting it, which leaves its audios without a control.
 */
export default function ControlModal({
  projectUuid,
  control,
  controls,
  audios,
  onHide,
  onSaved,
}: ControlModalProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(control?.name ?? '');
  const [members, setMembers] = useState(
    () =>
      new Set(
        control ? audios.filter((a) => a.control_uuid === control.uuid).map((a) => a.uuid) : []
      )
  );
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // The audio checklist is hidden until asked for: dragging is the usual way.
  const [showAudios, setShowAudios] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      onSaved();
      onHide();
    } catch (err) {
      setError(
        (err as ApiError).status === 409 ? t('projects.controls.duplicate') : (err as Error).message
      );
    } finally {
      setBusy(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    run(async () => {
      if (!control) {
        await createProjectControl(projectUuid, trimmed);
        return;
      }
      if (trimmed !== control.name) await renameProjectControl(projectUuid, control.uuid, trimmed);
      for (const audio of audios) {
        const inIt = audio.control_uuid === control.uuid;
        if (members.has(audio.uuid) !== inIt) {
          await setProjectAudioControl(
            projectUuid,
            audio.uuid,
            members.has(audio.uuid) ? control.uuid : null
          );
        }
      }
    });
  };

  const toggle = (uuid: string) =>
    setMembers((current) => {
      const next = new Set(current);
      if (next.has(uuid)) next.delete(uuid);
      else next.add(uuid);
      return next;
    });

  const nameOf = (uuid: string | null | undefined) => controls.find((c) => c.uuid === uuid)?.name;

  return (
    <Modal show onHide={() => !busy && onHide()}>
      <Form onSubmit={save}>
        <Modal.Header closeButton>
          <Modal.Title>
            {control ? t('projects.controls.editTitle') : t('projects.controls.createTitle')}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {error && (
            <Alert show variant="danger">
              {error}
            </Alert>
          )}
          <Form.Group controlId="control-name" className="mb-3">
            <Form.Label>{t('projects.controls.name')}</Form.Label>
            <Form.Control
              value={name}
              maxLength={200}
              required
              autoFocus
              placeholder={t('projects.controls.placeholder')}
              onChange={(e) => setName(e.target.value)}
            />
          </Form.Group>
          {control && audios.length > 0 && (
            <div className="mb-3">
              <Button
                variant="link"
                size="sm"
                className="p-0"
                aria-expanded={showAudios}
                aria-controls="control-audios"
                onClick={() => setShowAudios((shown) => !shown)}
              >
                {showAudios ? (
                  <ChevronDown size={14} className="me-1" />
                ) : (
                  <ChevronRight size={14} className="me-1" />
                )}
                {t('projects.controls.audiosLabel', { count: members.size })}
              </Button>
              {showAudios && (
                <fieldset id="control-audios" className="mt-2">
                  <legend className="visually-hidden">
                    {t('projects.controls.audiosLabel', { count: members.size })}
                  </legend>
                  {audios.map((audio) => {
                    const other =
                      audio.control_uuid && audio.control_uuid !== control.uuid
                        ? nameOf(audio.control_uuid)
                        : undefined;
                    return (
                      <Form.Check
                        key={audio.uuid}
                        id={`control-audio-${audio.uuid}`}
                        checked={members.has(audio.uuid)}
                        onChange={() => toggle(audio.uuid)}
                        label={
                          other
                            ? `${audio.file_name} ${t('projects.controls.inOther', { name: other })}`
                            : audio.file_name
                        }
                      />
                    );
                  })}
                </fieldset>
              )}
            </div>
          )}
          {control &&
            (confirmingDelete ? (
              <Alert show variant="danger" className="mb-0">
                <p>{t('projects.controls.deleteBody', { name: control.name })}</p>
                <div className="d-flex gap-2">
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => run(() => deleteProjectControl(projectUuid, control.uuid))}
                  >
                    {t('projects.controls.delete')}
                  </Button>
                  <Button
                    variant="outline-secondary"
                    size="sm"
                    disabled={busy}
                    onClick={() => setConfirmingDelete(false)}
                  >
                    {t('common.cancel')}
                  </Button>
                </div>
              </Alert>
            ) : (
              <Button
                variant="outline-danger"
                size="sm"
                disabled={busy}
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 size={14} className="me-1" />
                {t('projects.controls.delete')}
              </Button>
            ))}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" onClick={onHide} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
            {control ? t('common.save') : t('projects.controls.create')}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  );
}
