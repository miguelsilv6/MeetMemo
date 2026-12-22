import { Button } from '@govtechsg/sgds-react';
import { Download, PackageOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import * as api from '../../services/api';
import { transcriptionExportUrl } from '../../services/projectsApi';

interface TranscriptExportProps {
  jobId: string | null;
  fileName?: string;
  /** Offers the whole audio as one file, to import it elsewhere. */
  privileged?: boolean;
}

/** Exports the transcript (no AI summary). */
export default function TranscriptExport({
  jobId,
  fileName,
  privileged = false,
}: TranscriptExportProps) {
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
      {privileged && jobId && (
        <a
          className="btn btn-outline-primary w-100 mb-2"
          href={transcriptionExportUrl(jobId)}
          title={t('transcriptExport.packageHint')}
          download
        >
          <PackageOpen size={18} className="me-2" />
          {t('transcriptExport.package')}
        </a>
      )}
    </>
  );
}
