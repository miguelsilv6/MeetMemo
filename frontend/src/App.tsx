import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation as useI18n } from 'react-i18next';
import { Alert, Button, Card, Container, Modal } from '@govtechsg/sgds-react';
import { ArrowLeft, Shield } from 'lucide-react';
import type { ProjectAudio, ProjectDetail } from './types/projects';
import type { RecentJob, SearchResult, WorkflowStep } from './types/api';
import type { Me } from './types/auth';

// Custom Hooks
import useBackendHealth from './hooks/useBackendHealth';
import useJobHistory from './hooks/useJobHistory';
import useFileUpload from './hooks/useFileUpload';
import useTranscriptPolling from './hooks/useTranscriptPolling';
import useTranscript from './hooks/useTranscript';
import useSpeakerManagement from './hooks/useSpeakerManagement';
import useSummary from './hooks/useSummary';
import useTranslation from './hooks/useTranslation';
import { availableTokens } from './utils/tokens';
import { isForbiddenRoute, routeAfterSignIn } from './utils/signInRoute';
import useHashRoute, {
  ADMIN_ROUTE,
  IMPORT_ROUTE,
  PROJECTS_ROUTE,
  TRANSCRIPTIONS_ROUTE,
  isProjectsRoute,
  parseJobRoute,
  parseProjectRoute,
  projectRoute,
} from './hooks/useHashRoute';
import useSession from './hooks/useSession';
import * as api from './services/api';

// Layout Components
import Header from './components/Layout/Header';
import WorkflowSteps from './components/Layout/WorkflowSteps';
import Footer from './components/Layout/Footer';

// Common Components
import LoadingScreen from './components/Common/LoadingScreen';
import LoadingView from './components/Common/LoadingView';
import ErrorAlert from './components/Common/ErrorAlert';

// View Components
import RecentJobsList from './components/Upload/RecentJobsList';
import UploadView from './components/Upload/UploadView';
import ProcessingView from './components/Processing/ProcessingView';
import TranscriptView from './components/Transcript/TranscriptView';
import SummaryView from './components/Summary/SummaryView';
import LoginView from './components/Auth/LoginView';
import ChangePasswordForm from './components/Auth/ChangePasswordForm';
import ImportView from './components/Projects/ImportView';
import ProjectsView from './components/Projects/ProjectsView';
import ProjectView from './components/Projects/ProjectView';

// Modal Components
import EditSpeakersModal from './components/Modals/EditSpeakersModal';
import { hasDefaultSpeakerNames } from './utils/speakerNames';
import EditTextModal from './components/Modals/EditTextModal';
import EditSummaryModal from './components/Modals/EditSummaryModal';
import SplitSegmentModal from './components/Modals/SplitSegmentModal';

import './App.css';

// Only the administrator needs it.
const AdminView = lazy(() => import('./components/Admin/AdminView'));

