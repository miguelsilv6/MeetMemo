import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, Card, Form } from '@govtechsg/sgds-react';
import { PackageOpen, ShieldCheck, Upload as UploadIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { importProject, importTranscription } from '../../services/projectsApi';
import type { ApiError } from '../../types/api';
import type { ImportedProject } from '../../types/projects';

interface ProjectImportProps {
  /** What the package holds: a whole project, or one transcribed audio. */
  kind?: 'projects' | 'transcriptions';
  onImported?: () => void;
  onOpen: (uuid: string, name: string) => void;
}

/** Imports a project or a transcription exported here or in another installation, once the server has verified it. */
export default function ProjectImport({
  kind = 'projects',
  onImported,
  onOpen,
}: ProjectImportProps) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  // Shown here, next to the button: the page's own alert is out of sight above.
  const [error, setError] = useState<string | null>(null);
  const [imported, setImported] = useState<ImportedProject | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);

  const choose = (chosen: File | undefined) => {
    if (!chosen) return;
    setError(null);
    // A dropped file is not filtered by the input's "accept".
    if (chosen.name.toLowerCase().endsWith('.zip')) setFile(chosen);
    else setError(t(`${kind}.import.notZip`, { name: chosen.name }));
  };

  const handleImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setImporting(true);
    setError(null);
    setImported(null);
    try {
      setImported(await (kind === 'projects' ? importProject : importTranscription)(file));
      onImported?.();
    } catch (err) {
      const { status, message } = err as ApiError;
      setError(status === 422 ? t(`${kind}.import.refused`, { reason: message }) : message);
    } finally {
      setImporting(false);
    }
  };

  return (
    <Card className="mb-4">
      <Card.Header>
        <h5 className="mb-0">
          <PackageOpen size={20} className="me-2" />
          {t(`${kind}.import.title`)}
        </h5>
      </Card.Header>
      <Card.Body>
        <Form onSubmit={handleImport}>
          <div
            className="upload-dropzone text-center mb-2"
            role="button"
            tabIndex={0}
            aria-disabled={importing}
            onClick={() => !importing && inputRef.current?.click()}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !importing) {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!importing) choose(e.dataTransfer.files[0]);
            }}
            style={{ cursor: importing ? 'default' : 'pointer' }}
          >
            <UploadIcon size={32} strokeWidth={1.5} className="text-primary mb-2" />
            <p className="mb-1 text-break">
              {file ? (
                <strong>{file.name}</strong>
              ) : (
                <>
                  <strong>{t('fileUpload.clickToBrowse')}</strong> {t('fileUpload.orDragDrop')}
                </>
              )}
            </p>
            <small className="text-muted">{t(`${kind}.import.file`)}</small>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".zip"
            aria-label={t(`${kind}.import.file`)}
            style={{ display: 'none' }}
            onChange={(e) => {
              choose(e.target.files?.[0]);
              // So that the same file can be chosen again.
              e.target.value = '';
            }}
          />
          <p className="small text-muted">{t(`${kind}.import.hint`)}</p>
          <Button type="submit" variant="outline-primary" disabled={importing || !file}>
            {importing ? t(`${kind}.import.importing`) : t(`${kind}.import.submit`)}
          </Button>
        </Form>
        {error && (
          <Alert show variant="danger" className="mt-3 mb-0" role="alert">
            {error}
          </Alert>
        )}
        {imported && (
          <Alert show variant="success" className="mt-3 mb-0">
            <ShieldCheck size={18} className="me-2" aria-hidden />
            {t(`${kind}.import.done`, { name: imported.name, count: imported.audio_count })}
            <div className="small text-break">SHA-256: {imported.sha256}</div>
            <Button
              variant="link"
              className="px-0"
              onClick={() => onOpen(imported.uuid, imported.name)}
            >
              {t(`${kind}.import.open`)}
            </Button>
          </Alert>
        )}
      </Card.Body>
    </Card>
  );
}
