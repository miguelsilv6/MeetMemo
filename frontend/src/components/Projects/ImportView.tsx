import { Col, Row } from '@govtechsg/sgds-react';
import { useTranslation } from 'react-i18next';
import ProjectImport from './ProjectImport';

interface ImportViewProps {
  /** Users with unlimited tokens may also import single transcriptions. */
  canImportTranscriptions?: boolean;
  onTranscriptionImported: () => void;
  onOpenProject: (uuid: string) => void;
  onOpenTranscription: (uuid: string, name: string) => void;
}

/** Brings back projects and transcriptions exported here or in another installation. */
export default function ImportView({
  canImportTranscriptions = false,
  onTranscriptionImported,
  onOpenProject,
  onOpenTranscription,
}: ImportViewProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="text-center mb-4">
        <h2 className="mb-2">{t('importPage.title')}</h2>
        <p className="text-muted">{t('importPage.subtitle')}</p>
      </div>
      <Row>
        <Col lg>
          <ProjectImport onOpen={onOpenProject} />
        </Col>
        {canImportTranscriptions && (
          <Col lg>
            <ProjectImport
              kind="transcriptions"
              onImported={onTranscriptionImported}
              onOpen={onOpenTranscription}
            />
          </Col>
        )}
      </Row>
    </>
  );
}
