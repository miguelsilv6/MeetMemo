import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Button, Modal } from '@govtechsg/sgds-react';
import { AlertTriangle, Download, FileText, Phone, RadioTower, Upload } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';
import { formatDateTime } from '../../utils/projectDates';
import {
  PHONE_ATTRIBUTES,
  cellSites,
  columnsOf,
  elementsOf,
  fieldLabel,
  formatCallDuration,
  nationalNumber,
  type CellSite,
} from '../../utils/callRecord';
import type {
  CallRecord,
  CallRecordDevice,
  CallRecordElement,
  CallRecordSummary,
} from '../../types/api';

// The map library is large: loaded when the map is first opened.
const CellMap = lazy(() => import('./CellMap'));

// The groups of child elements the details show, by their tag in the file.
const GROUPS = [
  ['participants', 'Participantes_do_produto'],
  ['cells', 'Coordenadas_da_célula'],
  ['events', 'Etiqueta'],
  ['files', 'Ficheiros_de_produtos'],
] as const;

/** The summary fields the sidebar shows, in order (the rest are in the details). */
const SIDEBAR_FIELDS: (keyof CallRecordSummary)[] = [
  'target_name',
  'target',
  'caller',
  'caller_imei',
  'caller_device',
  'callee',
  'callee_imei',
  'callee_device',
  'start',
  'end',
  'duration_seconds',
  'answered_at',
];

/** The summary fields of the details, in order. */
const DETAIL_FIELDS: (keyof CallRecordSummary)[] = [
  'target_product_number',
  'product_type',
  'product_subtype',
  'protocol',
  'start',
  'end',
  'duration_seconds',
  'answered_at',
  'direction',
  'caller',
  'caller_imei',
  'caller_device',
  'callee',
  'callee_imei',
  'callee_device',
  'recorded',
  'end_reason',
  'case',
  'target',
  'target_name',
  'interception_criterion',
];

// The summary's phone numbers, shown without the Portuguese country code.
const PHONE_FIELDS = new Set<keyof CallRecordSummary>(['caller', 'callee', 'target']);

function value(summary: CallRecordSummary, key: keyof CallRecordSummary): string | null {
  if (key === 'duration_seconds') return formatCallDuration(summary.duration_seconds);
  const raw = summary[key];
  if (raw === null || raw === undefined || raw === '') return null;
  if (!PHONE_FIELDS.has(key)) return String(raw);
  const number = nationalNumber(String(raw));
  // "De" / "Para" with the name the inquiry gives the number.
  const name =
    key === 'caller' ? summary.caller_name : key === 'callee' ? summary.callee_name : null;
  return name ? `${number} (${name})` : number;
}

/** An attribute of the file as shown: phone numbers without the Portuguese country code. */
function attributeValue(name: string, raw: string | undefined): string {
  return PHONE_ATTRIBUTES.has(name) ? nationalNumber(raw ?? '') : (raw ?? '');
}