function App() {
  const { t } = useI18n();
  // Core application state
  const [currentStep, setCurrentStep] = useState<WorkflowStep>('upload');
  const [jobId, showJobId] = useState<string | null>(null);
  // The same at once, for answers that arrive after another audio was opened.
  const openJobId = useRef<string | null>(null);
  const setJobId = useCallback((id: string | null) => {
    openJobId.current = id;
    showJobId(id);
  }, []);
  const [error, setError] = useState<string | null>(null);
  // The project a transcript was opened from, for the way back to it.
  const [openedFromProject, setOpenedFromProject] = useState<{
    uuid: string;
    name: string;
  } | null>(null);
  // The line a transcript is opened at, from the search.
  const [startAt, setStartAt] = useState<{ uuid: string; time: number } | null>(null);
  const route = useHashRoute();
  const session = useSession();
  const me = session.state.status === 'signedIn' ? session.state.me : null;
  // The administrator and users with unlimited tokens get every option on an audio.
  const privileged = !!me?.is_admin || !!me?.unlimited_tokens;
  // Signed in with a usable account (a temporary password must be replaced first).
  const signedIn = !!me && !me.must_change_password;
  const [showPasswordModal, setShowPasswordModal] = useState(false);

  const refreshSession = session.refresh;

  // Who opens a page that is not theirs goes back to the app.
  const forbidden = isForbiddenRoute(signedIn ? me : null, route);
  useEffect(() => {
    if (forbidden) window.location.hash = '';
  }, [forbidden]);

  // Everyone signs in on the same page (see routeAfterSignIn for where they land).
  const handleSignedIn = (signedInAs: Me) => {
    session.signedIn(signedInAs);
    const next = routeAfterSignIn(signedInAs, route);
    if (next !== null) window.location.hash = next;
  };
  const projectsRoute = isProjectsRoute(route);
  const transcriptionsRoute = route === TRANSCRIPTIONS_ROUTE;
  const importRoute = route === IMPORT_ROUTE;
  const openProjectUuid = parseProjectRoute(route);

  // Backend health check
  const { backendReady, backendError } = useBackendHealth();

  // Transcript management
  const {
    transcript,
    setTranscriptWithColors,
    editingSegment,
    setEditingSegment,
    showEditTextModal,
    handleEditText,
    handleSaveSegmentText,
    handleUpdateSegmentText,
    handleMarkReviewed,
    handleCancelEditText,
    handleInsertSegmentAfter,
    handleMoveSegmentSpeaker,
    handleMoveSegmentTo,
    handleMergeSegmentInto,
    handleBulkMoveSegments,
    handleDeleteSegments,
    splittingSegment,
    showSplitModal,
    handleRequestSplitSegment,
    handleCancelSplitSegment,
    handleSplitSegment,
    canUndo,
    handleUndo,
    canRedo,
    handleRedo,
    handleReplaceText,
    handleLoadNewest,
    handleKeepMine,
    renameSpeakersInHistory,
    saveState,
    saveError,
    retrySaveAt,
    retrySave,
    flushSaves,
  } = useTranscript(jobId, setError);

  // The open audio's transcription is concluded: read-only until that is undone.
  const [concludedJobId, setConcludedJobId] = useState<string | null>(null);
  const readOnly = !!jobId && concludedJobId === jobId;

  // Transcript translation (Portuguese)
  const {
    translatedSegments,
    translating,
    translationProgress,
    translationEngine,
    showTranslation,
    handleToggleTranslation,
  } = useTranslation(jobId, setError, transcript?.segments);

  // Speaker management
  const {
    editingSpeakers,
    setEditingSpeakers,
    focusedSpeaker,
    showEditSpeakersModal,
    handleEditSpeakers,
    handleSaveSpeakers,
    askSpeakerNamesBefore,
    beforeNextStep: speakerNamesBeforeSummary,
    handleSkipSpeakers,
    handleCancelEditSpeakers,
  } = useSpeakerManagement(
    jobId,
    transcript,
    setTranscriptWithColors,
    setError,
    renameSpeakersInHistory
  );

  // Transcript polling (defined before useFileUpload that depends on it)
  const { processingProgress, processingEta, startPolling, stopPolling, setProcessingProgress } =
    useTranscriptPolling(setTranscriptWithColors, setCurrentStep, null, setError);

  // File upload
  const {
    selectedFile,
    uploading,
    fileInputRef,
    handleFileSelect,
    folderInputRef,
    handleFolderSelect,
    handleDragOver,
    handleDrop,
    handleUpload,
    setSelectedFile,
    selectedLanguage,
    setSelectedLanguage,
    selectedSpeakers,
    setSelectedSpeakers,
    applyDefaultLanguage,
    maxUploadMb,
    applyUploadLimit,
  } = useFileUpload(
    setError,
    setCurrentStep,
    setProcessingProgress,
    setJobId,
    setTranscriptWithColors,
    startPolling
  );

  // Job history
  const {
    recentJobs,
    loadingJobs,
    fetchRecentJobs,
    handleLoadJob: loadJob,
    openingJob,
    handleDeleteJob,
  } = useJobHistory(
    backendReady && signedIn,
    setTranscriptWithColors,
    setCurrentStep,
    setJobId,
    setSelectedFile,
    setError,
    handleUpload,
    (uuid) => openJobId.current === uuid
  );

  // Another audio still being followed here must not show up over this one.
  const handleLoadJob = (job: RecentJob, summary?: Promise<unknown>) => {
    stopPolling();
    return loadJob(job, summary);
  };

  // The list is loaded with the page; opening it later shows what changed since.
  useEffect(() => {
    if (transcriptionsRoute && backendReady && signedIn) fetchRecentJobs();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the list opens
  }, [transcriptionsRoute]);

  // Summary management
  const {
    summary,
    generatingSummary,
    summaryTask,
    summaryError,
    editingSummary,
    setEditingSummary,
    showEditSummaryModal,
    setShowEditSummaryModal,
    handleGenerateSummary,
    generateSummaryFor,
    handleRegenerateSummary,
    handleEditSummary,
    handleSaveSummary,
  } = useSummary(jobId, setCurrentStep, setError);

  // A new AI summary uses the speakers' names: while any is still a
  // SPEAKER_xx label, ask for them first (the user may go on without).
  const handleGenerateSummaryWithNames = () => {
    if (!readOnly && !summary?.summary && hasDefaultSpeakerNames(transcript?.segments)) {
      askSpeakerNamesBefore(generateSummaryOfSavedEdits);
      return;
    }
    generateSummaryOfSavedEdits();
  };

  // The summary is made from the transcript on the server: edits not saved yet
  // are saved first, and without them no summary is asked for.
  const generateSummaryOfSavedEdits = async () => {
    if (!(await flushSaves())) {
      setError(t('saveStatus.unsavedBeforeSummary'));
      return;
    }
    handleGenerateSummary();
  };

  // View a past job's summary directly from Recent Meetings, without making
  // the user regenerate it — the backend serves the cached copy for a job
  // that already has one.
  const handleViewRecentSummary = async (job: RecentJob) => {
    const asked = api.generateSummary(job.uuid);
    if (await handleLoadJob(job, asked)) await generateSummaryFor(job.uuid, asked);
  };

  // The tab's title tells how the processing goes while the user is elsewhere,
  // and that it is done until they are back.
  useEffect(() => {
    if (currentStep === 'processing') document.title = `${processingProgress}% · MeetMemo`;
    else if (document.hidden && currentStep === 'transcript' && document.title.includes('%')) {
      document.title = `✓ ${t('processing.doneTitle')} · MeetMemo`;
    } else document.title = 'MeetMemo';
    const reset = () => {
      if (!document.hidden && currentStep !== 'processing') document.title = 'MeetMemo';
    };
    document.addEventListener('visibilitychange', reset);
    return () => document.removeEventListener('visibilitychange', reset);
  }, [currentStep, processingProgress, t]);

  // Start new meeting handler
  const handleStartNewMeeting = () => {
    stopPolling();
    setCurrentStep('upload');
    setSelectedFile(null);
    setJobId(null);
    setError(null);
    setProcessingProgress(0);
    setOpenedFromProject(null);
    if (window.location.hash) window.location.hash = '';
    fetchRecentJobs();
  };

  // Transcribe the open audio again in another language. The server drops
  // everything made from the old transcript; a project audio goes back to its
  // project's queue, a single audio is processed here as after an upload.
  const handleRetranscribe = async (language: string) => {
    if (!jobId) return;
    const uuid = jobId;
    await api.retranscribeJob(uuid, language);
    restartProcessing(uuid);
  };

  // The administrator processes the audio again from the very start.
  const handleReprocess = async () => {
    if (!jobId) return;
    const uuid = jobId;
    await api.reprocessJob(uuid);
    restartProcessing(uuid);
  };

  // An audio put back at the start is processed again by the server's queue.
  const restartProcessing = (uuid: string) => {
    if (openedFromProject) {
      window.location.hash = projectRoute(openedFromProject.uuid);
      return;
    }
    // Leave the job for a moment, so everything kept for it (summary,
    // translation, undo history) resets before it is processed again.
    flushSync(() => setJobId(null));
    setError(null);
    setProcessingProgress(0);
    setCurrentStep('processing');
    setJobId(uuid);
    startPolling(uuid);
  };

  const openProjects = () => {
    window.location.hash = PROJECTS_ROUTE;
  };

  // Open an audio from another page, leaving whatever was open before.
  const leavePage = () => {
    setOpenedFromProject(null);
    window.location.hash = '';
  };

  // Open a processed project audio in the usual transcript view.
  const handleOpenProjectAudio = async (
    project: ProjectDetail,
    audio: ProjectAudio,
    summary = false
  ) => {
    setOpenedFromProject({ uuid: project.uuid, name: project.name });
    window.location.hash = '';
    const job = { uuid: audio.uuid, filename: audio.file_name, status_code: 200 };
    await (summary ? handleViewRecentSummary(job) : handleLoadJob(job));
  };

  // Open an audio found by its text, at the line chosen.
  const handleOpenFound = async (result: SearchResult, time?: number) => {
    if (result.project_uuid) {
      setOpenedFromProject({ uuid: result.project_uuid, name: result.project_name ?? '' });
    }
    setStartAt(time === undefined ? null : { uuid: result.uuid, time });
    await handleLoadJob({ uuid: result.uuid, filename: result.file_name, status_code: 200 });
  };

  const handleLogout = async () => {
    handleStartNewMeeting();
    await session.signOut();
  };

  // The token balance changes with each upload (and comes back if processing
  // fails): refresh it as the workflow moves on or reports an error.
  useEffect(() => {
    if (signedIn && !me?.is_admin) refreshSession();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on workflow changes only
  }, [jobId, currentStep, error]);

  // #/jobs/<uuid> opens one audio's transcript (links from the admin panel).
  const openJobUuid = parseJobRoute(route);
  useEffect(() => {
    if (!openJobUuid || !signedIn) return undefined;
    let cancelled = false;
    api
      .getJobStatus(openJobUuid)
      .then((status) => {
        if (cancelled) return;
        window.location.hash = '';
        handleLoadJob({
          uuid: openJobUuid,
          filename: status.file_name,
          status_code: status.status_code,
        });
      })
      .catch((err: Error) => {
        if (cancelled) return;
        window.location.hash = '';
        setError(err.message);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the route or session changes
  }, [openJobUuid, signedIn]);

  // Show loading screen while backend is initializing
  if (!backendReady && !backendError) {
    return <LoadingScreen backendError={backendError} />;
  }

  // Show error screen if backend failed to load
  if (backendError) {
    return <LoadingScreen backendError={backendError} />;
  }

  // Everything, the admin panel included, needs a signed-in account.
  if (!signedIn && session.state.status !== 'loading' && !me?.must_change_password) {
    return (
      <LoginView
        onSignedIn={handleSignedIn}
        notice={session.state.status === 'error' ? session.state.message : null}
      />
    );
  }
  // Still loading the session, or a temporary password to replace.
  if (!signedIn) {
    return (
      <div className="app">
        <Header onStartNewMeeting={() => {}} />
        <Container className="py-5">
          {session.state.status === 'loading' ? (
            <p className="text-center text-muted py-5">{t('common.loading')}</p>
          ) : (
            <Card className="auth-card mx-auto">
              <Card.Header>
                <h1 className="h5 mb-0">{t('auth.forcedChange.title')}</h1>
              </Card.Header>
              <Card.Body>
                <p className="text-muted small">{t('auth.forcedChange.intro')}</p>
                <ChangePasswordForm
                  onChanged={() => session.refresh()}
                  secondaryAction={
                    <Button variant="outline-secondary" onClick={() => session.signOut()}>
                      {t('auth.menu.logout')}
                    </Button>
                  }
                />
              </Card.Body>
            </Card>
          )}
        </Container>
        <Footer />
      </div>
    );
  }

  return (
    <div className="app">
      <Header
        onStartNewMeeting={handleStartNewMeeting}
        onOpenProjects={route === ADMIN_ROUTE ? undefined : openProjects}
        projectsActive={projectsRoute}
        onOpenTranscriptions={
          route === ADMIN_ROUTE
            ? undefined
            : () => {
                window.location.hash = TRANSCRIPTIONS_ROUTE;
              }
        }
        transcriptionsActive={transcriptionsRoute}
        onOpenImport={
          me?.is_admin
            ? undefined
            : () => {
                window.location.hash = IMPORT_ROUTE;
              }
        }
        importActive={importRoute}
        me={route === ADMIN_ROUTE ? null : me}
        onChangePassword={() => setShowPasswordModal(true)}
        onLogout={handleLogout}
      />
      {route !== ADMIN_ROUTE && !projectsRoute && !transcriptionsRoute && !importRoute && (
        <WorkflowSteps currentStep={currentStep} />
      )}

      <Container className="py-5">
        {me?.is_admin && route !== ADMIN_ROUTE && (
          <Alert show variant="info" className="d-flex align-items-start gap-2 admin-browse-banner">
            <Shield size={18} className="flex-shrink-0 mt-1" aria-hidden="true" />
            <div>{t('auth.adminBanner', { username: me.username })}</div>
          </Alert>
        )}
        {route === ADMIN_ROUTE && me?.is_admin ? (
          <Suspense fallback={<LoadingView message={t('common.loading')} />}>
            <AdminView
              username={me.username}
              onExit={() => {
                window.location.hash = '';
              }}
              onLogout={handleLogout}
              onSessionExpired={refreshSession}
            />
          </Suspense>
        ) : openProjectUuid ? (
          <ProjectView
            key={openProjectUuid}
            projectUuid={openProjectUuid}
            canUpload={!me?.is_admin}
            canExtend={!!me?.is_admin}
            canSkipExpiry={!!me?.unlimited_tokens}
            canTransfer={!!me?.is_admin}
            tokenBalance={me ? availableTokens(me) : null}
            onBalanceChange={refreshSession}
            onBack={openProjects}
            onOpenAudio={handleOpenProjectAudio}
          />
        ) : projectsRoute ? (
          <ProjectsView
            canCreate={!me?.is_admin}
            canSkipExpiry={!!me?.unlimited_tokens}
            onOpenProject={(uuid) => {
              window.location.hash = projectRoute(uuid);
            }}
          />
        ) : importRoute && !me?.is_admin ? (
          <ImportView
            canImportTranscriptions={!!me?.unlimited_tokens}
            onTranscriptionImported={fetchRecentJobs}
            onOpenProject={(uuid) => {
              window.location.hash = projectRoute(uuid);
            }}
            onOpenTranscription={(uuid, filename) => {
              leavePage();
              handleLoadJob({ uuid, filename, status_code: 200 });
            }}
          />
        ) : transcriptionsRoute ? (
          <>
            <ErrorAlert error={error} onClose={() => setError(null)} />
            <RecentJobsList
              all
              recentJobs={recentJobs}
              loadingJobs={loadingJobs}
              handleLoadJob={(job) => {
                leavePage();
                handleLoadJob(job);
              }}
              handleDeleteJob={handleDeleteJob}
              handleViewSummary={(job) => {
                leavePage();
                handleViewRecentSummary(job);
              }}
            />
          </>
        ) : openingJob ? (
          <LoadingView message={t('loading.openingTranscript')} />
        ) : (
          <>
            <ErrorAlert error={error} onClose={() => setError(null)} />

            {openedFromProject && (currentStep === 'transcript' || currentStep === 'summary') && (
              <Button
                variant="link"
                className="px-0 mb-3"
                onClick={() => {
                  window.location.hash = projectRoute(openedFromProject.uuid);
                }}
              >
                <ArrowLeft size={16} className="me-1" />
                {t('projects.backTo', { name: openedFromProject.name })}
              </Button>
            )}

            {/* Step 1: Upload */}
            {currentStep === 'upload' && (
              <UploadView
                uploading={uploading}
                fileInputRef={fileInputRef}
                handleFileSelect={handleFileSelect}
                folderInputRef={folderInputRef}
                handleFolderSelect={handleFolderSelect}
                handleDragOver={handleDragOver}
                handleDrop={handleDrop}
                recentJobs={recentJobs}
                loadingJobs={loadingJobs}
                handleLoadJob={(job) => handleLoadJob(job)}
                handleDeleteJob={handleDeleteJob}
                handleViewSummary={handleViewRecentSummary}
                onOpenFound={handleOpenFound}
                selectedLanguage={selectedLanguage}
                onLanguageChange={setSelectedLanguage}
                selectedSpeakers={selectedSpeakers}
                onSpeakersChange={setSelectedSpeakers}
                onDefaultLanguage={applyDefaultLanguage}
                maxUploadMb={maxUploadMb}
                onUploadLimit={applyUploadLimit}
                onOpenProjects={openProjects}
                canUpload={!me?.is_admin}
                tokenBalance={me ? availableTokens(me) : null}
              />
            )}

            {/* Step 2: Processing */}
            {currentStep === 'processing' && (
              <ProcessingView processingProgress={processingProgress} eta={processingEta} />
            )}

            {/* Step 3: Transcript */}
            {currentStep === 'transcript' && (
              <TranscriptView
                transcript={transcript}
                selectedFile={selectedFile}
                onFileRenamed={(name) => setSelectedFile({ name })}
                jobId={jobId}
                handleEditSpeakers={handleEditSpeakers}
                handleEditText={handleEditText}
                handleMoveSegmentSpeaker={handleMoveSegmentSpeaker}
                handleMoveSegmentTo={handleMoveSegmentTo}
                handleUpdateSegmentText={handleUpdateSegmentText}
                handleMarkReviewed={handleMarkReviewed}
                handleMergeSegmentInto={handleMergeSegmentInto}
                handleBulkMoveSegments={handleBulkMoveSegments}
                handleDeleteSegments={handleDeleteSegments}
                handleInsertSegmentAfter={handleInsertSegmentAfter}
                handleRequestSplitSegment={handleRequestSplitSegment}
                handleGenerateSummary={handleGenerateSummaryWithNames}
                generatingSummary={generatingSummary}
                summaryTask={summaryTask}
                summaryError={summaryError}
                summary={summary}
                translatedSegments={translatedSegments}
                translating={translating}
                translationProgress={translationProgress}
                translationEngine={translationEngine}
                showTranslation={showTranslation}
                handleToggleTranslation={handleToggleTranslation}
                canUndo={canUndo}
                handleUndo={handleUndo}
                canRedo={canRedo}
                handleRedo={handleRedo}
                handleReplaceText={handleReplaceText}
                handleLoadNewest={handleLoadNewest}
                handleKeepMine={handleKeepMine}
                readOnly={readOnly}
                onConcludedChange={(uuid, concluded) => setConcludedJobId(concluded ? uuid : null)}
                saveState={saveState}
                saveError={saveError}
                retrySaveAt={retrySaveAt}
                retrySave={retrySave}
                handleRetranscribe={handleRetranscribe}
                retranscribeLanguage={selectedLanguage}
                handleReprocess={privileged ? handleReprocess : undefined}
                privileged={privileged}
                startAt={startAt?.uuid === jobId ? startAt?.time : undefined}
                onStarted={() => setStartAt(null)}
              />
            )}

            {/* Step 4: Summary */}
            {currentStep === 'summary' && (
              <SummaryView
                summary={summary}
                transcript={transcript}
                selectedFile={selectedFile}
                jobId={jobId}
                handleEditSummary={handleEditSummary}
                handleStartNewMeeting={handleStartNewMeeting}
                setCurrentStep={setCurrentStep}
                handleRegenerateSummary={handleRegenerateSummary}
                generatingSummary={generatingSummary}
                summaryTask={summaryTask}
                summaryError={summaryError}
                privileged={privileged}
              />
            )}
          </>
        )}
      </Container>

      <Footer isAdmin={me?.is_admin} />

      <Modal show={showPasswordModal} onHide={() => setShowPasswordModal(false)}>
        <Modal.Header closeButton>
          <Modal.Title>{t('auth.menu.changePassword')}</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <ChangePasswordForm
            onChanged={() => setShowPasswordModal(false)}
            secondaryAction={
              <Button variant="outline-secondary" onClick={() => setShowPasswordModal(false)}>
                {t('common.cancel')}
              </Button>
            }
          />
        </Modal.Body>
      </Modal>

      {/* Modals */}
      <EditSpeakersModal
        show={showEditSpeakersModal}
        onHide={handleCancelEditSpeakers}
        editingSpeakers={editingSpeakers}
        setEditingSpeakers={setEditingSpeakers}
        focusedSpeaker={focusedSpeaker}
        handleSaveSpeakers={handleSaveSpeakers}
        beforeSummary={speakerNamesBeforeSummary}
        onSkip={handleSkipSpeakers}
      />

      <EditTextModal
        show={showEditTextModal}
        onHide={handleCancelEditText}
        editingSegment={editingSegment}
        setEditingSegment={setEditingSegment}
        handleSaveSegmentText={handleSaveSegmentText}
        transcript={transcript}
        editingSpeakers={editingSpeakers}
      />

      <SplitSegmentModal
        key={splittingSegment?.index ?? 'none'}
        show={showSplitModal}
        onHide={handleCancelSplitSegment}
        segment={splittingSegment}
        jobId={jobId}
        speakers={[...new Set((transcript?.segments ?? []).map((s) => s.speaker))]}
        editingSpeakers={editingSpeakers}
        onSplit={handleSplitSegment}
      />

      <EditSummaryModal
        show={showEditSummaryModal}
        onHide={() => setShowEditSummaryModal(false)}
        editingSummary={editingSummary}
        setEditingSummary={setEditingSummary}
        handleSaveSummary={handleSaveSummary}
      />
    </div>
  );
}

export default App;
