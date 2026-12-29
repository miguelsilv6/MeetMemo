import { Button, Card, Form, Table } from '@govtechsg/sgds-react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { AuditEntry } from '../../types/admin';

interface AdminAuditLogProps {
  entries: AuditEntry[];
  loading: boolean;
  onRefresh: () => void;
  /** Who has entries, to read one's alone (`actor`, '' for everyone's). */
  actors?: string[];
  actor?: string;
  onActorChange?: (actor: string) => void;
}

/** Entries of the users' changes: "request:" + method + route (see backend services/audit.py). */
const REQUEST_PREFIX = 'request:';

/** Values longer than this (edited prompts) are collapsed to a preview. */
const PREVIEW_LENGTH = 80;

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (Array.isArray(value)) return value.join(' · ');
  // An event's details (e.g. the template's name and hash).
  if (typeof value === 'object')
    return Object.entries(value)
      .map(([field, detail]) => `${field}: ${formatValue(detail)}`)
      .join(' · ');
  return String(value);
}

function AuditValue({ value }: { value: unknown }) {
  const text = formatValue(value);
  if (text.length <= PREVIEW_LENGTH) return <>{text}</>;
  return (
    <details>
      <summary>{`${text.slice(0, PREVIEW_LENGTH).trimEnd()}…`}</summary>
      <pre className="admin-audit-full">{text}</pre>
    </details>
  );
}

export default function AdminAuditLog({
  entries,
  loading,
  onRefresh,
  actors = [],
  actor = '',
  onActorChange,
}: AdminAuditLogProps) {
  const { t, i18n } = useTranslation();

  const settingLabel = (key: string) =>
    key.startsWith(REQUEST_PREFIX)
      ? t(`admin.audit.requests.${key.slice(REQUEST_PREFIX.length)}`, {
          defaultValue: key.slice(REQUEST_PREFIX.length),
        })
      : key === 'admin_password'
        ? t('admin.audit.passwordChanged')
        : i18n.exists(`admin.audit.events.${key}`)
          ? t(`admin.audit.events.${key}`)
          : t(`admin.settings.fields.${key}.label`, { defaultValue: key });

  return (
    <Card className="mb-4">
      <Card.Header className="d-flex justify-content-between align-items-center">
        <h5 className="mb-0">{t('admin.audit.title')}</h5>
        <div className="d-flex align-items-center gap-2">
          {onActorChange && (
            <Form.Select
              size="sm"
              aria-label={t('admin.audit.byWho')}
              value={actor}
              onChange={(e) => onActorChange(e.target.value)}
              disabled={loading}
            >
              <option value="">{t('admin.audit.everyone')}</option>
              {actors.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Form.Select>
          )}
          <Button variant="outline-secondary" size="sm" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={14} className="me-1" />
            {t('admin.audit.refresh')}
          </Button>
        </div>
      </Card.Header>
      <Card.Body>
        {entries.length === 0 ? (
          <p className="text-muted mb-0">{t('admin.audit.empty')}</p>
        ) : (
          <div className="table-responsive">
            <Table size="sm" className="mb-0 admin-audit-table">
              <thead>
                <tr>
                  <th scope="col">{t('admin.audit.when')}</th>
                  <th scope="col">{t('admin.audit.who')}</th>
                  <th scope="col">{t('admin.audit.setting')}</th>
                  <th scope="col">{t('admin.audit.from')}</th>
                  <th scope="col">{t('admin.audit.to')}</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="text-nowrap">
                      {new Date(entry.changed_at).toLocaleString(i18n.language)}
                    </td>
                    <td>{entry.actor}</td>
                    <td>{settingLabel(entry.setting_key)}</td>
                    <td className="admin-audit-value">
                      <AuditValue value={entry.old_value} />
                    </td>
                    <td className="admin-audit-value">
                      <AuditValue value={entry.new_value} />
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
