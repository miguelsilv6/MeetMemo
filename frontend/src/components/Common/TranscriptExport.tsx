import { useState } from 'react';
import { Button, Form } from '@govtechsg/sgds-react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';

interface TranscriptExportProps {
  jobId: string | null;
  fileName?: string;
}

/** Exports the transcript (no AI summary), with or without what comes before its lines. */
export default function TranscriptExport({ jobId, fileName }: TranscriptExportProps) {
  const { t } = useTranslation();
  const [onlyLines, setOnlyLines] = useState(false);

  return (
    <>
      <Form.Check
        type="checkbox"
        id="export-only-lines"
        className="small mb-2"
        checked={onlyLines}
        onChange={(e) => setOnlyLines(e.target.checked)}
        label={t('transcriptExport.onlyLines')}
        title={t('transcriptExport.onlyLinesHint')}
      />
      <Button
        variant="outline-secondary"
        className="w-100 mb-2"
        onClick={() => jobId && api.downloadTranscriptMarkdown(jobId, fileName, onlyLines)}
      >
        <Download size={18} className="me-2" />
        {t('transcriptExport.markdown')}
      </Button>
      <Button
        variant="outline-secondary"
        className="w-100 mb-2"
        onClick={() => jobId && api.downloadTranscriptDocx(jobId, fileName, onlyLines)}
      >
        <Download size={18} className="me-2" />
        {t('transcriptExport.word')}
      </Button>
    </>
  );
}
