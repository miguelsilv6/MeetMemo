import { useEffect } from 'react';
import type { ChangeEvent, ComponentProps, DragEvent, RefObject } from 'react';
import { Alert, Row, Col, Button } from '@govtechsg/sgds-react';
import { FolderOpen } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import FileUploadCard from './FileUploadCard';
import ProjectImport from '../Projects/ProjectImport';
import RecentJobsList from './RecentJobsList';
import TranscriptSearch from './TranscriptSearch';
import * as api from '../../services/api';
import type { RecentJob, SearchResult } from '../../types/api';

interface UploadViewProps {
  uploading: boolean;
  fileInputRef: RefObject<HTMLInputElement | null>;
  handleFileSelect: (event: ChangeEvent<HTMLInputElement>) => void;
  folderInputRef?: RefObject<HTMLInputElement | null>;
  handleFolderSelect?: (event: ChangeEvent<HTMLInputElement>) => void;
  handleDragOver: (e: DragEvent<HTMLDivElement>) => void;
  handleDrop: (e: DragEvent<HTMLDivElement>) => void;
  recentJobs: RecentJob[];
  loadingJobs: boolean;
  handleLoadJob: (job: RecentJob) => void;
  handleDeleteJob: (uuid: string) => Promise<void> | void;
  handleViewSummary: (job: RecentJob) => void;
  /** Open an audio found by its text, at the line chosen. */
  onOpenFound?: (result: SearchResult, time?: number) => void;
  selectedLanguage: string | null;
  onLanguageChange: (language: string | null) => void;
  /** How many people speak in the next upload (null = diarization decides). */
  selectedSpeakers?: number | null;
  onSpeakersChange?: (count: number | null) => void;
  /** Receives the admin-configured default language each time this view opens. */
  onDefaultLanguage: (language: string | null) => void;
  /** Largest file accepted, in MB (null until known). */
  maxUploadMb?: number | null;
  /** Receives the admin-configured upload limit each time this view opens. */
  onUploadLimit?: (maxUploadMb: number) => void;
  /** Open the projects page, for several audios of the same case. */
  onOpenProjects?: () => void;
  /** Import an exported transcription (users with unlimited tokens only). */
  importActions?: Pick<ComponentProps<typeof ProjectImport>, 'onImported' | 'onOpen' | 'onError'>;
  /** False for the administrator, who browses users' audios but uploads none. */
  canUpload?: boolean;
  /** Tokens left (1 token = 1 transcription); null when unknown. */
  tokenBalance?: number | null;
}

export default function UploadView({
  uploading,
  fileInputRef,
  handleFileSelect,
  folderInputRef,
  handleFolderSelect,
  handleDragOver,
  handleDrop,
  recentJobs,
  loadingJobs,
  handleLoadJob,
  handleDeleteJob,
  handleViewSummary,
  onOpenFound,
  selectedLanguage,
  onLanguageChange,
  selectedSpeakers = null,
  onSpeakersChange = () => {},
  onDefaultLanguage,
  maxUploadMb = null,
  onUploadLimit,
  onOpenProjects,
  importActions,
  canUpload = true,
  tokenBalance = null,
}: UploadViewProps) {
  const { t } = useTranslation();

  // Refetched on every visit, so a default changed in the admin panel shows up
  // as soon as the user comes back here.
  useEffect(() => {
    let cancelled = false;
    api
      .getPublicConfig()
      .then((config) => {
        if (cancelled) return;
        onDefaultLanguage(config.default_language);
        onUploadLimit?.(config.max_upload_mb);
      })
      .catch(() => {
        // Keep auto-detect if the config can't be loaded.
      });
    return () => {
      cancelled = true;
    };
  }, [onDefaultLanguage, onUploadLimit]);

  return (
    <Row className="justify-content-center">
      <Col lg={10}>
        <div className="text-center mb-4">
          <h2 className="mb-2">{t('upload.title')}</h2>
          <p className="text-muted">{t('upload.subtitle')}</p>
        </div>

        {canUpload && tokenBalance === 0 && (
          <Alert show variant="warning" className="text-center">
            {t('auth.noTokens')}
          </Alert>
        )}

        {canUpload && tokenBalance !== 0 && (
          <Row className="g-4">
            <Col xs={12}>
              <FileUploadCard
                uploading={uploading}
                fileInputRef={fileInputRef}
                handleFileSelect={handleFileSelect}
                folderInputRef={folderInputRef}
                handleFolderSelect={handleFolderSelect}
                handleDragOver={handleDragOver}
                handleDrop={handleDrop}
                selectedLanguage={selectedLanguage}
                onLanguageChange={onLanguageChange}
                selectedSpeakers={selectedSpeakers}
                onSpeakersChange={onSpeakersChange}
                maxUploadMb={maxUploadMb}
              />
            </Col>
          </Row>
        )}

        {canUpload && onOpenProjects && (
          <p className="text-center text-muted small mt-3 mb-0">
            {t('projects.uploadHint')}{' '}
            <Button
              variant="link"
              size="sm"
              className="p-0 align-baseline"
              onClick={onOpenProjects}
            >
              <FolderOpen size={14} className="me-1" />
              {t('projects.uploadHintButton')}
            </Button>
          </p>
        )}

        {importActions && (
          <div className="mt-4">
            <ProjectImport kind="transcriptions" {...importActions} />
          </div>
        )}

        {onOpenFound && <TranscriptSearch onOpen={onOpenFound} />}

        <RecentJobsList
          recentJobs={recentJobs}
          loadingJobs={loadingJobs}
          handleLoadJob={handleLoadJob}
          handleDeleteJob={handleDeleteJob}
          handleViewSummary={handleViewSummary}
        />
      </Col>
    </Row>
  );
}
