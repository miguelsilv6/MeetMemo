import { useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, Card, Form } from '@govtechsg/sgds-react';
import { PackageOpen, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { importProject } from '../../services/projectsApi';
import type { ApiError } from '../../types/api';
import type { ImportedProject } from '../../types/projects';

interface ProjectImportProps {
  onImported: () => void;
  onOpenProject: (uuid: string) => void;
  onError: (message: string) => void;
}

/** Imports a project exported here or in another installation, once the server has verified it. */
export default function ProjectImport({ onImported, onOpenProject, onError }: ProjectImportProps) {
  const { t } = useTranslation();
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<ImportedProject | null>(null);

  const handleImport = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setImporting(true);
    setImported(null);
    try {
      setImported(await importProject(file));
      onImported();
    } catch (err) {
      const error = err as ApiError;
      onError(
        error.status === 422
          ? t('projects.import.refused', { reason: error.message })
          : error.message
      );
    } finally {
      setImporting(false);
    }
  };

  return (
    <Card className="mb-4">
      <Card.Header>
        <h5 className="mb-0">
          <PackageOpen size={20} className="me-2" />
          {t('projects.import.title')}
        </h5>
      </Card.Header>
      <Card.Body>
        <Form onSubmit={handleImport}>
          <Form.Group controlId="project-import-file" className="mb-3">
            <Form.Label>{t('projects.import.file')}</Form.Label>
            <Form.Control
              type="file"
              accept=".zip"
              disabled={importing}
              onChange={(e) => setFile((e.target as HTMLInputElement).files?.[0] ?? null)}
            />
            <Form.Text className="text-muted">{t('projects.import.hint')}</Form.Text>
          </Form.Group>
          <Button type="submit" variant="outline-primary" disabled={importing || !file}>
            {importing ? t('projects.import.importing') : t('projects.import.submit')}
          </Button>
        </Form>
        {imported && (
          <Alert show variant="success" className="mt-3 mb-0">
            <ShieldCheck size={18} className="me-2" aria-hidden />
            {t('projects.import.done', { name: imported.name, count: imported.audio_count })}
            <div className="small text-break">SHA-256: {imported.sha256}</div>
            <Button variant="link" className="px-0" onClick={() => onOpenProject(imported.uuid)}>
              {t('projects.import.open')}
            </Button>
          </Alert>
        )}
      </Card.Body>
    </Card>
  );
}
