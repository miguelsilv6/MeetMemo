import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, Card, Col, Form, Modal, Row } from '@govtechsg/sgds-react';
import {
  ArrowLeft,
  CalendarClock,
  Clock,
  FolderPlus,
  PackageOpen,
  Pencil,
  Server,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ErrorAlert from '../Common/ErrorAlert';
import ExtendExpiryModal from '../Common/ExtendExpiryModal';
import { extendProjectExpiry } from '../../services/adminApi';
import ProjectAudioList from './ProjectAudioList';
import ControlModal from './ControlModal';
import TransferAudioModal from './TransferAudioModal';
import ProjectSummaries from './ProjectSummaries';
import ProjectUploadCard from './ProjectUploadCard';
import NamedNumbersPanel from './NamedNumbersPanel';
import ShareModal from './ShareModal';
import { toDrafts, unnamedNumbers, withTargetName } from '../../utils/projectTargets';
import {
  deleteProject,
  deleteProjectAudio,
  getProject,
  orderProjectControls,
  projectExportUrl,
  retryProjectAudio,
  setProjectAudioControl,
  setProjectNeverExpires,
  setProjectContacts,
  setProjectTargets,
  updateProject,
} from '../../services/projectsApi';
import { daysUntil, expiresSoon, formatDateTime, neverExpires } from '../../utils/projectDates';
import type { ApiError } from '../../types/api';
import type {
  ProjectAudio,
  ProjectControl,
  ProjectDetail,
  ProjectTarget,
} from '../../types/projects';

/** How often the page refreshes while audios are queued or processing. */
export const PROJECT_POLL_MS = 3000;

interface ProjectViewProps {
  projectUuid: string;
  /** False for the administrator, who sees the project but uploads nothing. */
  canUpload?: boolean;
  /** The administrator can keep the project until a later date. */
  canExtend?: boolean;
  /** Users with unlimited tokens can make the project never expire (or expire again). */
  canSkipExpiry?: boolean;
  /** The administrator can move audios to another project. */
  canTransfer?: boolean;
  /** The user's tokens left, and a way to refresh it after uploads and retries. */
  tokenBalance?: number | null;
  onBalanceChange?: () => void;
  onBack: () => void;
  /** Opens the audio's transcript, or its AI summary with `summary`. */
  onOpenAudio: (project: ProjectDetail, audio: ProjectAudio, summary?: boolean) => void;
}

type PendingDelete = { kind: 'project' } | { kind: 'audio'; audio: ProjectAudio };

/** One project: its details, expiry, uploads and the status of each audio. */
export default function ProjectView({
  projectUuid,
  canUpload = true,
  canExtend = false,
  canSkipExpiry = false,
  canTransfer = false,
  tokenBalance = null,
  onBalanceChange,
  onBack,
  onOpenAudio,
}: ProjectViewProps) {
  const { t, i18n } = useTranslation();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    name: '',
    reference: '',
    description: '',
    nai: '',
    operator: '',
    neverExpires: false,
  });
  const [sharing, setSharing] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [busy, setBusy] = useState(false);
  const [extending, setExtending] = useState(false);
  // The control being created ('new') or edited in the dialog.
  const [controlDialog, setControlDialog] = useState<ProjectControl | 'new' | null>(null);
  // The audio the administrator is moving to another project.
  const [transferring, setTransferring] = useState<ProjectAudio | null>(null);
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Audios seen failed so far: a new failure means its token came back.
  const failedRef = useRef<Set<string> | null>(null);
  const onBalanceChangeRef = useRef(onBalanceChange);
  useEffect(() => {
    onBalanceChangeRef.current = onBalanceChange;
  }, [onBalanceChange]);

  const load = useCallback(async () => {
    try {
      const next = await getProject(projectUuid);
      const failed = new Set(next.audios.filter((a) => a.status === 'error').map((a) => a.uuid));
      const previous = failedRef.current;
      if (previous && [...failed].some((uuid) => !previous.has(uuid))) {
        onBalanceChangeRef.current?.();
      }
      failedRef.current = failed;
      setProject(next);
    } catch (err) {
      if ((err as ApiError).status === 404) setNotFound(true);
      else setError((err as Error).message);
    }
  }, [projectUuid]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    load();
  }, [load]);

  // Refresh while anything is waiting or running on the server.
  const active = project?.audios.some((a) => a.status === 'queued' || a.status === 'processing');
  useEffect(() => {
    if (!active) return undefined;
    pollRef.current = setTimeout(load, PROJECT_POLL_MS);
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [active, project, load]);

  const startEditing = () => {
    if (!project) return;
    setDraft({
      name: project.name,
      reference: project.reference ?? '',
      description: project.description ?? '',
      nai: project.nai ?? '',
      operator: project.operator ?? '',
      neverExpires: neverExpires(project.expires_at),
    });
    setEditing(true);
  };

  const saveDetails = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) return;
    try {
      await updateProject(projectUuid, {
        name: draft.name.trim(),
        reference: draft.reference.trim() || null,
        description: draft.description.trim() || null,
        nai: draft.nai.trim() || null,
        operator: draft.operator.trim() || null,
      });
      if (project && canSkipExpiry && draft.neverExpires !== neverExpires(project.expires_at)) {
        await setProjectNeverExpires(projectUuid, draft.neverExpires);
      }
      setEditing(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const retry = async (audio: ProjectAudio) => {
    try {
      await retryProjectAudio(projectUuid, audio.uuid);
      onBalanceChange?.();
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const moveAudios = async (audios: ProjectAudio[], controlUuid: string | null) => {
    try {
      for (const audio of audios) {
        await setProjectAudioControl(projectUuid, audio.uuid, controlUuid);
      }
    } catch (err) {
      setError((err as Error).message);
    }
    await load();
  };

  const reorderControls = async (controlUuids: string[]) => {
    try {
      await orderProjectControls(projectUuid, controlUuids);
    } catch (err) {
      setError((err as Error).message);
    }
    await load();
  };

  const saveNamedNumbers = async (
    kind: 'targets' | 'contacts',
    change: (current: ProjectTarget[]) => ProjectTarget[]
  ) => {
    // The list as it is now, not as when the page was loaded: all of it is saved.
    const current = (await getProject(projectUuid))[kind] ?? [];
    const save = kind === 'targets' ? setProjectTargets : setProjectContacts;
    await save(projectUuid, change(current));
    await load();
  };

  const nameTarget = async (target: string, name: string) => {
    try {
      await saveNamedNumbers('targets', (targets) => withTargetName(targets, target, name));
    } catch (err) {
      setError((err as Error).message);
      await load();
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setBusy(true);
    try {
      if (pendingDelete.kind === 'project') {
        await deleteProject(projectUuid);
        onBack();
        return;
      }
      await deleteProjectAudio(projectUuid, pendingDelete.audio.uuid);
      onBalanceChange?.();
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      setPendingDelete(null);
    }
  };

  const backButton = (
    <Button variant="link" className="px-0 mb-3" onClick={onBack}>
      <ArrowLeft size={16} className="me-1" />
      {t('projects.back')}
    </Button>
  );

  if (notFound) {
    return (
      <Row className="justify-content-center">
        <Col>
          {backButton}
          <Alert show variant="warning">
            {t('projects.notFound')}
          </Alert>
        </Col>
      </Row>
    );
  }

  if (!project) {
    return (
      <Row className="justify-content-center">
        <Col>
          {backButton}
          <ErrorAlert error={error} onClose={() => setError(null)} />
          <p className="text-muted">{t('common.loading')}</p>
        </Col>
      </Row>
    );
  }

  const days = daysUntil(project.expires_at);
  const never = neverExpires(project.expires_at);

  return (
    <Row className="justify-content-center">
      <Col>
        {backButton}
        <ErrorAlert error={error} onClose={() => setError(null)} />

        <Card className="mb-4">
          <Card.Body>
            {editing ? (
              <Form onSubmit={saveDetails}>
                <Row>
                  <Col>
                    <Form.Group controlId="project-edit-name" className="mb-3">
                      <Form.Label>{t('projects.fields.name')}</Form.Label>
                      <Form.Control
                        value={draft.name}
                        maxLength={200}
                        required
                        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      />
                    </Form.Group>
                  </Col>
                </Row>
                <Row>
                  <Col md={4}>
                    <Form.Group controlId="project-edit-reference" className="mb-3">
                      <Form.Label>{t('projects.fields.reference')}</Form.Label>
                      <Form.Control
                        value={draft.reference}
                        maxLength={100}
                        placeholder={t('projects.fields.referencePlaceholder')}
                        onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
                      />
                    </Form.Group>
                  </Col>
                  <Col md={4}>
                    <Form.Group controlId="project-edit-nai" className="mb-3">
                      <Form.Label>{t('projects.fields.nai')}</Form.Label>
                      <Form.Control
                        value={draft.nai}
                        maxLength={100}
                        onChange={(e) => setDraft({ ...draft, nai: e.target.value })}
                      />
                    </Form.Group>
                  </Col>
                  <Col md={4}>
                    <Form.Group controlId="project-edit-operator" className="mb-3">
                      <Form.Label>{t('projects.fields.operator')}</Form.Label>
                      <Form.Control
                        value={draft.operator}
                        maxLength={100}
                        placeholder={t('projects.fields.operatorPlaceholder')}
                        onChange={(e) => setDraft({ ...draft, operator: e.target.value })}
                      />
                    </Form.Group>
                  </Col>
                </Row>
                <Form.Group controlId="project-edit-description" className="mb-3">
                  <Form.Label>{t('projects.fields.description')}</Form.Label>
                  <Form.Control
                    as="textarea"
                    rows={2}
                    maxLength={2000}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </Form.Group>
                {canSkipExpiry && (
                  <Form.Check
                    type="switch"
                    id="project-never-expires-switch"
                    className="mb-3"
                    checked={draft.neverExpires}
                    onChange={(e) => setDraft({ ...draft, neverExpires: e.target.checked })}
                    label={t('projects.create.neverExpires')}
                  />
                )}
                <div className="d-flex gap-2">
                  <Button type="submit" variant="primary" disabled={!draft.name.trim()}>
                    {t('common.save')}
                  </Button>
                  <Button variant="outline-secondary" onClick={() => setEditing(false)}>
                    {t('common.cancel')}
                  </Button>
                </div>
              </Form>
            ) : (
              <div className="d-flex flex-wrap justify-content-between gap-3">
                <div>
                  <h2 className="h4 mb-1">{project.name}</h2>
                  <dl className="project-details mb-1">
                    {(['reference', 'nai', 'operator'] as const).map(
                      (field) =>
                        project[field] && (
                          <div key={field}>
                            <dt>{t(`projects.fields.${field}`)}</dt>
                            <dd>{project[field]}</dd>
                          </div>
                        )
                    )}
                    {!!project.members?.length && (
                      <div>
                        <dt>{t('projects.members.shown')}</dt>
                        <dd>{project.members.map((m) => m.username).join(', ')}</dd>
                      </div>
                    )}
                  </dl>
                  {project.description && (
                    <p className="mb-1 project-description">{project.description}</p>
                  )}
                  <small className="text-muted">
                    {t('projects.list.created', {
                      date: formatDateTime(project.created_at, i18n.language),
                    })}
                  </small>
                </div>
                <div className="d-flex flex-wrap align-items-start gap-2">
                  <Button variant="outline-secondary" size="sm" onClick={startEditing}>
                    <Pencil size={14} className="me-1" />
                    {t('projects.editDetails')}
                  </Button>
                  {project.can_manage && (
                    <Button variant="outline-secondary" size="sm" onClick={() => setSharing(true)}>
                      <UserPlus size={14} className="me-1" />
                      {t('projects.members.share')}
                    </Button>
                  )}
                  {/* While an audio is being processed the server refuses to export. */}
                  {!active && (
                    <a
                      className="btn btn-outline-primary btn-sm"
                      href={projectExportUrl(projectUuid)}
                      title={t('projects.export.hint')}
                      download
                    >
                      <PackageOpen size={14} className="me-1" />
                      {t('projects.export.button')}
                    </a>
                  )}
                  {project.can_manage !== false && (
                    <Button
                      variant="outline-danger"
                      size="sm"
                      onClick={() => setPendingDelete({ kind: 'project' })}
                    >
                      <Trash2 size={14} className="me-1" />
                      {t('projects.delete.button')}
                    </Button>
                  )}
                </div>
              </div>
            )}

            <Alert
              show
              variant={never ? 'secondary' : expiresSoon(project.expires_at) ? 'danger' : 'warning'}
              className="mt-3 mb-0 d-flex align-items-start gap-2"
            >
              <Clock size={18} className="flex-shrink-0 mt-1" />
              <div className="flex-grow-1">
                {never
                  ? t('projects.expiry.neverNotice')
                  : t('projects.expiry.notice', {
                      date: formatDateTime(project.expires_at, i18n.language),
                      count: days,
                    })}
              </div>
              {canExtend && !never && (
                <Button
                  variant="outline-secondary"
                  size="sm"
                  className="flex-shrink-0"
                  onClick={() => setExtending(true)}
                  title={t('expiry.extendTitle')}
                >
                  <CalendarClock size={14} className="me-1" />
                  {t('expiry.extend')}
                </Button>
              )}
            </Alert>
            {canExtend && (
              <ExtendExpiryModal
                show={extending}
                name={project.name}
                currentExpiry={project.expires_at}
                onHide={() => setExtending(false)}
                onSave={async (date) => {
                  const saved = await extendProjectExpiry(project.uuid, date);
                  setProject((current) =>
                    current ? { ...current, expires_at: saved.expires_at } : current
                  );
                  setExtending(false);
                }}
              />
            )}
          </Card.Body>
        </Card>

        <Card className="mb-4">
          <Card.Body>
            <Row className="g-4">
              <Col lg={6}>
                <NamedNumbersPanel
                  kind="targets"
                  entries={project.targets ?? []}
                  onSave={(change) => saveNamedNumbers('targets', change)}
                />
              </Col>
              <Col lg={6}>
                <NamedNumbersPanel
                  kind="contacts"
                  entries={project.contacts ?? []}
                  suggestions={unnamedNumbers(
                    project.audios,
                    toDrafts([...(project.targets ?? []), ...(project.contacts ?? [])])
                  )}
                  onSave={(change) => saveNamedNumbers('contacts', change)}
                />
              </Col>
            </Row>
          </Card.Body>
        </Card>

        {canUpload && (
          <ProjectUploadCard
            projectUuid={projectUuid}
            tokenBalance={tokenBalance}
            controls={project.controls}
            onUploaded={() => {
              load();
              onBalanceChange?.();
            }}
          />
        )}

        <Card>
          <Card.Header className="d-flex flex-wrap justify-content-between align-items-center gap-2">
            <h5 className="mb-0">{t('projects.audios.title', { count: project.audios.length })}</h5>
            <div className="d-flex flex-wrap align-items-center gap-3">
              <small className="text-muted">
                <Server size={14} className="me-1" />
                {t('projects.audios.serverNotice')}
              </small>
              <ProjectSummaries
                projectUuid={projectUuid}
                audios={project.audios}
                onSummarized={load}
                onError={setError}
              />
              <Button variant="outline-primary" size="sm" onClick={() => setControlDialog('new')}>
                <FolderPlus size={14} className="me-1" />
                {t('projects.controls.create')}
              </Button>
            </div>
          </Card.Header>
          <Card.Body className="p-0">
            <ProjectAudioList
              audios={project.audios}
              onOpen={(audio) => onOpenAudio(project, audio)}
              onOpenSummary={(audio) => onOpenAudio(project, audio, true)}
              onRetry={retry}
              onDelete={(audio) => setPendingDelete({ kind: 'audio', audio })}
              onTransfer={canTransfer ? setTransferring : undefined}
              controls={project.controls}
              onMove={moveAudios}
              onEditControl={setControlDialog}
              onReorderControls={reorderControls}
              onNameTarget={nameTarget}
            />
          </Card.Body>
        </Card>

        {sharing && (
          <ShareModal
            projectUuid={projectUuid}
            members={project.members ?? []}
            onHide={() => setSharing(false)}
            onChanged={load}
          />
        )}

        {transferring && (
          <TransferAudioModal
            projectUuid={projectUuid}
            projectName={project.name}
            audio={transferring}
            onHide={() => setTransferring(null)}
            onMoved={load}
          />
        )}

        {controlDialog && (
          <ControlModal
            projectUuid={projectUuid}
            control={controlDialog === 'new' ? null : controlDialog}
            controls={project.controls ?? []}
            audios={project.audios}
            onHide={() => setControlDialog(null)}
            onSaved={load}
          />
        )}

        <Modal show={!!pendingDelete} onHide={() => !busy && setPendingDelete(null)}>
          <Modal.Header closeButton>
            <Modal.Title>
              {pendingDelete?.kind === 'project'
                ? t('projects.delete.title')
                : t('projects.audios.deleteTitle')}
            </Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {pendingDelete?.kind === 'project'
              ? t('projects.delete.body', { name: project.name, count: project.audios.length })
              : pendingDelete?.kind === 'audio' &&
                t('projects.audios.deleteBody', { name: pendingDelete.audio.file_name })}
          </Modal.Body>
          <Modal.Footer>
            <Button
              variant="outline-secondary"
              onClick={() => setPendingDelete(null)}
              disabled={busy}
            >
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={confirmDelete} disabled={busy}>
              {t('common.delete')}
            </Button>
          </Modal.Footer>
        </Modal>
      </Col>
    </Row>
  );
}
