import { useState } from 'react';
import { Card, Button } from '@govtechsg/sgds-react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import TranscriptExport from '../Common/TranscriptExport';
import * as api from '../../services/api';
import type { SelectedFile } from '../../types/api';

interface ExportSidebarProps {
  jobId: string | null;
  selectedFile: SelectedFile;
  handleStartNewMeeting: () => void;
  privileged?: boolean;
}

export default function ExportSidebar({
  jobId,
  selectedFile,
  handleStartNewMeeting,
  privileged,
}: ExportSidebarProps) {
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);

  const exportSummary = async () => {
    if (!jobId) return;
    setFailed(false);
    try {
      await api.downloadMarkdown(jobId, selectedFile?.name);
    } catch {
      setFailed(true);
    }
  };

  return (
    <Card className="mb-4">
      <Card.Header>
        <h5 className="mb-0">{t('summary.exportOptions')}</h5>
      </Card.Header>
      <Card.Body>
        <h6 className="mb-2 small text-muted">{t('summary.summaryPlusTranscript')}</h6>
        <Button variant="primary" className="w-100 mb-3" onClick={exportSummary}>
          <Download size={18} className="me-2" />
          {t('summary.exportMarkdown')}
        </Button>
        {failed && (
          <p className="text-danger small" role="alert">
            {t('summary.exportFailed')}
          </p>
        )}

        <h6 className="mb-2 small text-muted">{t('summary.transcriptOnly')}</h6>
        <TranscriptExport jobId={jobId} fileName={selectedFile?.name} privileged={privileged} />

        <h6 className="mt-2 mb-2 small text-muted">{t('summary.onlyLines')}</h6>
        <Button
          variant="outline-secondary"
          className="w-100 mb-2"
          title={t('summary.onlyLinesHint')}
          onClick={() => jobId && api.downloadTranscriptMarkdown(jobId, selectedFile?.name, true)}
        >
          <Download size={18} className="me-2" />
          {t('summary.onlyLinesMarkdown')}
        </Button>
        <Button
          variant="outline-secondary"
          className="w-100 mb-2"
          title={t('summary.onlyLinesHint')}
          onClick={() => jobId && api.downloadTranscriptDocx(jobId, selectedFile?.name, true)}
        >
          <Download size={18} className="me-2" />
          {t('summary.onlyLinesWord')}
        </Button>

        <hr />

        <Button variant="outline-secondary" className="w-100" onClick={handleStartNewMeeting}>
          {t('summary.startNewMeeting')}
        </Button>
      </Card.Body>
    </Card>
  );
}
