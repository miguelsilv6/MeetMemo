import { useEffect, useState } from 'react';
import { Badge, Button, Modal, ProgressBar } from '@govtechsg/sgds-react';
import { Activity as ActivityIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import EtaText from '../Common/EtaText';
import { jobRoute, projectRoute } from '../../hooks/useHashRoute';
import { getActivity } from '../../services/api';
import type { Activity, ActivityTask } from '../../types/api';

/** How often the open panel asks the server again. */
const ACTIVITY_POLL_MS = 3000;

const gigabytes = (bytes: number, locale: string) =>
  (bytes / 1024 ** 3).toLocaleString(locale, { maximumFractionDigits: 1 });

/** Where a task's audio is seen: its project while it is transcribed, else its transcript. */
function taskLink(task: ActivityTask): string | null {
  if (task.kind !== 'transcription') return jobRoute(task.job_uuid);
  return task.project_uuid ? projectRoute(task.project_uuid) : null;
}

/**
 * One resource of the machine: its name, its reading and a bar. (React 19
 * ignores the library's default min and max, without which a bar stays empty.)
 */
function Meter({ label, text, percent }: { label: string; text: string; percent: number | null }) {
  return (
    <div>
      <div className="d-flex justify-content-between small">
        <span>{label}</span>
        <span className="text-muted">{text}</span>
      </div>
      {percent !== null && (
        <ProgressBar
          now={percent}
          min={0}
          max={100}
          variant={percent >= 90 ? 'danger' : undefined}
          className="activity-bar"
          ariaLabel={label}
        />
      )}
    </div>
  );
}

function MachineUsage({ machine }: { machine: NonNullable<Activity['machine']> }) {
  const { t, i18n } = useTranslation();
  const { cpu_percent: cpu, memory, gpu, disk } = machine;
  const share = (label: string, percent: number | null) => (
    <Meter
      label={t(`activity.machine.${label}`)}
      text={percent === null ? t('common.notAvailable') : `${percent}%`}
      percent={percent}
    />
  );
  const size = (label: string, used: number | null | undefined, total: number | undefined) =>
    typeof used === 'number' && total ? (
      <Meter
        label={t(`activity.machine.${label}`)}
        text={t('activity.machine.size', {
          used: gigabytes(used, i18n.language),
          total: gigabytes(total, i18n.language),
        })}
        percent={Math.round((100 * used) / total)}
      />
    ) : (
      share(label, null)
    );
  return (
    <div className="activity-machine">
      {share('cpu', cpu)}
      {size('memory', memory?.used, memory?.total)}
      {gpu && share('gpu', gpu.percent)}
      {gpu && size('gpuMemory', gpu.memory_used, gpu.memory_total)}
      {size('disk', disk?.used, disk?.total)}
    </div>
  );
}

function TaskRow({ task, onOpen }: { task: ActivityTask; onOpen: () => void }) {
  const { t } = useTranslation();
  const link = taskLink(task);
  const running = task.status === 'running';
  return (
    <li className="py-2 border-bottom">
      <div className="d-flex justify-content-between align-items-start gap-2">
        <span className="text-break">
          {link ? (
            <a href={link} onClick={onOpen}>
              {task.file_name}
            </a>
          ) : (
            task.file_name
          )}
          <small className="d-block text-muted">
            {t(`activity.kinds.${task.step ?? task.kind}`)}
          </small>
        </span>
        <Badge bg={running ? 'primary' : 'secondary'} className="flex-shrink-0">
          {running
            ? t(task.progress === null ? 'activity.running' : 'activity.runningAt', {
                progress: task.progress,
              })
            : t(task.position === null ? 'activity.queued' : 'activity.queuedAt', {
                position: task.position,
              })}
        </Badge>
      </div>
      {running && task.progress !== null && (
        <ProgressBar
          now={task.progress}
          min={0}
          max={100}
          className="activity-bar my-1"
          ariaLabel={t('projects.audios.progress', { progress: task.progress })}
        />
      )}
      {(running || task.eta_seconds !== null) && (
        <EtaText seconds={task.eta_seconds} at={task.eta_at} />
      )}
    </li>
  );
}

/** The panel's content: asks the server again every few seconds while it is mounted. */
function ActivityPanel({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const [activity, setActivity] = useState<Activity | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed = false;
    const load = async () => {
      try {
        const latest = await getActivity();
        if (closed) return;
        setActivity(latest);
        setError(null);
      } catch (err) {
        if (closed) return;
        setError((err as Error).message);
      }
      timer = setTimeout(load, ACTIVITY_POLL_MS);
    };
    load();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, []);

  return (
    <>
      {error && (
        <p role="alert" className="text-danger small">
          {t('activity.failed', { reason: error })}
        </p>
      )}
      {!activity && !error && <p className="text-muted">{t('common.loading')}</p>}
      {activity && (
        <>
          {activity.machine && (
            <div className="mb-4">
              <h3 className="h6">{t('activity.machine.title')}</h3>
              <MachineUsage machine={activity.machine} />
            </div>
          )}
          <h3 className="h6">{t('activity.tasks')}</h3>
          {activity.tasks.length === 0 ? (
            <p className="text-muted mb-0">{t('activity.empty')}</p>
          ) : (
            <ul className="list-unstyled mb-0">
              {activity.tasks.map((task) => (
                <TaskRow key={`${task.kind}-${task.job_uuid}`} task={task} onOpen={onOpen} />
              ))}
            </ul>
          )}
          {activity.others > 0 && (
            <p className="text-muted small mt-2 mb-0">
              {t('activity.others', { count: activity.others })}
            </p>
          )}
        </>
      )}
    </>
  );
}

/** Opens the server's activity: the tasks under way or waiting and, for the administrator, how busy the machine is. */
export default function ActivityButton() {
  const { t } = useTranslation();
  const [show, setShow] = useState(false);
  const hide = () => setShow(false);
  return (
    <>
      <Button
        variant="outline-primary"
        size="sm"
        onClick={() => setShow(true)}
        aria-label={t('activity.title')}
        className="header-projects-button"
      >
        <ActivityIcon size={16} className="me-1" />
        <span>{t('activity.title')}</span>
      </Button>
      <Modal show={show} onHide={hide} scrollable>
        <Modal.Header closeButton>
          <Modal.Title>{t('activity.title')}</Modal.Title>
        </Modal.Header>
        <Modal.Body>{show && <ActivityPanel onOpen={hide} />}</Modal.Body>
      </Modal>
    </>
  );
}
