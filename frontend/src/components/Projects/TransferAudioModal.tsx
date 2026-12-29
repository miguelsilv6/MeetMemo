import { useEffect, useState } from 'react';
import { Button, Form, Modal } from '@govtechsg/sgds-react';
import { useTranslation } from 'react-i18next';
import { listProjects, moveProjectAudio } from '../../services/projectsApi';
import type { ProjectAudio, ProjectSummary } from '../../types/projects';

/**
 * Moves a processed audio to another project (the administrator only): it then
 * belongs to that project's owner.
 */
export default function TransferAudioModal({
  projectUuid,
  audio,
  onHide,
  onMoved,
}: {
  projectUuid: string;
  audio: ProjectAudio;
  onHide: () => void;
  onMoved: () => void;
}) {
  const { t } = useTranslation();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [target, setTarget] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listProjects()
      .then((list) => setProjects(list.projects.filter((p) => p.uuid !== projectUuid)))
      .catch((err: Error) => setError(err.message));
  }, [projectUuid]);

  const move = async () => {
    setBusy(true);
    setError(null);
    try {
      await moveProjectAudio(projectUuid, audio.uuid, target);
      onMoved();
      onHide();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal show onHide={() => !busy && onHide()}>
      <Modal.Header closeButton>
        <Modal.Title>{t('projects.transfer.title')}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <p>{t('projects.transfer.body', { name: audio.file_name })}</p>
        <Form.Group controlId="transfer-target">
          <Form.Label>{t('projects.transfer.target')}</Form.Label>
          <Form.Select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            disabled={!projects || busy}
          >
            <option value="">{t('projects.transfer.choose')}</option>
            {projects?.map((p) => (
              <option key={p.uuid} value={p.uuid}>
                {p.owner ? `${p.name} (${p.owner})` : p.name}
              </option>
            ))}
          </Form.Select>
        </Form.Group>
        {error && (
          <p className="text-danger small mt-2 mb-0" role="alert">
            {error}
          </p>
        )}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onHide} disabled={busy}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" onClick={move} disabled={!target || busy}>
          {t('projects.transfer.submit')}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
