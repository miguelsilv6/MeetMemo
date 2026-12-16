import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Card, Table } from '@govtechsg/sgds-react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AdminApiError, clearErrorLog, getErrorLog } from '../../services/adminApi';
import type { ErrorLogEntry } from '../../types/admin';
import { formatDateTime } from '../../utils/projectDates';

/** How many errors the server keeps (services/error_log.py). */
const KEPT = 2000;

interface AdminErrorLogProps {
  /** Whether the Errors tab is on screen (the log is read when it opens). */
  active: boolean;
  onUnauthorized: () => void;
}

/** The server's and the browsers' errors, newest first, for the administrator. */
export default function AdminErrorLog({ active, onUnauthorized }: AdminErrorLogProps) {
  const { t, i18n } = useTranslation();
  const [entries, setEntries] = useState<ErrorLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setLoading(true);
      setError(null);
      try {
        await action();
        setEntries(await getErrorLog());
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        setError((err as Error).message);
      } finally {
        setLoading(false);
      }
    },
    [onUnauthorized]
  );
  const refresh = useCallback(() => run(async () => undefined), [run]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the log when the tab opens
    if (active) refresh();
  }, [active, refresh]);

  const clear = () => {
    if (window.confirm(t('admin.errors.confirmClear'))) run(clearErrorLog);
  };

  return (
    <Card className="mb-4">
      <Card.Header className="d-flex flex-wrap justify-content-between align-items-center gap-2">
        <h5 className="mb-0">{t('admin.errors.title')}</h5>
        <div className="d-flex gap-2">
          <Button variant="outline-secondary" size="sm" onClick={refresh} disabled={loading}>
            <RefreshCw size={14} className="me-1" />
            {t('admin.errors.refresh')}
          </Button>
          <Button
            variant="outline-danger"
            size="sm"
            onClick={clear}
            disabled={loading || entries.length === 0}
          >
            <Trash2 size={14} className="me-1" />
            {t('admin.errors.clear')}
          </Button>
        </div>
      </Card.Header>
      <Card.Body>
        <p className="small text-muted">{t('admin.errors.intro', { count: KEPT })}</p>
        {error && (
          <Alert show variant="danger" role="alert">
            {error}
          </Alert>
        )}
        {entries.length === 0 ? (
          <p className="text-muted mb-0">{t('admin.errors.empty')}</p>
        ) : (
          <div className="table-responsive">
            <Table size="sm" className="small mb-0">
              <thead>
                <tr>
                  <th scope="col">{t('admin.errors.when')}</th>
                  <th scope="col">{t('admin.errors.source')}</th>
                  <th scope="col">{t('admin.errors.user')}</th>
                  <th scope="col">{t('admin.errors.message')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id} data-testid="error-log-entry">
                    <td className="text-nowrap">
                      {formatDateTime(entry.logged_at, i18n.language)}
                    </td>
                    <td>
                      <Badge bg={entry.source === 'server' ? 'danger' : 'warning'}>
                        {t(`admin.errors.sources.${entry.source}`)}
                      </Badge>
                      {entry.logger && <div className="text-muted">{entry.logger}</div>}
                    </td>
                    <td>{entry.username ?? '—'}</td>
                    <td className="text-break">
                      {entry.message}
                      {entry.url && <div className="text-muted">{entry.url}</div>}
                      {entry.details && (
                        <details>
                          <summary>{t('admin.errors.details')}</summary>
                          <pre className="admin-audit-full">{entry.details}</pre>
                        </details>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Card.Body>
    </Card>
  );
}
