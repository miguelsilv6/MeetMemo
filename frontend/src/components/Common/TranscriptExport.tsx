import { Button } from '@govtechsg/sgds-react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';

interface TranscriptExportProps {
  jobId: string | null;
  fileName?: string;
}

/** Exports the transcript (no AI summary). */
export default function TranscriptExport({ jobId, fileName }: TranscriptExportProps) {
  const { t } = useTranslation();

  return (
    <>
      <Button
        variant="outline-secondary"
        className="w-100 mb-2"
        onClick={() => jobId && api.downloadTranscriptMarkdown(jobId, fileName)}
      >
        <Download size={18} className="me-2" />
        {t('transcriptExport.markdown')}
      </Button>
      <Button
        variant="outline-secondary"
        className="w-100 mb-2"
        onClick={() => jobId && api.downloadTranscriptDocx(jobId, fileName)}
      >
        <Download size={18} className="me-2" />
        {t('transcriptExport.word')}
      </Button>
    </>
  );
}