function DeviceTable({ devices }: { devices: CallRecordDevice[] }) {
  const { t } = useTranslation();
  const check = (device: CallRecordDevice) =>
    device.check_digit_valid === null
      ? t('callRecord.devices.computed', { digit: device.check_digit })
      : t(device.check_digit_valid ? 'callRecord.devices.matches' : 'callRecord.devices.differs', {
          digit: device.check_digit,
          given: device.given_check_digit,
        });
  return (
    <div className="table-responsive mb-1">
      <table className="table table-sm small mb-0">
        <thead>
          <tr>
            <th scope="col">IMEI</th>
            <th scope="col">TAC</th>
            <th scope="col">{t('callRecord.devices.brand')}</th>
            <th scope="col">{t('callRecord.devices.model')}</th>
            <th scope="col">{t('callRecord.devices.checkDigit')}</th>
          </tr>
        </thead>
        <tbody>
          {devices.map((device) => (
            <tr key={device.imei}>
              <td>
                {device.full_imei}
                {device.full_imei !== device.imei && (
                  <div className="text-muted">
                    {t('callRecord.devices.inFile', { imei: device.imei })}
                  </div>
                )}
                {device.kind !== 'imei' && (
                  <span className="text-muted">
                    {' '}
                    ({t(`callRecord.devices.kind.${device.kind}`)})
                  </span>
                )}
              </td>
              <td>{device.tac}</td>
              <td>{device.brand ?? t('callRecord.devices.unknown')}</td>
              <td>
                {device.model ?? '—'}
                {device.other_names && <span className="text-muted"> ({device.other_names})</span>}
              </td>
              <td>{check(device)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ElementTable({ elements }: { elements: CallRecordElement[] }) {
  const columns = columnsOf(elements);
  return (
    <div className="table-responsive mb-3">
      <table className="table table-sm small mb-0">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className="fw-semibold">
                {fieldLabel(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {elements.map((element, index) => (
            <tr key={index}>
              {columns.map((column) => (
                <td key={column}>{attributeValue(column, element.attributes[column])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CallRecordDetails({
  record,
  jobId,
  show,
  onHide,
  onReplace,
  busy,
}: {
  record: CallRecord;
  jobId: string;
  show: boolean;
  onHide: () => void;
  onReplace: () => void;
  busy: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { summary, elements, attributes } = record.data;
  const devices = record.devices ?? [];
  return (
    <Modal show={show} onHide={onHide} size="xl" scrollable>
      <Modal.Header closeButton>
        <Modal.Title>{t('callRecord.title')}</Modal.Title>
      </Modal.Header>
      <Modal.Body data-testid="call-record-details">
        <p className="small text-muted">{t('callRecord.timesAsInFile')}</p>
        <table className="table table-sm mb-4">
          <tbody>
            {DETAIL_FIELDS.filter((key) => value(summary, key) !== null).map((key) => (
              <tr key={key}>
                <th scope="row" className="fw-normal text-muted w-50">
                  {t(`callRecord.fields.${key}`)}
                </th>
                <td>{value(summary, key)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {devices.length > 0 && (
          <section className="mb-3">
            <h6>{t('callRecord.devices.title')}</h6>
            <DeviceTable devices={devices} />
            <p className="small text-muted mb-0">
              {t(
                devices.some((device) => device.source)
                  ? 'callRecord.devices.online'
                  : 'callRecord.devices.source'
              )}
            </p>
          </section>
        )}
        {GROUPS.map(([group, tag]) => {
          const found = elementsOf(elements, tag);
          if (found.length === 0) return null;
          return (
            <section key={group}>
              <h6>{t(`callRecord.groups.${group}`)}</h6>
              <ElementTable elements={found} />
            </section>
          );
        })}
        <details className="mb-3">
          <summary className="fw-semibold">
            {t('callRecord.allFields', { count: Object.keys(attributes).length })}
          </summary>
          <table className="table table-sm small mt-2 mb-0">
            <tbody>
              {Object.entries(attributes).map(([name, field]) => (
                <tr key={name}>
                  <th scope="row" className="fw-normal text-muted w-50">
                    {fieldLabel(name)}
                  </th>
                  <td>{attributeValue(name, field)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
        <h6>{t('callRecord.provenance')}</h6>
        <ul className="small list-unstyled mb-0">
          <li>
            {t('callRecord.imported', {
              name: record.source_name,
              who: record.imported_by ?? '—',
              when: formatDateTime(record.imported_at, i18n.language),
            })}
          </li>
          <li className="text-break">
            SHA-256: <code>{record.sha256}</code>
          </li>
          {record.history.map((entry) => (
            <li key={`${entry.sha256}-${entry.replaced_at}`} className="text-muted text-break">
              {t('callRecord.replaced', {
                name: entry.source_name,
                sha256: entry.sha256,
                who: entry.replaced_by ?? '—',
                when: formatDateTime(entry.replaced_at, i18n.language),
              })}
            </li>
          ))}
        </ul>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" disabled={busy} onClick={onReplace}>
          <Upload size={16} className="me-1" />
          {t('callRecord.replace')}
        </Button>
        <a className="btn btn-outline-secondary" href={api.callRecordFileUrl(jobId)} download>
          <Download size={16} className="me-1" />
          {t('callRecord.download')}
        </a>
        <Button variant="outline-secondary" onClick={onHide}>
          {t('common.close')}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

function CellMapModal({
  sites,
  show,
  onHide,
}: {
  sites: CellSite[];
  show: boolean;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal show={show} onHide={onHide} size="lg">
      <Modal.Header closeButton>
        <Modal.Title>{t('callRecord.map.title')}</Modal.Title>
      </Modal.Header>
      <Modal.Body>
        <Suspense fallback={t('common.loading')}>{show && <CellMap sites={sites} />}</Suspense>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="outline-secondary" onClick={onHide}>
          {t('common.close')}
        </Button>
      </Modal.Footer>
    </Modal>
  );
}

/**
 * The audio's call record (its TranslatedPRI.xml): the main fields, a way to
 * import or replace the file, and every detail in a window.
 */
export default function CallRecordSection({ jobId }: { jobId: string }) {
  const { t } = useTranslation();
  // undefined: still loading; null: the audio has none.
  const [record, setRecord] = useState<CallRecord | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getCallRecord(jobId)
      .then((found) => {
        if (!cancelled) setRecord(found);
      })
      .catch(() => {
        if (!cancelled) setRecord(null);
      });
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      setRecord(await api.uploadCallRecord(jobId, file));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const elements = record?.data.elements;
  const sites = useMemo(() => cellSites(elements ?? []), [elements]);

  if (record === undefined) return null;
  const summary = record?.data.summary;

  return (
    <div className="info-item mb-3" data-testid="call-record">
      <small className="text-muted d-flex align-items-center gap-1">
        <Phone size={12} />
        {t('callRecord.title')}
      </small>
      {record && summary ? (
        <>
          {record.guid_matches_audio === false && (
            <Alert show variant="warning" className="py-2 px-2 my-2 small d-flex gap-2">
              <AlertTriangle size={16} className="flex-shrink-0 mt-1" />
              <span>{t('callRecord.guidMismatch', { guid: summary.guid })}</span>
            </Alert>
          )}
          <dl className="call-record-fields small mb-1 mt-1">
            {summary.target_product_number && (
              <div className="d-flex gap-2 fw-bold">
                <dt>{t('callRecord.fields.target_product_number')}</dt>
                <dd className="mb-0 text-break">{summary.target_product_number}</dd>
              </div>
            )}
            {SIDEBAR_FIELDS.filter((key) => value(summary, key) !== null).map((key) => (
              <div key={key} className="d-flex gap-2">
                <dt className="fw-normal text-muted">{t(`callRecord.fields.${key}`)}</dt>
                <dd className="mb-0 text-break">{value(summary, key)}</dd>
              </div>
            ))}
          </dl>
          <div className="d-flex flex-column align-items-start gap-2">
            <Button variant="link" size="sm" className="p-0" onClick={() => setShowDetails(true)}>
              <FileText size={14} className="me-1" />
              {t('callRecord.showAll')}
            </Button>
            {sites.length > 0 && (
              <Button variant="outline-primary" size="sm" onClick={() => setShowMap(true)}>
                <RadioTower size={14} className="me-1" />
                {t('callRecord.map.open')}
              </Button>
            )}
          </div>
          <CallRecordDetails
            record={record}
            jobId={jobId}
            show={showDetails}
            onHide={() => setShowDetails(false)}
            onReplace={() => inputRef.current?.click()}
            busy={busy}
          />
          <CellMapModal sites={sites} show={showMap} onHide={() => setShowMap(false)} />
        </>
      ) : (
        <div className="small">
          <span className="text-muted d-block">{t('callRecord.none')}</span>
          <Button
            variant="link"
            size="sm"
            className="p-0"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={14} className="me-1" />
            {t('callRecord.attach')}
          </Button>
        </div>
      )}
      {busy && <div className="small text-muted">{t('callRecord.importing')}</div>}
      {error && (
        <Alert show variant="danger" className="py-2 px-2 mt-2 mb-0 small" role="alert">
          {t('callRecord.importFailed', { reason: error })}
        </Alert>
      )}
      <input
        ref={inputRef}
        type="file"
        accept=".xml,application/xml,text/xml"
        aria-label={t('callRecord.attach')}
        style={{ display: 'none' }}
        onChange={(e) => importFile(e.target.files?.[0])}
      />
    </div>
  );
}
