import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import { trackCutKey } from '../../utils/segmentCut';
import { Row, Col, Card, Button, ButtonGroup, Modal, Form } from '@govtechsg/sgds-react';
import {
  FileText,
  Users,
  LayoutList,
  LayoutGrid,
  Languages,
  CheckSquare,
  Undo2,
  Redo2,
  Search,
  Lock,
  Trash2,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import TranscriptSegment from './TranscriptSegment';
import TranscriptKanbanView from './TranscriptKanbanView';
import useStableHandler from '../../hooks/useStableHandler';
import MeetingInfoSidebar from './MeetingInfoSidebar';
import SaveStatus, { SaveStatusBadge } from './SaveStatus';
import type { SaveState } from '../../hooks/useTranscriptSaver';
import AudioPlayer from './AudioPlayer';
import { getSpeakerColor } from '../../utils/speakerColors';
import { speakerChannel } from '../../utils/speakerChannel';
import type { AudioPlayerHandle } from './AudioPlayer';
import { formatTime } from '../../utils/timeFormat';
import { findActiveSegmentIndex } from '../../utils/activeSegment';
import { needsReview, nextReviewIndex, reviewTime } from '../../utils/wordConfidence';
import { isTypingTarget } from '../../utils/playerView';
import type { DropPlacement } from '../../utils/moveSegment';
import type { TranslationProgress } from '../../hooks/useTranslation';
import { etaText } from '../../utils/eta';
import ConcludedToggle from './ConcludedToggle';
import { SpellCheckerContext, useSpellChecker } from '../../hooks/useSpellChecker';
import FindBar from './FindBar';
import type { SearchOptions } from '../../utils/textSearch';
import type {
  LlmTask,
  SelectedFile,
  Summary,
  Transcript,
  TranscriptSegment as TranscriptSegmentType,
  TranslationEngine,
} from '../../types/api';

type TranscriptDisplayMode = 'list' | 'kanban';

/** Runs something once it, and the lines rendered before it, are on the page. */
function OnMount({ run }: { run: () => void }) {
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once
  useEffect(run, []);
  return null;
}

interface TranscriptViewProps {
  transcript: Transcript | null;
  selectedFile: SelectedFile;
  jobId: string | null;
  /** Opens the speakers' names, on one of them if given. */
  handleEditSpeakers: (speaker?: string) => void;
  handleEditText: (segment: TranscriptSegmentType, index: number) => void;
  handleMoveSegmentSpeaker: (index: number, newSpeaker: string) => void;
  /** Moves a segment before/after another one (Kanban drag between bubbles). */
  handleMoveSegmentTo?: (
    index: number,
    targetIndex: number,
    placement: DropPlacement,
    speaker: string
  ) => void;
  /** Changes only a segment's text (edited right in its bubble). */
  handleUpdateSegmentText?: (index: number, text: string) => void;
  /** Confirms a line flagged for review as right, without changing it. */
  handleMarkReviewed?: (index: number) => void;
  /** Merges a segment into another one (Kanban drag onto a bubble). */
  handleMergeSegmentInto?: (index: number, targetIndex: number) => void;
  handleBulkMoveSegments: (indices: number[], newSpeaker: string) => void;
  handleDeleteSegments: (indices: number[]) => void;
  handleInsertSegmentAfter: (index: number) => void;
  handleRequestSplitSegment: (
    segment: TranscriptSegmentType,
    index: number,
    cutOffset?: number
  ) => void;
  handleGenerateSummary: () => void;
  generatingSummary: boolean;
  /** The background summary task while it waits or runs. */
  summaryTask?: LlmTask | null;
  /** Why the last summary could not be made (shown next to its button). */
  summaryError?: string | null;
  summary: Summary | null;
  translatedSegments: TranscriptSegmentType[] | null;
  translating: boolean;
  /** Blocks translated so far, while a translation is running. */
  translationProgress?: TranslationProgress | null;
  /** The engine of the translation on screen. */
  translationEngine?: TranslationEngine | null;
  showTranslation: boolean;
  handleToggleTranslation: (segments: TranscriptSegmentType[] | undefined) => void;
  canUndo: boolean;
  handleUndo: () => void;
  canRedo?: boolean;
  handleRedo?: () => void;
  /** Replaces a text in several lines at once. */
  handleReplaceText?: (
    indices: number[],
    query: string,
    replacement: string,
    options: SearchOptions
  ) => void;
  /** Changed elsewhere meanwhile: show that version, or save this one over it. */
  handleLoadNewest?: () => void;
  handleKeepMine?: () => void;
  /** The transcription is concluded: nothing in it can be changed. */
  readOnly?: boolean;
  onConcludedChange?: (jobId: string, concluded: boolean) => void;
  /** Whether the edits are on the server yet (see useTranscriptSaver). */
  saveState?: SaveState;
  saveError?: string | null;
  retrySaveAt?: number | null;
  retrySave?: () => void;
  /** Transcribe the audio again in another language (offered on low confidence). */
  handleRetranscribe?: (language: string) => Promise<void>;
  /** Pre-selected language for that. */
  retranscribeLanguage?: string | null;
  /** Process the audio again from the very start (administrator only). */
  handleReprocess?: () => Promise<void>;
  /** The administrator: can keep an audio outside a project until a later date. */
  privileged?: boolean;
  /** Go to the line at this time (seconds) on opening; `onStarted` says it was done. */
  startAt?: number;
  onStarted?: () => void;
  /** After the audio's file name was changed. */
  onFileRenamed?: (name: string) => void;
}

export default function TranscriptView({
  transcript,
  selectedFile,
  jobId,
  handleEditSpeakers,
  handleEditText,
  handleMoveSegmentSpeaker,
  handleMoveSegmentTo,
  handleUpdateSegmentText,
  handleMarkReviewed,
  handleMergeSegmentInto,
  handleBulkMoveSegments,
  handleDeleteSegments,
  handleInsertSegmentAfter,
  handleRequestSplitSegment,
  handleGenerateSummary,
  generatingSummary,
  summaryTask = null,
  summaryError = null,
  summary,
  translatedSegments,
  translating,
  translationProgress = null,
  translationEngine = null,
  showTranslation,
  handleToggleTranslation,
  canUndo,
  handleUndo,
  canRedo = false,
  handleRedo = () => {},
  handleReplaceText,
  handleLoadNewest,
  handleKeepMine,
  readOnly = false,
  onConcludedChange,
  saveState = 'saved',
  saveError = null,
  retrySaveAt = null,
  retrySave = () => {},
  privileged = false,
  startAt,
  onStarted,
  onFileRenamed,
  handleRetranscribe,
  retranscribeLanguage = null,
  handleReprocess,
}: TranscriptViewProps) {
  const { t, i18n } = useTranslation();
  const spellChecker = useSpellChecker(transcript?.language);
  const [activeSegmentIndex, setActiveSegmentIndex] = useState(-1);
  const [displayMode, setDisplayMode] = useState<TranscriptDisplayMode>('kanban');
  const [selecting, setSelectMode] = useState(false);
  const selectMode = selecting && !readOnly;
  // The lines are memoized: with the same handlers, only those that changed are rendered.
  const editText = useStableHandler(handleEditText);
  const updateText = useStableHandler(handleUpdateSegmentText);
  const moveToSpeaker = useStableHandler(handleMoveSegmentSpeaker);
  const insertAfter = useStableHandler(handleInsertSegmentAfter);
  const requestSplit = useStableHandler(handleRequestSplitSegment);
  const markReviewed = useStableHandler(handleMarkReviewed);
  const mergeIntoPrevious = useStableHandler(
    handleMergeSegmentInto && ((index: number) => handleMergeSegmentInto(index, index - 1))
  );
  const renameSpeaker = useStableHandler(readOnly || selectMode ? undefined : handleEditSpeakers);
  const [finding, setFinding] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [bulkMoveTarget, setBulkMoveTarget] = useState('');
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  // Index of a single segment awaiting delete confirmation.
  const [pendingDeleteIndex, setPendingDeleteIndex] = useState<number | null>(null);
  const audioPlayerRef = useRef<AudioPlayerHandle | null>(null);

  // The waveform coloured by who speaks, in the transcript's speaker colours.
  const speakerSpans = useMemo(
    () =>
      (transcript?.segments ?? []).map((s) => ({
        start: s.start,
        end: s.end,
        color: getSpeakerColor(s.speaker).bg,
        channel: speakerChannel(s.speaker, transcript?.language_detection?.channels),
      })),
    [transcript]
  );

  // A new list with each transcript: it also has the lines rendered again when an edit
  // gives the speakers other colours.
  const speakers = useMemo(
    () => [...new Set((transcript?.segments ?? []).map((s) => s.speaker))],
    [transcript]
  );

  const toggleSelectMode = () => {
    setSelectMode((prev) => !prev);
    setSelectedIndices(new Set());
  };

  const handleToggleSelect = useCallback((index: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  }, []);

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIndices(new Set());
  };

  const handleBulkMove = () => {
    if (!bulkMoveTarget || selectedIndices.size === 0) return;
    handleBulkMoveSegments([...selectedIndices], bulkMoveTarget);
    exitSelectMode();
  };

  const pendingDeleteSegment =
    pendingDeleteIndex !== null ? transcript?.segments?.[pendingDeleteIndex] : undefined;

  const handleConfirmDeleteSegment = () => {
    if (pendingDeleteIndex !== null) handleDeleteSegments([pendingDeleteIndex]);
    setPendingDeleteIndex(null);
  };

  const handleConfirmBulkDelete = () => {
    handleDeleteSegments([...selectedIndices]);
    setShowBulkDeleteConfirm(false);
    exitSelectMode();
  };

  // Translated text to display in place of each segment's original text, by
  // index, when a Portuguese translation is active. Segments themselves (and
  // what gets handed to the edit modal) always stay the original data — only
  // the rendered text is swapped, so editing never overwrites the original
  // with a translation.
  const displayTextByIndex = useMemo(() => {
    if (!showTranslation || !translatedSegments) return undefined;
    return translatedSegments.map((segment) => segment.text);
  }, [showTranslation, translatedSegments]);

  // Handle time update from audio player
  // The last playback time seen, so the highlight can follow the lines when
  // they change (a line moved, inserted or deleted) while the audio is paused.
  const lastTimeRef = useRef<number | null>(null);
  useEffect(trackCutKey, []);

  useEffect(() => {
    if (lastTimeRef.current === null || !transcript?.segments) return;
    const newIndex = findActiveSegmentIndex(transcript.segments, lastTimeRef.current);
    setActiveSegmentIndex((prev) => (newIndex !== prev ? newIndex : prev));
  }, [transcript?.segments]);

  const handleTimeUpdate = useCallback(
    (currentTime: number) => {
      lastTimeRef.current = currentTime;
      if (transcript?.segments) {
        const newIndex = findActiveSegmentIndex(transcript.segments, currentTime);
        setActiveSegmentIndex((prev) => (newIndex !== prev ? newIndex : prev));
      }
    },
    [transcript]
  );

  // Handle seeking to a segment
  const handleSeekToSegment = useCallback((time: number) => {
    if (audioPlayerRef.current?.seekTo) {
      audioPlayerRef.current.seekTo(time);
    }
  }, []);

  // The line whose text is edited in place; Tab moves it to the next line, and
  // past the first or last line the editor just closes.
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const segmentCount = transcript?.segments?.length ?? 0;
  const handleEditingIndexChange = useCallback(
    (index: number | null) =>
      setEditingIndex(index !== null && index >= 0 && index < segmentCount ? index : null),
    [segmentCount]
  );
  const handlePlaySegment = useCallback((segment: TranscriptSegmentType) => {
    audioPlayerRef.current?.toggleSegmentPlayback?.(Number(segment.start), Number(segment.end));
  }, []);

  // Shows a line in the middle of the view, with the audio at `time`.
  const goToLine = useCallback(
    (index: number, time: number, animate = true) => {
      handleSeekToSegment(time);
      setActiveSegmentIndex(index);
      const reduce = !animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      document
        .querySelector(`[data-segment-index="${index}"]`)
        ?.scrollIntoView?.({ block: 'center', behavior: reduce ? 'instant' : 'smooth' });
    },
    [handleSeekToSegment]
  );

  // Guided review: the lines still to check against the audio, and jumping
  // to the next/previous one (N / Shift+N) at its first doubtful word.
  const segments = transcript?.segments;
  const pendingReviews = useMemo(() => (segments ?? []).filter(needsReview).length, [segments]);
  const reviewedLines = useMemo(() => (segments ?? []).some((s) => s.reviewed), [segments]);
  // Opened from the search: go to the line found, once the lines are on the page.
  const goToStart = startAt !== undefined && segments && (
    <OnMount
      run={() => {
        goToLine(findActiveSegmentIndex(segments, startAt), startAt, false);
        onStarted?.();
      }}
    />
  );
  const jumpToReview = useCallback(
    (direction: 1 | -1) => {
      if (!segments) return;
      const index = nextReviewIndex(segments, activeSegmentIndex, direction);
      if (index === null) return;
      goToLine(index, reviewTime(segments[index]));
    },
    [segments, activeSegmentIndex, goToLine]
  );
  const texts = useMemo(
    () => displayTextByIndex ?? (segments ?? []).map((s) => s.text),
    [displayTextByIndex, segments]
  );
  const reviewKeysRef = useRef({
    jumpToReview,
    markActive: () => {},
    undo: () => {},
    redo: () => {},
  });
  useEffect(() => {
    reviewKeysRef.current = {
      jumpToReview,
      markActive: () => {
        const segment = segments?.[activeSegmentIndex];
        if (!readOnly && segment && needsReview(segment)) handleMarkReviewed?.(activeSegmentIndex);
      },
      undo: () => {
        if (canUndo && !readOnly) handleUndo();
      },
      redo: () => {
        if (canRedo && !readOnly) handleRedo();
      },
    };
  });
  useEffect(() => {
    // Same rules as the player's shortcuts: not while typing or with a dialog open.
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey || isTypingTarget(e.target)) return;
      if (document.querySelector('.modal.show')) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key === 'y' || (key === 'z' && e.shiftKey)) reviewKeysRef.current.redo();
        else if (key === 'z') reviewKeysRef.current.undo();
        else return;
        e.preventDefault();
        return;
      }
      // By Shift, not by the letter's case, so Caps Lock does not reverse N.
      if (key === 'n') reviewKeysRef.current.jumpToReview(e.shiftKey ? -1 : 1);
      else if (key === 'r') reviewKeysRef.current.markActive();
      else if (key === 'f') setFinding(true);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <SpellCheckerContext value={spellChecker}>
      {/* The player spans the page, so the waveform is wide enough to find moments in. */}
      <AudioPlayer
        jobId={jobId}
        onTimeUpdate={handleTimeUpdate}
        currentSegmentRef={audioPlayerRef}
        speakerSpans={speakerSpans}
      />
      <Row>
        <Col lg={8} xl={9} className="transcript-main-col">
          <Card className="mb-4 transcript-card">
            {/* Every button stays on one line (all the same height); when they do not
              fit next to the title, the whole toolbar moves below it. */}
            <Card.Header className="d-flex flex-wrap justify-content-between align-items-center gap-2 transcript-header">
              <h5 className="mb-0 text-nowrap">
                <FileText size={20} className="me-2" />
                {t('transcript.title')}
                <SaveStatusBadge saveState={saveState} />
              </h5>
              <div className="d-flex flex-wrap gap-2 align-items-center transcript-toolbar">
                {jobId && (
                  <ConcludedToggle
                    key={jobId}
                    jobId={jobId}
                    unsaved={saveState !== 'saved'}
                    onChange={(concluded) => onConcludedChange?.(jobId, concluded)}
                  />
                )}
                <ButtonGroup>
                  <Button
                    variant={displayMode === 'list' ? 'primary' : 'outline-primary'}
                    size="sm"
                    onClick={() => setDisplayMode('list')}
                    title={t('transcript.listViewTitle')}
                  >
                    <LayoutList size={16} />
                  </Button>
                  <Button
                    variant={displayMode === 'kanban' ? 'primary' : 'outline-primary'}
                    size="sm"
                    onClick={() => setDisplayMode('kanban')}
                    title={t('transcript.kanbanViewTitle')}
                  >
                    <LayoutGrid size={16} />
                  </Button>
                </ButtonGroup>
                {/* Translation always targets European Portuguese, so it is pointless
                  for a transcript that is already in Portuguese. */}
                {transcript?.language !== 'pt' && (
                  <Button
                    variant={showTranslation ? 'primary' : 'outline-primary'}
                    size="sm"
                    onClick={() => handleToggleTranslation(transcript?.segments)}
                    disabled={translating || !transcript?.segments?.length}
                    title={
                      translating && translationProgress
                        ? etaText(
                            translationProgress.etaSeconds,
                            translationProgress.etaAt,
                            t,
                            i18n.language
                          )
                        : t('transcript.translateToPortuguese')
                    }
                  >
                    {translating ? (
                      <span
                        className="spinner-border spinner-border-sm me-1"
                        role="status"
                        aria-hidden="true"
                      ></span>
                    ) : (
                      <Languages size={16} className="me-1" />
                    )}
                    {translating && translationProgress?.queued
                      ? t('llmTask.queued', { count: translationProgress.position ?? 0 })
                      : translating && translationProgress?.preparing
                        ? t('transcript.preparingEngine')
                        : translating && translationProgress
                          ? t('transcript.translatingProgress', { ...translationProgress })
                          : showTranslation
                            ? t('transcript.showOriginal')
                            : t('transcript.translateToPortuguese')}
                    {translating && translationProgress?.etaSeconds != null && (
                      <span className="ms-1" data-testid="translation-eta">
                        ·{' '}
                        {etaText(translationProgress.etaSeconds, null, t, i18n.language, {
                          compact: true,
                        })}
                      </span>
                    )}
                  </Button>
                )}
                <Button
                  variant="outline-primary"
                  size="sm"
                  onClick={() => handleEditSpeakers()}
                  disabled={readOnly}
                >
                  <Users size={16} className="me-1" />
                  {t('transcript.editSpeakers')}
                </Button>
                {pendingReviews > 0 ? (
                  <ButtonGroup size="sm" aria-label={t('transcript.reviewNav')}>
                    <Button
                      variant="outline-warning"
                      onClick={() => jumpToReview(-1)}
                      title={`${t('transcript.previousReview')} (Shift+N)`}
                    >
                      <ChevronLeft size={16} />
                    </Button>
                    <Button
                      variant="outline-warning"
                      onClick={() => jumpToReview(1)}
                      title={`${t('transcript.nextReview')} (N)`}
                    >
                      <AlertTriangle size={14} className="me-1" />
                      {t('transcript.pendingReviews', { count: pendingReviews })}
                      <ChevronRight size={16} className="ms-1" />
                    </Button>
                  </ButtonGroup>
                ) : (
                  reviewedLines && (
                    <span className="small text-success d-inline-flex align-items-center">
                      <CheckCircle2 size={14} className="me-1" />
                      {t('transcript.allReviewed')}
                    </span>
                  )
                )}
                <Button
                  variant="outline-secondary"
                  size="sm"
                  onClick={handleUndo}
                  disabled={!canUndo || readOnly}
                  title={`${t('transcript.undo')} (Ctrl+Z)`}
                >
                  <Undo2 size={16} />
                </Button>
                <Button
                  variant="outline-secondary"
                  size="sm"
                  onClick={handleRedo}
                  disabled={!canRedo || readOnly}
                  title={`${t('transcript.redo')} (Ctrl+Y)`}
                >
                  <Redo2 size={16} />
                </Button>
                <Button
                  variant={finding ? 'primary' : 'outline-secondary'}
                  size="sm"
                  onClick={() => setFinding(!finding)}
                  disabled={!transcript?.segments?.length}
                  title={`${t('transcript.find')} (F)`}
                >
                  <Search size={16} />
                </Button>
                <Button
                  variant={selectMode ? 'primary' : 'outline-secondary'}
                  size="sm"
                  onClick={toggleSelectMode}
                  disabled={!transcript?.segments?.length || readOnly}
                  title={t('transcript.selectSegments')}
                >
                  <CheckSquare size={16} />
                </Button>
              </div>
            </Card.Header>
            <SaveStatus
              saveState={saveState}
              saveError={saveError}
              retryAt={retrySaveAt}
              onRetry={retrySave}
              onLoadNewest={handleLoadNewest}
              onKeepMine={handleKeepMine}
            />
            {readOnly && (
              <div className="small text-muted px-3 py-2 border-bottom" role="status">
                <Lock size={14} className="me-1" aria-hidden="true" />
                {t('transcript.readOnly')}
              </div>
            )}
            {showTranslation && translationEngine && (
              <div
                className="translation-engine-note small text-muted px-3 py-2 border-bottom"
                data-testid="translation-engine-note"
              >
                {t(`transcript.translatedBy.${translationEngine}`)}
              </div>
            )}
            {selectMode && (
              <div className="bulk-actions-bar d-flex flex-wrap gap-2 align-items-center px-3 py-2 border-bottom">
                <span className="text-muted small">
                  {t('bulkActions.selectedCount', { count: selectedIndices.size })}
                </span>
                <Form.Select
                  size="sm"
                  style={{ width: 'auto' }}
                  value={bulkMoveTarget}
                  onChange={(e) => setBulkMoveTarget(e.target.value)}
                  disabled={selectedIndices.size === 0}
                >
                  <option value="">{t('bulkActions.moveTo')}</option>
                  {speakers.map((speaker) => (
                    <option key={speaker} value={speaker}>
                      {speaker}
                    </option>
                  ))}
                </Form.Select>
                <Button
                  variant="outline-primary"
                  size="sm"
                  onClick={handleBulkMove}
                  disabled={selectedIndices.size === 0 || !bulkMoveTarget}
                >
                  {t('bulkActions.move')}
                </Button>
                <Button
                  variant="outline-danger"
                  size="sm"
                  onClick={() => setShowBulkDeleteConfirm(true)}
                  disabled={selectedIndices.size === 0}
                >
                  <Trash2 size={14} className="me-1" />
                  {t('bulkActions.delete')}
                </Button>
                <Button variant="link" size="sm" onClick={exitSelectMode}>
                  {t('bulkActions.cancel')}
                </Button>
              </div>
            )}
            <Card.Body>
              {transcript && transcript.segments ? (
                displayMode === 'kanban' ? (
                  <>
                    <TranscriptKanbanView
                      segments={transcript.segments}
                      displayTextByIndex={displayTextByIndex}
                      activeSegmentIndex={activeSegmentIndex}
                      allAtOnce={startAt !== undefined}
                      handleEditText={editText}
                      onSeekToSegment={handleSeekToSegment}
                      onMoveSegmentSpeaker={handleMoveSegmentSpeaker}
                      onMoveSegmentTo={handleMoveSegmentTo}
                      onMergeSegmentInto={handleMergeSegmentInto}
                      onUpdateText={updateText}
                      onBulkMoveSegments={handleBulkMoveSegments}
                      onDeleteSegments={handleDeleteSegments}
                      onInsertSegmentAfter={insertAfter}
                      onSplitSegment={requestSplit}
                      onRequestDeleteSegment={setPendingDeleteIndex}
                      selectMode={selectMode}
                      selectedIndices={selectedIndices}
                      onToggleSelect={handleToggleSelect}
                      editingIndex={readOnly ? null : editingIndex}
                      onEditingIndexChange={handleEditingIndexChange}
                      onPlaySegment={handlePlaySegment}
                      onMarkReviewed={markReviewed}
                      onRenameSpeaker={renameSpeaker}
                      readOnly={readOnly}
                    />
                    {goToStart}
                  </>
                ) : (
                  <div className="transcript-content">
                    {transcript.segments.map((segment, index) => (
                      <TranscriptSegment
                        key={index}
                        segment={segment}
                        displayText={displayTextByIndex?.[index]}
                        index={index}
                        handleEditText={editText}
                        onUpdateText={updateText}
                        isActive={index === activeSegmentIndex}
                        onSeekToSegment={handleSeekToSegment}
                        onInsertSegmentAfter={insertAfter}
                        onSplitSegment={requestSplit}
                        onDeleteSegment={setPendingDeleteIndex}
                        selectMode={selectMode}
                        isSelected={selectedIndices.has(index)}
                        onToggleSelect={handleToggleSelect}
                        editingIndex={!readOnly && editingIndex === index ? index : null}
                        onEditingIndexChange={handleEditingIndexChange}
                        onPlaySegment={handlePlaySegment}
                        onMarkReviewed={markReviewed}
                        readOnly={readOnly}
                        speakers={speakers}
                        onChangeSpeaker={moveToSpeaker}
                        onRenameSpeaker={renameSpeaker}
                        onMergeIntoPrevious={
                          transcript.segments?.[index - 1]?.speaker === segment.speaker
                            ? mergeIntoPrevious
                            : undefined
                        }
                      />
                    ))}
                    {goToStart}
                  </div>
                )
              ) : (
                <div className="transcript-placeholder text-center text-muted py-5">
                  <FileText size={48} className="mb-3 opacity-50" />
                  <p>{t('transcript.placeholder')}</p>
                </div>
              )}
            </Card.Body>
            {finding && (
              <FindBar
                texts={texts}
                onGoTo={(index) => {
                  if (segments?.[index]) goToLine(index, Number(segments[index].start));
                }}
                onReplace={readOnly || displayTextByIndex ? undefined : handleReplaceText}
                onClose={() => setFinding(false)}
              />
            )}
          </Card>
        </Col>

        <Col lg={4} xl={3}>
          <MeetingInfoSidebar
            selectedFile={selectedFile}
            transcript={transcript}
            handleGenerateSummary={handleGenerateSummary}
            generatingSummary={generatingSummary}
            summaryTask={summaryTask}
            summaryError={summaryError}
            summary={summary}
            jobId={jobId}
            onRetranscribe={handleRetranscribe}
            retranscribeLanguage={retranscribeLanguage}
            onReprocess={handleReprocess}
            onFileRenamed={onFileRenamed}
            onRenameSpeaker={renameSpeaker}
            privileged={privileged}
          />
        </Col>

        <Modal show={pendingDeleteSegment !== undefined} onHide={() => setPendingDeleteIndex(null)}>
          <Modal.Header closeButton>
            <Modal.Title>{t('transcript.deleteSegmentConfirmTitle')}</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            <p>{t('transcript.deleteSegmentConfirmBody')}</p>
            {pendingDeleteSegment && (
              <blockquote className="delete-segment-preview mb-0">
                <small className="text-muted d-block mb-1">
                  {pendingDeleteSegment.speaker} · {formatTime(pendingDeleteSegment.start)} -{' '}
                  {formatTime(pendingDeleteSegment.end)}
                </small>
                {pendingDeleteSegment.text}
              </blockquote>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline-secondary" onClick={() => setPendingDeleteIndex(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" onClick={handleConfirmDeleteSegment}>
              {t('common.delete')}
            </Button>
          </Modal.Footer>
        </Modal>

        <Modal show={showBulkDeleteConfirm} onHide={() => setShowBulkDeleteConfirm(false)}>
          <Modal.Header closeButton>
            <Modal.Title>{t('bulkActions.deleteConfirmTitle')}</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {t('bulkActions.deleteConfirmBody', { count: selectedIndices.size })}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="outline-secondary" onClick={() => setShowBulkDeleteConfirm(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="outline-danger" onClick={handleConfirmBulkDelete}>
              {t('common.delete')}
            </Button>
          </Modal.Footer>
        </Modal>
      </Row>
    </SpellCheckerContext>
  );
}
