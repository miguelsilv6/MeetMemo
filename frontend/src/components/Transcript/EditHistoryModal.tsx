import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Modal } from '@govtechsg/sgds-react';
import { useTranslation } from 'react-i18next';
import { getTranscriptChanges, getTranscriptEdits } from '../../services/api';
import type {
  TranscriptChange,
  TranscriptChangeLine,
  TranscriptChanges,
  TranscriptEdit,
} from '../../types/api';
import { formatDateTime } from '../../utils/projectDates';
import { formatTime } from '../../utils/timeFormat';

interface EditHistoryModalProps {
  show: boolean;
  onHide: () => void;
  jobId: string;
}

function Line({ line, removed }: { line: TranscriptChangeLine; removed: boolean }) {
  const Tag = removed ? 'del' : 'ins';
  return (
    <div className={removed ? 'text-danger' : 'text-success'}>
      <span aria-hidden="true">{removed ? '− ' : '+ '}</span>
      <Tag className="text-decoration-none">
        <span className="text-muted small">[{formatTime(Number(line.start))}]</span>{' '}
        <strong>{line.speaker}:</strong> {line.text}
      </Tag>
    </div>
  );
}

/** Changes as before (removed) and after (added) lines. */
export function ChangeList({ changes }: { changes: TranscriptChange[] }) {
  return (
    <ul className="list-unstyled mb-0 small edit-history-changes">
      {changes.map((change, i) => (
        <li key={i} className="border-start border-2 ps-2 mb-2">
          {change.before.map((line) => (
            <Line key={`b${line.index}`} line={line} removed />
          ))}
          {change.after.map((line) => (
            <Line key={`a${line.index}`} line={line} removed={false} />
          ))}
        </li>
      ))}
    </ul>
  );
}

/** The history itself; mounted each time the window opens, so it is asked again then. */
function EditHistory({ jobId }: { jobId: string }) {
  const { t, i18n } = useTranslation();
  const [edits, setEdits] = useState<TranscriptEdit[] | null>(null);
  const [fromOriginal, setFromOriginal] = useState<TranscriptChanges | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getTranscriptEdits(jobId), getTranscriptChanges(jobId)])
      .then(([history, changes]) => {
        if (cancelled) return;
        setEdits(history);
        setFromOriginal(changes);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  if (failed) {
    return (
      <Alert show variant="danger" className="mb-0">
        {t('editHistory.failed')}
      </Alert>
    );
  }
  if (!edits || !fromOriginal) return <p className="mb-0">{t('editHistory.loading')}</p>;

  return (
    <>
      <h6>{t('editHistory.fromOriginal')}</h6>
      {fromOriginal.change_count === 0 ? (
        <p className="text-muted">{t('editHistory.unchanged')}</p>
      ) : (
        <details className="mb-4">
          <summary>{t('editHistory.changedLines', { count: fromOriginal.change_count })}</summary>
          <div className="mt-2">
            <ChangeList changes={fromOriginal.changes} />
          </div>
        </details>
      )}

      <h6>{t('editHistory.history')}</h6>
      {edits.length === 0 ? (
        <p className="text-muted mb-0">{t('editHistory.noEdits')}</p>
      ) : (
        <ol className="list-unstyled mb-0">
          {edits.map((edit) => (
            <li key={edit.id} className="mb-3" data-testid="edit-history-entry">
              <div className="d-flex flex-wrap align-items-center gap-2">
                <Badge bg={edit.kind === 'retranscription' ? 'warning' : 'secondary'}>
                  {t(`editHistory.kinds.${edit.kind}`)}
                </Badge>
                <span>{formatDateTime(edit.edited_at, i18n.language)}</span>
                <span className="text-muted">
                  {t('editHistory.by', { user: edit.edited_by ?? t('common.unknown') })}
                </span>
              </div>
              {edit.changes.length > 0 && (
                <details className="mt-1">
                  <summary className="small">
                    {t(
                      edit.kind === 'retranscription'
                        ? 'editHistory.discardedLines'
                        : 'editHistory.changedLines',
                      { count: edit.change_count }
                    )}
                  </summary>
                  <div className="mt-2">
                    <ChangeList changes={edit.changes} />
                  </div>
                </details>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

/**
 * Who changed the transcript, when and how, and how it now differs from the
 * one transcribed: the record a transcript used as evidence needs.
 */
export default function EditHistoryModal({ show, onHide, jobId }: EditHistoryModalProps) {
  const { t } = useTranslation();
  return (
    <Modal show={show} onHide={onHide} size="lg" scrollable>
      <Modal.Header closeButton>
        <Modal.Title>{t('editHistory.title')}</Modal.Title>
      </Modal.Header>
      <Modal.Body data-testid="edit-history">
        <p className="text-muted small">{t('editHistory.intro')}</p>
        {show && <EditHistory jobId={jobId} />}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onHide}>
          {t('common.close')}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
