import { useState } from 'react';
import type { CSSProperties, DragEvent } from 'react';
import { Badge, Button, Form, ProgressBar } from '@govtechsg/sgds-react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Crosshair,
  FileText,
  Folder,
  FolderInput,
  GripVertical,
  Move,
  Pencil,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ProjectAudio, ProjectControl, ProjectTarget } from '../../types/projects';
import DetectedLanguage from '../Common/DetectedLanguage';
import { formatDateTime } from '../../utils/projectDates';
import { AUDIO_SORTS, matchesSearch, sortAudios, useAudioSort } from '../../utils/audioSort';
import type { AudioSort } from '../../utils/audioSort';
import { useClosedControls } from '../../utils/closedControls';
import { SPEAKER_PALETTE } from '../../utils/speakerColors';
import EtaText from '../Common/EtaText';
import { formatCallDuration, nationalNumber } from '../../utils/callRecord';

const SORT_STORAGE_KEY = 'meetmemo-project-audios-sort';

interface ProjectAudioListProps {
  audios: ProjectAudio[];
  onOpen: (audio: ProjectAudio) => void;
  /** Opens the AI summary of an audio that has one. */
  onOpenSummary?: (audio: ProjectAudio) => void;
  onRetry: (audio: ProjectAudio) => void;
  onDelete: (audio: ProjectAudio) => void;
  /** Moves a processed audio to another project (the administrator only). */
  onTransfer?: (audio: ProjectAudio) => void;
  /** The project's controls: each is a section of the list, and audios are moved into one. */
  controls?: ProjectControl[];
  /** The project's saved targets, to filter the audios by. */
  targets?: ProjectTarget[];
  onMove?: (audios: ProjectAudio[], controlUuid: string | null) => Promise<void>;
  onEditControl?: (control: ProjectControl) => void;
  /** Called with every control, in the order the user moved them to. */
  onReorderControls?: (controlUuids: string[]) => void;
}

interface AudioGroup {
  key: string;
  control: ProjectControl | null;
  title: string | null;
  audios: ProjectAudio[];
}

const DRAG_TYPE = 'application/x-meetmemo-audio';
const CONTROL_DRAG_TYPE = 'application/x-meetmemo-control';

/** The call's target, the same with or without 351; null without one. */
function callTarget(audio: ProjectAudio): string | null {
  return nationalNumber(audio.call?.target ?? null) || null;
}

/** What the list shows: the job's status, or "concluded" once marked as such. */
type AudioState = ProjectAudio['status'] | 'concluded';

const STATES: AudioState[] = ['queued', 'processing', 'completed', 'concluded', 'error'];

const STATUS_BADGE: Record<AudioState, string> = {
  queued: 'secondary',
  processing: 'info',
  completed: 'primary',
  concluded: 'success',
  error: 'danger',
};

function audioState(audio: ProjectAudio): AudioState {
  return audio.status === 'completed' && audio.concluded_at ? 'concluded' : audio.status;
}

