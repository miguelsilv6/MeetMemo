import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, Card, Col, Form, Modal, Row } from '@govtechsg/sgds-react';
import {
  ArrowLeft,
  CalendarClock,
  Clock,
  Crosshair,
  FolderPlus,
  PackageOpen,
  Pencil,
  Server,
  Trash2,
  User,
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
import NamedNumbersFields from './NamedNumbersFields';
import {
  draftProblem,
  fromDrafts,
  toDrafts,
  unnamedNumbers,
  withTargetName,
} from '../../utils/projectTargets';
import type { TargetDraft } from '../../utils/projectTargets';
import {
  deleteProject,
  deleteProjectAudio,
  getProject,
  orderProjectControls,
  projectExportUrl,
  retryProjectAudio,
  setProjectAudioControl,
  setProjectMembers,
  setProjectNeverExpires,
  setProjectContacts,
  setProjectTargets,
  updateProject,
} from '../../services/projectsApi';
import { daysUntil, expiresSoon, formatDateTime, neverExpires } from '../../utils/projectDates';
import type { ApiError } from '../../types/api';
import type { ProjectAudio, ProjectControl, ProjectDetail } from '../../types/projects';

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
    members: '',
    neverExpires: false,
  });
  const [targetDrafts, setTargetDrafts] = useState<TargetDraft[]>([]);
  const [contactDrafts, setContactDrafts] = useState<TargetDraft[]>([]);
  // Saving was tried with names or numbers to correct.
  const [saveRefused, setSaveRefused] = useState(false);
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
      members: (project.members ?? []).map((m) => m.username).join(', '),
      neverExpires: neverExpires(project.expires_at),
    });
    setTargetDrafts(toDrafts(project.targets));
    setContactDrafts(toDrafts(project.contacts));
    setSaveRefused(false);
    setEditing(true);
  };

  const draftsWrong = [targetDrafts, contactDrafts].some((drafts) =>
    drafts.some((_, index) => draftProblem(drafts, index))
  );

  const saveDetails = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) return;
    if (draftsWrong) {
      setSaveRefused(true);
      return;
    }
    try {
      await updateProject(projectUuid, {
        name: draft.name.trim(),
        reference: draft.reference.trim() || null,
        description: draft.description.trim() || null,
        nai: draft.nai.trim() || null,
        operator: draft.operator.trim() || null,
      });
      const members = draft.members
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);
      const sharedWith = (project?.members ?? []).map((m) => m.username);
      if (project?.can_manage && members.join(',') !== sharedWith.join(',')) {
        await setProjectMembers(projectUuid, members);
      }
      if (project && canSkipExpiry && draft.neverExpires !== neverExpires(project.expires_at)) {
        await setProjectNeverExpires(projectUuid, draft.neverExpires);
      }
      const targets = fromDrafts(targetDrafts);
      if (JSON.stringify(targets) !== JSON.stringify(project?.targets ?? [])) {
        await setProjectTargets(projectUuid, targets);
      }
      const contacts = fromDrafts(contactDrafts);
      if (JSON.stringify(contacts) !== JSON.stringify(project?.contacts ?? [])) {
        await setProjectContacts(projectUuid, contacts);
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

  const moveAudio = async (audio: ProjectAudio, controlUuid: string | null) => {
    try {
      await setProjectAudioControl(projectUuid, audio.uuid, controlUuid);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const reorderControls = async (controlUuids: string[]) => {
    try {
      await orderProjectControls(projectUuid, controlUuids);
    } catch (err) {
      setError((err as Error).message);
    }
    await load();
  };

  const nameTarget = async (target: string, name: string) => {
    try {
      // The targets as they are now, not as when the page was loaded: all are saved.
      const { targets = [] } = await getProject(projectUuid);
      await setProjectTargets(projectUuid, withTargetName(targets, target, name));
    } catch (err) {
      setError((err as Error).message);
    }
    await load();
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
                  <Col md={7}>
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
                  <Col md={5}>
                    <Form.Group controlId="project-edit-reference" className="mb-3">
                      <Form.Label>{t('projects.fields.reference')}</Form.Label>
                      <Form.Control
                        value={draft.reference}
                        maxLength={100}
                        onChange={(e) => setDraft({ ...draft, reference: e.target.value })}
                      />
                    </Form.Group>
                  </Col>
                </Row>
                <Row>
                  <Col md={6}>
                    <Form.Group controlId="project-edit-nai" className="mb-3">
                      <Form.Label>{t('projects.fields.nai')}</Form.Label>
                      <Form.Control
                        value={draft.nai}
                        maxLength={100}
                        onChange={(e) => setDraft({ ...draft, nai: e.target.value })}
                      />
                    </Form.Group>
                  </Col>
                  <Col md={6}>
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
                <NamedNumbersFields
                  value={targetDrafts}
                  onChange={setTargetDrafts}
                  showMissing={saveRefused}
                />
                <NamedNumbersFields
                  kind="contacts"
                  value={contactDrafts}
                  onChange={setContactDrafts}
                  suggestions={unnamedNumbers(project.audios, [...targetDrafts, ...contactDrafts])}
                  showMissing={saveRefused}
                />
                {project.can_manage && (
                  <Form.Group controlId="project-edit-members" className="mb-3">
                    <Form.Label>{t('projects.members.label')}</Form.Label>
                    <Form.Control
                      value={draft.members}
                      placeholder={t('projects.members.placeholder')}
                      onChange={(e) => setDraft({ ...draft, members: e.target.value })}
                    />
                    <Form.Text>{t('projects.members.hint')}</Form.Text>
                  </Form.Group>
                )}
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
                {saveRefused && draftsWrong && (
                  <p className="text-danger small" role="alert">
                    {t('projects.namedNumbers.fix')}
                  </p>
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
                  {project.reference && (
                    <div className="text-muted mb-1">
                      {t('projects.fields.reference')}: {project.reference}
                    </div>
                  )}
                  {!!project.members?.length && (
                    <div className="text-muted mb-1">
                      {t('projects.members.shown', {
                        names: project.members.map((m) => m.username).join(', '),
                      })}
                    </div>
                  )}
                  {(project.nai || project.operator) && (
                    <div className="text-muted mb-1">
                      {[
                        project.nai && `${t('projects.fields.nai')}: ${project.nai}`,
                        project.operator && `${t('projects.fields.operator')}: ${project.operator}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  )}
                  {project.description && (
                    <p className="mb-1 project-description">{project.description}</p>
                  )}
                  {!!project.targets?.length && (
                    <ul className="list-unstyled small mb-1" data-testid="project-targets">
                      {project.targets.map((target) => (
                        <li key={target.name}>
                          <Crosshair size={12} className="me-1 text-muted" aria-hidden />
                          <strong>{target.name}</strong>: {target.numbers.join(', ')}
                        </li>
                      ))}
                    </ul>
                  )}
                  {!!project.contacts?.length && (
                    <ul className="list-unstyled small mb-1" data-testid="project-contacts">
                      {project.contacts.map((contact) => (
                        <li key={contact.name}>
                          <User size={12} className="me-1 text-muted" aria-hidden />
                          <strong>{contact.name}</strong>: {contact.numbers.join(', ')}
                        </li>
                      ))}
                    </ul>
                  )}
                  <small className="text-muted">
                    {t('projects.list.created', {
                      date: formatDateTime(project.created_at, i18n.language),
                    })}
                  </small>
                </div>
                <div className="d-flex align-items-start gap-2">
                  <Button variant="outline-secondary" size="sm" onClick={startEditing}>
                    <Pencil size={14} className="me-1" />
                    {t('common.edit')}
                  </Button>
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
              onMove={moveAudio}
              onEditControl={setControlDialog}
              onReorderControls={reorderControls}
              onNameTarget={nameTarget}
            />
          </Card.Body>
        </Card>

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
