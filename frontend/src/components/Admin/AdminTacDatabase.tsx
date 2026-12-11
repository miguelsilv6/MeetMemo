import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card } from '@govtechsg/sgds-react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AdminApiError, getTacDatabase, updateTacDatabase } from '../../services/adminApi';
import type { TacDatabaseStatus } from '../../types/admin';
import { formatDateTime } from '../../utils/projectDates';

interface AdminTacDatabaseProps {
  /** Whether the System tab is on screen (the status is read when it opens). */
  active: boolean;
  onUnauthorized: () => void;
  /** After an update, which the audit trail records. */
  onChanged?: () => void;
}

/** The TAC database IMEIs are looked up in, and a way to download it again from Osmocom. */
export default function AdminTacDatabase({
  active,
  onUnauthorized,
  onChanged,
}: AdminTacDatabaseProps) {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<TacDatabaseStatus | null>(null);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState(false);

  const run = useCallback(
    async (request: () => Promise<TacDatabaseStatus>) => {
      setError(null);
      try {
        setStatus(await request());
        return true;
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) onUnauthorized();
        else setError((err as Error).message);
        return false;
      }
    },
    [onUnauthorized]
  );

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the status when the tab opens
    if (active) run(getTacDatabase);
  }, [active, run]);

  const update = async () => {
    setUpdating(true);
    setUpdated(false);
    if (await run(updateTacDatabase)) {
      setUpdated(true);
      onChanged?.();
    }
    setUpdating(false);
  };

  return (
    <Card className="mb-4" data-testid="tac-database">
      <Card.Header className="d-flex justify-content-between align-items-center">
        <h5 className="mb-0">{t('admin.tac.title')}</h5>
        <Button variant="outline-secondary" size="sm" onClick={update} disabled={updating}>
          <Download size={14} className="me-1" />
          {updating ? t('admin.tac.updating') : t('admin.tac.update')}
        </Button>
      </Card.Header>
      <Card.Body>
        {error && (
          <Alert show variant="danger">
            {t('admin.tac.failed', { reason: error })}
          </Alert>
        )}
        {updated && (
          <Alert show variant="success">
            {t('admin.tac.updated')}
          </Alert>
        )}
        {status && (
          <dl className="row mb-2">
            <dt className="col-sm-4">{t('admin.tac.source')}</dt>
            <dd className="col-sm-8">
              <Badge bg={status.source === 'osmocom' ? 'success' : 'secondary'}>
                {t(`admin.tac.sources.${status.source}`)}
              </Badge>
              {status.updated_at && (
                <span className="text-muted small ms-2">
                  {t('admin.tac.downloaded', {
                    when: formatDateTime(status.updated_at, i18n.language),
                    who: status.updated_by ?? '—',
                  })}
                </span>
              )}
            </dd>
            <dt className="col-sm-4">{t('admin.tac.entries')}</dt>
            <dd className="col-sm-8">{status.entries.toLocaleString(i18n.language)}</dd>
            <dt className="col-sm-4">SHA-256</dt>
            <dd className="col-sm-8 text-break">
              <code>{status.sha256}</code>
            </dd>
          </dl>
        )}
        <p className="small text-muted mb-0">{t('admin.tac.hint', { url: status?.source_url })}</p>
      </Card.Body>
    </Card>
  );
}