/** The project's audios with their import date, language, status and actions. */
export default function ProjectAudioList({
  audios,
  onOpen,
  onOpenSummary,
  onRetry,
  onDelete,
  onTransfer: onTransferAudio,
  controls = [],
  targets = [],
  onMove: onMoveAudio,
  onEditControl,
  onReorderControls: onReorder,
}: ProjectAudioListProps) {
  const { t, i18n } = useTranslation();
  // Import order (the queue's) unless the user chose otherwise.
  const [sort, setSort] = useAudioSort(SORT_STORAGE_KEY, 'imported-asc');
  const [search, setSearch] = useState('');
  // The section an audio is being dragged over, highlighted as the drop target.
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [closed, toggleClosed] = useClosedControls();
  const [stateFilter, setStateFilter] = useState<AudioState | 'all'>('all');
  // A target's name; '' for all.
  const [chosenTarget, setTargetFilter] = useState('');
  // One renamed or removed meanwhile no longer filters.
  const targetFilter = targets.some((target) => target.name === chosenTarget) ? chosenTarget : '';
  // Audios and controls move only while organizing (each time the page opens, not at first),
  // so none is moved by mistake.
  const [moving, setMoving] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  // Where the selected audios go: a control, 'none', or '' while not chosen.
  const [destination, setDestination] = useState('');
  const [busy, setBusy] = useState(false);
  const canMove = !!onTransferAudio || (!!onMoveAudio && controls.length > 0);
  const onTransfer = moving ? onTransferAudio : undefined;
  const onMove = moving ? onMoveAudio : undefined;
  const onReorderControls = moving ? onReorder : undefined;

  if (audios.length === 0 && controls.length === 0) {
    return <p className="text-muted text-center py-4 mb-0">{t('projects.audios.empty')}</p>;
  }

  const draggable = !!onMove && controls.length > 0;

  const stopMoving = () => {
    setMoving(false);
    setSelected([]);
    setDestination('');
  };

  const setAllSelected = (items: ProjectAudio[], on: boolean) => {
    const uuids = items.map((a) => a.uuid);
    setSelected((now) => [...now.filter((u) => !uuids.includes(u)), ...(on ? uuids : [])]);
  };

  /** Moves the audios that are not already in that control. */
  const moveTo = async (items: ProjectAudio[], target: string | null) => {
    const moved = items.filter((a) => (a.control_uuid ?? null) !== target);
    if (busy) return;
    setBusy(true);
    if (moved.length) await onMove?.(moved, target);
    setBusy(false);
    setSelected([]);
    setDestination('');
  };

  const renderAudio = (audio: ProjectAudio) => (
    <li
      key={audio.uuid}
      className="list-group-item project-audio-item"
      data-status={audio.status}
      draggable={draggable}
      onDragStart={
        draggable
          ? (e: DragEvent) => {
              e.dataTransfer.setData(DRAG_TYPE, audio.uuid);
              e.dataTransfer.effectAllowed = 'move';
            }
          : undefined
      }
    >
      <div className="project-audio-name">
        {draggable && (
          <>
            <GripVertical
              size={14}
              className="project-audio-grip text-muted me-1"
              aria-hidden="true"
            />
            <Form.Check
              id={`project-audio-select-${audio.uuid}`}
              className="me-2 mb-0"
              checked={selected.includes(audio.uuid)}
              onChange={(e) => setAllSelected([audio], e.target.checked)}
              aria-label={t('projects.organize.select', { name: audio.file_name })}
            />
          </>
        )}
        {audio.status === 'completed' ? (
          <Button
            variant="link"
            className="p-0 text-start"
            onClick={() => onOpen(audio)}
            title={`${audio.file_name} — ${t('projects.audios.open')}`}
          >
            {audio.file_name}
          </Button>
        ) : (
          <span className="project-audio-file" title={audio.file_name}>
            {audio.file_name}
          </span>
        )}
        {audio.has_summary && (
          <span
            role="img"
            className="audio-ai-mark ms-1"
            title={t('projects.audios.hasSummary')}
            aria-label={t('projects.audios.hasSummary')}
            data-testid="audio-ai"
          >
            <Sparkles size={14} className="align-text-bottom" aria-hidden />
          </span>
        )}
      </div>
      {(['caller', 'callee'] as const).map((side) => (
        <div key={side} className="project-audio-party small" data-testid={`audio-${side}`}>
          <span className="project-audio-label">{t(`callRecord.fields.${side}`)}: </span>
          {nationalNumber(audio.call?.[side]) || '—'}
          {audio.call?.[`${side}_name`] && (
            <span className="d-block fw-semibold">{audio.call[`${side}_name`]}</span>
          )}
        </div>
      ))}
      <div className="project-audio-call small" data-testid="audio-call">
        <span className="project-audio-label">{t('projects.audios.columns.call')}: </span>
        {audio.call?.start || '—'}
      </div>
      <div className="project-audio-duration small" data-testid="audio-duration">
        <span className="project-audio-label">{t('projects.audios.columns.duration')}: </span>
        {audio.call?.duration_seconds != null
          ? formatCallDuration(audio.call.duration_seconds)
          : '—'}
      </div>
      <div className="project-audio-product small" data-testid="audio-product">
        <span className="project-audio-label">{t('projects.audios.columns.product')}: </span>
        {audio.call?.target_product_number ?? '—'}
        {audio.call?.target_name && (
          <span
            role="img"
            className="ms-1 text-muted"
            title={t('projects.audios.target', { name: audio.call.target_name })}
            aria-label={t('projects.audios.target', { name: audio.call.target_name })}
            data-testid="audio-target"
          >
            <Crosshair size={12} aria-hidden />
          </span>
        )}
      </div>
      <div className="project-audio-date small">
        <span className="project-audio-label">{t('projects.audios.columns.imported')}: </span>
        {formatDateTime(audio.created_at, i18n.language)}
      </div>
      <div className="project-audio-language small" data-testid="audio-language">
        <span className="project-audio-label">{t('projects.audios.columns.language')}: </span>
        <DetectedLanguage
          language={audio.detected_language}
          probability={audio.language_probability}
          ready={audio.status === 'completed'}
        />
      </div>
      <div className="project-audio-status">
        <Badge bg={STATUS_BADGE[audioState(audio)]} data-testid="audio-state">
          {audio.status === 'queued' && audio.queue_position
            ? t('projects.audios.queuedAt', { position: audio.queue_position })
            : audio.status === 'processing'
              ? t('projects.audios.processingAt', { progress: audio.progress })
              : t(`projects.audios.statuses.${audioState(audio)}`)}
        </Badge>
        {audio.status === 'processing' && (
          <ProgressBar
            now={audio.progress}
            min={0}
            max={100}
            className="mt-1 project-audio-progress"
            aria-label={t('projects.audios.progress', { progress: audio.progress })}
          />
        )}
        {(audio.status === 'processing' || audio.status === 'queued') && (
          <EtaText seconds={audio.eta_seconds} at={audio.eta_at} className="mt-1" />
        )}
        {audio.status === 'error' && audio.error_message && (
          <small className="d-block text-danger mt-1">{audio.error_message}</small>
        )}
      </div>
      {/* While organizing it only has the move to another project. */}
      {(!moving || onTransfer) && (
        <div className="project-audio-actions">
          {!moving &&
            audio.status === 'completed' &&
            (audio.has_summary && onOpenSummary ? (
              <Button
                variant="outline-primary"
                size="sm"
                className="btn-ai"
                onClick={() => onOpenSummary(audio)}
              >
                <Sparkles size={14} className="me-1" />
                {t('projects.audios.openSummary')}
              </Button>
            ) : (
              <Button variant="outline-primary" size="sm" onClick={() => onOpen(audio)}>
                <FileText size={14} className="me-1" />
                {t('projects.audios.open')}
              </Button>
            ))}
          {!moving && audio.status === 'error' && (
            <Button variant="outline-secondary" size="sm" onClick={() => onRetry(audio)}>
              <RotateCcw size={14} className="me-1" />
              {t('projects.audios.retry')}
            </Button>
          )}
          {onTransfer && (audio.status === 'completed' || audio.status === 'error') && (
            <Button
              variant="outline-secondary"
              size="sm"
              onClick={() => onTransfer(audio)}
              title={t('projects.audios.transfer')}
              aria-label={t('projects.audios.transferNamed', { name: audio.file_name })}
            >
              <FolderInput size={14} className="me-1" />
              {t('projects.audios.transferShort')}
            </Button>
          )}
          {!moving && (
            <Button
              variant="link"
              size="sm"
              className="text-danger"
              onClick={() => onDelete(audio)}
              title={t('projects.audios.delete')}
              aria-label={t('projects.audios.deleteNamed', { name: audio.file_name })}
            >
              <Trash2 size={16} />
            </Button>
          )}
        </div>
      )}
    </li>
  );

  // By control (when the project has any), then by the day each call was intercepted.
  const sorted = sortAudios(audios, sort).filter(
    (a) =>
      (stateFilter === 'all' || audioState(a) === stateFilter) &&
      (!targetFilter || a.call?.target_name === targetFilter) &&
      matchesSearch(a, search)
  );
  const filtering = stateFilter !== 'all' || !!targetFilter || !!search.trim();
  const known = new Set(controls.map((c) => c.uuid));
  const groups: AudioGroup[] = controls.length
    ? [
        ...controls.map((c) => ({
          key: c.uuid,
          control: c,
          title: c.name,
          audios: sorted.filter((a) => a.control_uuid === c.uuid),
        })),
        {
          key: 'none',
          control: null,
          title: t('projects.controls.none'),
          audios: sorted.filter((a) => !a.control_uuid || !known.has(a.control_uuid)),
        },
      ].filter((group) => group.control || group.audios.length > 0 || draggable)
    : [{ key: 'all', control: null, title: null, audios: sorted }];

  // Only what the list shows: an audio hidden by the filters is not moved unseen.
  const chosen = sorted.filter((a) => selected.includes(a.uuid));
  // Each control's color, by creation: it stays the same when they are reordered.
  const byCreation = [...controls].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const colorOf = (control: ProjectControl | null) =>
    control
      ? SPEAKER_PALETTE[byCreation.indexOf(control) % SPEAKER_PALETTE.length].bg
      : 'var(--mm-border-strong)';

  const canReorder = !!onReorderControls && controls.length > 1;
  const isClosed = (group: AudioGroup) => !!group.control && closed.includes(group.key);

  /** Moves a control to a place in the list; the others make room for it. */
  const moveControl = (uuid: string, place: number) => {
    const order = controls.map((c) => c.uuid);
    const from = order.indexOf(uuid);
    if (from === -1 || from === place) return;
    order.splice(from, 1);
    order.splice(place, 0, uuid);
    onReorderControls?.(order);
  };

  const dropProps = (group: AudioGroup) =>
    draggable || onReorderControls
      ? {
          onDragOver: (e: DragEvent) => {
            if (
              !e.dataTransfer.types.includes(DRAG_TYPE) &&
              !e.dataTransfer.types.includes(CONTROL_DRAG_TYPE)
            )
              return;
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setDropTarget(group.key);
          },
          onDragLeave: (e: DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
          },
          onDrop: (e: DragEvent) => {
            e.preventDefault();
            setDropTarget(null);
            const moved = e.dataTransfer.getData(CONTROL_DRAG_TYPE);
            if (moved) {
              // It takes the place of the control it is dropped on; on "no control", the last.
              moveControl(
                moved,
                group.control ? controls.indexOf(group.control) : controls.length - 1
              );
              return;
            }
            const audio = audios.find((a) => a.uuid === e.dataTransfer.getData(DRAG_TYPE));
            // Dragging one of the selected audios takes them all.
            if (audio)
              moveTo(chosen.includes(audio) ? chosen : [audio], group.control?.uuid ?? null);
          },
        }
      : {};
  const list = (key: string, items: ProjectAudio[]) => (
    <ul key={key} className="list-group list-group-flush project-audio-list">
      {items.map(renderAudio)}
    </ul>
  );

  /** A control's audios under each target (those without one last). */
  const byTarget = (group: AudioGroup) => {
    const targets = [...new Set(group.audios.map(callTarget))].sort((a, b) =>
      a && b ? a.localeCompare(b, undefined, { numeric: true }) : (a ? 0 : 1) - (b ? 0 : 1)
    );
    if (!targets.some(Boolean)) return list(group.key, group.audios);
    return targets.map((target) => {
      const items = group.audios.filter((a) => callTarget(a) === target);
      const name = target && items.find((a) => a.call?.target_name)?.call?.target_name;
      return (
        <div
          key={target ?? 'none'}
          className="project-audio-target"
          data-testid="audio-target-group"
        >
          <div className="small fw-semibold px-3 pt-2 pb-1">
            {target ? t('projects.controls.target', { target }) : t('projects.controls.noTarget')}
            {name && ` · ${name}`} <span className="text-muted fw-normal">({items.length})</span>
          </div>
          {list(`${group.key}-${target ?? 'none'}`, items)}
        </div>
      );
    });
  };

  const columns = (
    <ul className="list-group list-group-flush project-audio-list">
      <li className="list-group-item project-audio-item project-audio-header" aria-hidden="true">
        <div className="project-audio-name">{t('projects.audios.columns.audio')}</div>
        <div className="project-audio-party">{t('callRecord.fields.caller')}</div>
        <div className="project-audio-party">{t('callRecord.fields.callee')}</div>
        <div className="project-audio-call">{t('projects.audios.columns.call')}</div>
        <div className="project-audio-duration">{t('projects.audios.columns.duration')}</div>
        <div className="project-audio-product">{t('projects.audios.columns.product')}</div>
        <div className="project-audio-date">{t('projects.audios.columns.imported')}</div>
        <div className="project-audio-language">{t('projects.audios.columns.language')}</div>
        <div className="project-audio-status">{t('projects.audios.columns.status')}</div>
        {(!moving || onTransfer) && <div className="project-audio-actions" />}
      </li>
    </ul>
  );

  return (
    <>
      {canMove && (
        <div className="px-3 pt-3">
          {moving ? (
            <div className="project-organize" role="status">
              <Move size={18} className="flex-shrink-0 mt-1" aria-hidden />
              <div className="flex-grow-1">
                <strong>{t('projects.organize.title')}</strong>
                <ul className="small mb-0 ps-3">
                  {draggable && <li>{t('projects.organize.audiosHint')}</li>}
                  {canReorder && <li>{t('projects.organize.controlsHint')}</li>}
                  {onTransfer && <li>{t('projects.organize.transferHint')}</li>}
                </ul>
              </div>
              <Button variant="primary" size="sm" className="flex-shrink-0" onClick={stopMoving}>
                {t('projects.organize.done')}
              </Button>
            </div>
          ) : (
            <Button variant="outline-primary" size="sm" onClick={() => setMoving(true)}>
              <Move size={14} className="me-1" />
              {t('projects.organize.start')}
            </Button>
          )}
        </div>
      )}
      {audios.length > 1 && (
        <div className="d-flex flex-wrap justify-content-end gap-3 px-3 pt-3 pb-1">
          <Form.Control
            type="search"
            size="sm"
            className="project-audio-search"
            placeholder={t('projects.audios.search.placeholder')}
            aria-label={t('projects.audios.search.label')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {targets.length > 0 && (
            <div className="d-flex align-items-center gap-2">
              <Form.Label
                htmlFor="project-audios-target"
                className="mb-0 small text-muted text-nowrap"
              >
                {t('projects.audios.filter.target')}
              </Form.Label>
              <Form.Select
                id="project-audios-target"
                size="sm"
                className="project-audio-search"
                value={targetFilter}
                onChange={(e) => setTargetFilter(e.target.value)}
              >
                <option value="">{t('projects.audios.filter.all')}</option>
                {targets.map(({ name }) => (
                  <option key={name} value={name}>
                    {name} ({audios.filter((a) => a.call?.target_name === name).length})
                  </option>
                ))}
              </Form.Select>
            </div>
          )}
          <div className="d-flex align-items-center gap-2">
            <Form.Label
              htmlFor="project-audios-state"
              className="mb-0 small text-muted text-nowrap"
            >
              {t('projects.audios.filter.label')}
            </Form.Label>
            <Form.Select
              id="project-audios-state"
              size="sm"
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value as AudioState | 'all')}
            >
              <option value="all">{t('projects.audios.filter.all')}</option>
              {STATES.map((state) => (
                <option key={state} value={state}>
                  {t(`projects.audios.statuses.${state}`)} (
                  {audios.filter((a) => audioState(a) === state).length})
                </option>
              ))}
            </Form.Select>
          </div>
          <div className="d-flex align-items-center gap-2">
            <Form.Label htmlFor="project-audios-sort" className="mb-0 small text-muted text-nowrap">
              {t('sortOrder.label')}
            </Form.Label>
            <Form.Select
              id="project-audios-sort"
              size="sm"
              value={sort}
              onChange={(e) => setSort(e.target.value as AudioSort)}
            >
              {AUDIO_SORTS.map((key) => (
                <option key={key} value={key}>
                  {t(`projects.audios.sorts.${key}`)}
                </option>
              ))}
            </Form.Select>
          </div>
        </div>
      )}
      {groups.map((group, place) => (
        <section
          key={group.key}
          data-testid="audio-group"
          className={[
            'project-audio-section',
            group.title && 'project-control-section',
            dropTarget === group.key && 'drop-target',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{ '--control-color': colorOf(group.control) } as CSSProperties}
          {...dropProps(group)}
        >
          {group.title && (
            <div
              className="project-audio-group d-flex flex-wrap align-items-center gap-2 px-3 py-2"
              draggable={!!group.control && canReorder}
              onDragStart={(e: DragEvent) => {
                e.dataTransfer.setData(CONTROL_DRAG_TYPE, group.key);
                e.dataTransfer.effectAllowed = 'move';
              }}
            >
              {group.control && canReorder && (
                <span title={t('projects.controls.drag')}>
                  <GripVertical size={14} className="text-muted" aria-hidden="true" />
                </span>
              )}
              <h6 className="mb-0">
                {group.control ? (
                  <button
                    type="button"
                    className="project-control-toggle"
                    aria-expanded={!isClosed(group)}
                    title={t('projects.controls.toggle')}
                    onClick={() => toggleClosed(group.key)}
                  >
                    {isClosed(group) ? (
                      <ChevronRight size={16} className="me-1" aria-hidden />
                    ) : (
                      <ChevronDown size={16} className="me-1" aria-hidden />
                    )}
                    <Folder size={16} className="project-control-icon me-1" aria-hidden />
                    {group.title}
                  </button>
                ) : (
                  group.title
                )}{' '}
                <small className="project-control-count">
                  {t('projects.audios.title', { count: group.audios.length })}
                </small>
              </h6>
              {draggable && group.audios.length > 0 && !isClosed(group) && (
                <Form.Check
                  id={`project-group-select-${group.key}`}
                  className="mb-0 small"
                  checked={group.audios.every((a) => selected.includes(a.uuid))}
                  onChange={(e) => setAllSelected(group.audios, e.target.checked)}
                  label={t('projects.organize.selectAll')}
                  aria-label={t('projects.organize.selectAllOf', { name: group.title })}
                />
              )}
              {group.control && onEditControl && (
                <Button
                  variant="link"
                  size="sm"
                  className="p-0"
                  onClick={() => group.control && onEditControl(group.control)}
                  aria-label={t('projects.controls.editNamed', { name: group.title })}
                >
                  <Pencil size={14} className="me-1" />
                  {t('common.edit')}
                </Button>
              )}
              {group.control &&
                canReorder &&
                ([-1, 1] as const).map((step) => (
                  <Button
                    key={step}
                    variant="outline-secondary"
                    size="sm"
                    className="py-0"
                    disabled={!controls[place + step]}
                    onClick={() => moveControl(group.key, place + step)}
                    aria-label={t(`projects.controls.${step < 0 ? 'moveUp' : 'moveDown'}`, {
                      name: group.title,
                    })}
                  >
                    {step < 0 ? <ArrowUp size={14} /> : <ArrowDown size={14} />}{' '}
                    {t(`projects.organize.${step < 0 ? 'up' : 'down'}`)}
                  </Button>
                ))}
            </div>
          )}
          {!isClosed(group) && (
            <>
              {group.audios.length === 0 && (
                <p className="small text-muted px-3 py-2 mb-0">
                  {filtering
                    ? t('projects.audios.filter.none')
                    : t(`projects.controls.${draggable ? 'dropHere' : 'empty'}`)}
                </p>
              )}
              {/* One scroll for the titles and the rows, so the columns stay lined up. */}
              {group.audios.length > 0 && (
                <div className="project-audio-scroll">
                  {columns}
                  {group.control ? byTarget(group) : list(group.key, group.audios)}
                </div>
              )}
            </>
          )}
        </section>
      ))}
      {chosen.length > 0 && draggable && (
        <div className="project-move-bar">
          <strong role="status">{t('projects.organize.selected', { count: chosen.length })}</strong>
          <Form.Label htmlFor="project-move-destination" className="mb-0">
            {t('projects.organize.destination')}
          </Form.Label>
          <Form.Select
            id="project-move-destination"
            size="sm"
            className="w-auto"
            value={destination}
            disabled={busy}
            onChange={(e) => setDestination(e.target.value)}
          >
            <option value="">{t('projects.organize.choose')}</option>
            {controls.map((c) => (
              <option key={c.uuid} value={c.uuid}>
                {c.name}
              </option>
            ))}
            <option value="none">{t('projects.controls.none')}</option>
          </Form.Select>
          <Button
            variant="primary"
            size="sm"
            disabled={!destination || busy}
            onClick={() => moveTo(chosen, destination === 'none' ? null : destination)}
          >
            {t('projects.organize.move')}
          </Button>
          <Button
            variant="outline-secondary"
            size="sm"
            disabled={busy}
            onClick={() => setSelected([])}
          >
            {t('projects.organize.clear')}
          </Button>
        </div>
      )}
    </>
  );
}
