import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Card, Table } from '@govtechsg/sgds-react';
import { Check, Copy, Trash2, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  AdminApiError,
  deleteDocxTemplate,
  getDocxTemplate,
  uploadDocxTemplate,
} from '../../services/adminApi';
import type { DocxTemplateResponse } from '../../types/admin';
import { formatDateTime } from '../../utils/projectDates';

interface AdminDocxTemplateProps {
  /** Whether the Template tab is on screen (the status is read when it opens). */
  active: boolean;
  onUnauthorized: () => void;
  /** After an import or removal, which the audit trail records. */
  onChanged?: () => void;
}

const BLOCKS = new Set(['transcricao', 'dados_chamada']);
const marker = (name: string) => `{{${name}}}`;

/** The Clipboard API only exists on HTTPS (or localhost); over plain HTTP, the old way. */
async function copyText(text: string) {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('copy refused');
}

/** The markers to type in a Word template, and the template the transcript export uses. */
export default function AdminDocxTemplate({
  active,
  onUnauthorized,
  onChanged,
}: AdminDocxTemplateProps) {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState<DocxTemplateResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const run = useCallback(
    async (request: () => Promise<DocxTemplateResponse>) => {
      setError(null);
      try {
        setData(await request());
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
    if (active) run(getDocxTemplate);
  }, [active, run]);

  const change = async (request: () => Promise<DocxTemplateResponse>, done: string) => {
    setBusy(true);
    setNotice(null);
    if (await run(request)) {
      setNotice(done);
      onChanged?.();
    }
    setBusy(false);
  };

  const upload = (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = '';
    if (file) change(() => uploadDocxTemplate(file), t('admin.template.uploaded'));
  };

  const copy = async (name: string) => {
    try {
      await copyText(marker(name));
      setCopied(name);
    } catch {
      setError(t('admin.template.copyFailed'));
    }
  };

  const describe = (name: string) =>
    i18n.exists(`admin.template.markers.${name}`)
      ? t(`admin.template.markers.${name}`)
      : t('admin.template.callField', { field: t(`callRecord.fields.${name}`) });

  const template = data?.template;

  return (
    <div data-testid="docx-template">
      {error && (
        <Alert show variant="danger">
          {error}
        </Alert>
      )}
      {notice && (
        <Alert show variant="success">
          {notice}
        </Alert>
      )}

      <Card className="mb-4">
        <Card.Header>
          <h5 className="mb-0">{t('admin.template.fileTitle')}</h5>
        </Card.Header>
        <Card.Body>
          <p className="mb-3">
            {template
              ? t('admin.template.current', {
                  name: template.file_name,
                  size: Math.max(1, Math.round(template.size / 1024)).toLocaleString(i18n.language),
                  when: formatDateTime(template.updated_at, i18n.language),
                  who: template.updated_by ?? '—',
                })
              : t('admin.template.none')}
          </p>
          <input
            ref={fileInput}
            type="file"
            accept=".docx,.dotx"
            className="d-none"
            aria-label={t('admin.template.choose')}
            onChange={(e) => upload(e.target.files?.[0])}
          />
          <div className="d-flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              <Upload size={14} className="me-1" />
              {template ? t('admin.template.replace') : t('admin.template.choose')}
            </Button>
            {template && (
              <Button
                variant="outline-secondary"
                size="sm"
                disabled={busy}
                onClick={() => change(deleteDocxTemplate, t('admin.template.removed'))}
              >
                <Trash2 size={14} className="me-1" />
                {t('admin.template.remove')}
              </Button>
            )}
          </div>
          <p className="small text-muted mt-3 mb-0">{t('admin.template.fileHint')}</p>
        </Card.Body>
      </Card>

      <Card className="mb-4">
        <Card.Header>
          <h5 className="mb-0">{t('admin.template.markersTitle')}</h5>
        </Card.Header>
        <Card.Body>
          <p className="small text-muted">
            {t('admin.template.markersHint', {
              transcript: marker('transcricao'),
              table: marker('dados_chamada'),
              nuipc: marker('nuipc'),
              nai: marker('nai'),
            })}
          </p>
          {data && (
            <Table size="sm" className="align-middle mb-0">
              <thead>
                <tr>
                  <th scope="col">{t('admin.template.marker')}</th>
                  <th scope="col">{t('admin.template.content')}</th>
                  <th scope="col" className="visually-hidden">
                    {t('admin.template.copy')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.markers.map((name) => (
                  <tr key={name}>
                    <td>
                      <code>{marker(name)}</code>
                    </td>
                    <td>
                      {describe(name)}
                      {BLOCKS.has(name) && (
                        <span className="text-muted small"> — {t('admin.template.ownLine')}</span>
                      )}
                    </td>
                    <td className="text-end">
                      <Button
                        variant="outline-secondary"
                        size="sm"
                        onClick={() => copy(name)}
                        aria-label={t('admin.template.copyMarker', { marker: marker(name) })}
                      >
                        {copied === name ? <Check size={14} /> : <Copy size={14} />}
                        <span className="ms-1">
                          {copied === name ? t('admin.template.copied') : t('admin.template.copy')}
                        </span>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card.Body>
      </Card>
    </div>
  );
}
