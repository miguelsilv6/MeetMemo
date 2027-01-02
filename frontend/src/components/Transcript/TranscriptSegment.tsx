import { memo, useRef, useEffect, useState } from 'react';
import type { SyntheticEvent } from 'react';
import { Badge, Button, Form } from '@govtechsg/sgds-react';
import { AlertTriangle, ListStart, Pencil, Play, Plus, Scissors, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getSpeakerColor, getSpeakerBorderColor } from '../../utils/speakerColors';
import { formatTime } from '../../utils/timeFormat';
import type { TranscriptSegment as TranscriptSegmentType } from '../../types/api';
import { reviewHint } from '../../utils/wordConfidence';
import SegmentText from './SegmentText';
import { altClickCut } from '../../utils/segmentCut';
import OriginalTimes from './OriginalTimes';
import InlineTextEditor from './InlineTextEditor';

interface TranscriptSegmentProps {
  segment: TranscriptSegmentType;
  /** Text to render instead of `segment.text` (e.g. an active translation). */
  displayText?: string;
  index: number;
  /** Opens the full editor (text, times and speaker): the pencil button. */
  handleEditText: (segment: TranscriptSegmentType, index: number) => void;
  /** Saves a new text edited right in the bubble (double click); without it, a double click opens the full editor. */
  onUpdateText?: (index: number, text: string) => void;
  isActive: boolean;
  onSeekToSegment: (time: number) => void;
  onInsertSegmentAfter: (index: number) => void;
  onSplitSegment: (segment: TranscriptSegmentType, index: number, cutOffset?: number) => void;
  /** Asks to delete this segment; the caller confirms before deleting. */
  onDeleteSegment?: (index: number) => void;
  /** When true, the segment renders as a checkbox row for bulk actions instead of its normal controls. */
  selectMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (index: number) => void;
  /** Which line's text is being edited in place: given, the caller opens and moves the editor (Tab); left out, each line keeps it itself. */
  editingIndex?: number | null;
  onEditingIndexChange?: (index: number | null) => void;
  /** Plays or pauses a line's audio (Ctrl+Space while editing it). */
  onPlaySegment?: (segment: TranscriptSegmentType) => void;
  /** Confirms a line flagged for review as right (a click on its review mark). */
  onMarkReviewed?: (index: number) => void;
  /** The transcript's speakers, and how to say this line is another one's (a click on its name). */
  speakers?: string[];
  onChangeSpeaker?: (index: number, speaker: string) => void;
  /** Opens the speakers' names on this one (a double click on its name). */
  onRenameSpeaker?: (speaker: string) => void;
  /** Joins this line to the end of the one above, by the same speaker. */
  onMergeIntoPrevious?: (index: number) => void;
  /** Nothing can be changed (the transcription is concluded): only read and played. */
  readOnly?: boolean;
}

/** How long a click on a speaker's name waits to see if it is a double click. */
const DOUBLE_CLICK_MS = 300;

function TranscriptSegment({
  segment,
  displayText,
  index,
  handleEditText,
  onUpdateText,
  isActive,
  onSeekToSegment,
  onInsertSegmentAfter,
  onSplitSegment,
  onDeleteSegment,
  selectMode = false,
  isSelected = false,
  onToggleSelect,
  editingIndex,
  onEditingIndexChange,
  onPlaySegment,
  onMarkReviewed,
  speakers = [],
  onChangeSpeaker,
  onRenameSpeaker,
  onMergeIntoPrevious,
  readOnly = false,
}: TranscriptSegmentProps) {
  const { t } = useTranslation();
  const segmentRef = useRef<HTMLDivElement | null>(null);
  // The whole line, or some of its words, to check against the audio.
  const review = reviewHint(segment, t);
  const [choosingSpeaker, setChoosingSpeaker] = useState(false);
  const otherSpeakers = speakers.filter((s) => s !== segment.speaker);
  // A click on the name waits for a second one, so a double click changes nothing in the line.
  const nameClick = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(nameClick.current), []);
  const changeSpeaker = () => {
    if (otherSpeakers.length === 1) onChangeSpeaker?.(index, otherSpeakers[0]);
    else setChoosingSpeaker(true);
  };
  const renameSpeaker = (e: SyntheticEvent) => {
    e.stopPropagation();
    clearTimeout(nameClick.current);
    onRenameSpeaker?.(segment.speaker);
  };
  const renameHint = onRenameSpeaker && t('transcript.renameHint');
  const [localEditing, setLocalEditing] = useState(false);
  const editingText = editingIndex !== undefined ? editingIndex === index : localEditing;
  // Opens the editor on a line (this one, or the next/previous after Tab), or closes it (null).
  const editLine = (target: number | null) =>
    onEditingIndexChange ? onEditingIndexChange(target) : setLocalEditing(target === index);
  const canCut = displayText === undefined && !selectMode && !readOnly;
  const setEditingText = (on: boolean) => editLine(on ? index : null);

  // Auto-scroll to active segment
  useEffect(() => {
    if (isActive && segmentRef.current) {
      // Respect user's motion preference for accessibility
      const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      segmentRef.current.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [isActive]);

  const handlePlayFromHere = (e: SyntheticEvent) => {
    e.stopPropagation();
    if (onSeekToSegment) {
      onSeekToSegment(Number(segment.start));
    }
  };

  const speakerStyle = {
    backgroundColor: getSpeakerColor(segment.speaker).bg,
    color: getSpeakerColor(segment.speaker).text,
  };

  const handleClick = selectMode ? () => onToggleSelect?.(index) : handlePlayFromHere;

  return (
    <div
      ref={segmentRef}
      data-segment-index={index}
      className={`transcript-segment mb-3 p-3 border-start border-3 ${isActive ? 'transcript-segment-active' : ''} ${selectMode ? 'transcript-segment-selectable' : ''} ${isSelected ? 'transcript-segment-selected' : ''} ${review ? 'transcript-segment-low-confidence' : ''}`}
      style={{ borderColor: getSpeakerBorderColor(segment.speaker) }}
      onClick={handleClick}
      onDoubleClick={
        selectMode || readOnly
          ? undefined
          : (e) => {
              e.stopPropagation();
              if (onUpdateText) setEditingText(true);
              else handleEditText(segment, index);
            }
      }
      title={selectMode || readOnly || editingText ? undefined : t('transcript.editHint')}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          handleClick(e);
        }
      }}
    >
      <div className="d-flex justify-content-between align-items-center mb-2">
        <div className="d-flex align-items-center gap-2">
          {selectMode && (
            <Form.Check
              type="checkbox"
              checked={isSelected}
              onChange={() => onToggleSelect?.(index)}
              onClick={(e) => e.stopPropagation()}
              aria-label={t('transcript.selectSegment')}
            />
          )}
          {choosingSpeaker ? (
            <Form.Select
              autoFocus
              size="sm"
              style={{ width: 'auto' }}
              value={segment.speaker}
              aria-label={t('transcript.changeSpeaker')}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') setChoosingSpeaker(false);
              }}
              onBlur={() => setChoosingSpeaker(false)}
              onChange={(e) => {
                setChoosingSpeaker(false);
                onChangeSpeaker?.(index, e.target.value);
              }}
            >
              {[segment.speaker, ...otherSpeakers].map((speaker) => (
                <option key={speaker} value={speaker}>
                  {speaker}
                </option>
              ))}
            </Form.Select>
          ) : onChangeSpeaker && otherSpeakers.length > 0 && !selectMode && !readOnly ? (
            <button
              type="button"
              className="badge border-0"
              style={speakerStyle}
              title={[
                otherSpeakers.length === 1
                  ? t('transcript.changeSpeakerTo', { speaker: otherSpeakers[0] })
                  : t('transcript.changeSpeaker'),
                renameHint,
              ]
                .filter(Boolean)
                .join('. ')}
              onClick={(e) => {
                e.stopPropagation();
                clearTimeout(nameClick.current);
                // From the keyboard (no click count) there is no double click to wait for.
                if (!onRenameSpeaker || e.detail === 0) changeSpeaker();
                else if (e.detail === 1)
                  nameClick.current = setTimeout(changeSpeaker, DOUBLE_CLICK_MS);
              }}
              onDoubleClick={renameSpeaker}
              onKeyDown={(e) => e.stopPropagation()}
            >
              {segment.speaker}
            </button>
          ) : (
            <Badge
              style={speakerStyle}
              title={renameHint}
              onDoubleClick={onRenameSpeaker && renameSpeaker}
            >
              {segment.speaker}
            </Badge>
          )}
          {review &&
            (onMarkReviewed && !selectMode && !readOnly ? (
              <Button
                variant="link"
                size="sm"
                className="p-0 border-0 lh-1"
                title={`${review}. ${t('transcript.markReviewed')}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onMarkReviewed(index);
                }}
              >
                <Badge bg="warning">
                  <AlertTriangle size={12} className="me-1" />
                  {t('transcript.lowConfidence')}
                </Badge>
              </Button>
            ) : (
              <Badge bg="warning" title={review}>
                <AlertTriangle size={12} className="me-1" />
                {t('transcript.lowConfidence')}
              </Badge>
            ))}
          {isActive && (
            <span className="audio-playing-indicator" title={t('transcript.currentlyPlaying')}>
              <span className="audio-playing-dot"></span>
            </span>
          )}
        </div>
        {!selectMode && (
          <div className="d-flex gap-2 align-items-center">
            <Button
              variant="link"
              size="sm"
              className="p-0 segment-play-btn"
              onClick={handlePlayFromHere}
              title={t('transcript.playFromHere')}
              style={{ color: 'var(--primary)' }}
            >
              <Play size={14} />
            </Button>
            <small className="text-muted segment-timestamp">
              {formatTime(segment.start)} - {formatTime(segment.end)}
            </small>
            <OriginalTimes segment={segment} onSeekToSegment={onSeekToSegment} />
            {!readOnly && (
              <>
                <Button
                  variant="link"
                  size="sm"
                  className="p-0"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleEditText(segment, index);
                  }}
                  title={t('transcript.editThisSegment')}
                  style={{ color: '#f0ad4e' }}
                >
                  <Pencil size={14} />
                </Button>
                {onMergeIntoPrevious && (
                  <Button
                    variant="link"
                    size="sm"
                    className="p-0"
                    onClick={(e) => {
                      e.stopPropagation();
                      onMergeIntoPrevious(index);
                    }}
                    title={t('transcript.mergeIntoPrevious')}
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    <ListStart size={14} />
                  </Button>
                )}
                <Button
                  variant="link"
                  size="sm"
                  className="p-0"
                  onClick={(e) => {
                    e.stopPropagation();
                    onInsertSegmentAfter(index);
                  }}
                  title={t('transcript.insertSegmentAfter')}
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Plus size={14} />
                </Button>
                <Button
                  variant="link"
                  size="sm"
                  className="p-0"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSplitSegment(segment, index);
                  }}
                  title={t('transcript.splitSegment')}
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <Scissors size={14} />
                </Button>
                {onDeleteSegment && (
                  <Button
                    variant="link"
                    size="sm"
                    className="p-0"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteSegment(index);
                    }}
                    title={t('transcript.deleteSegment')}
                    style={{ color: 'var(--mm-danger, #dc3545)' }}
                  >
                    <Trash2 size={14} />
                  </Button>
                )}
              </>
            )}
          </div>
        )}
      </div>
      {editingText && onUpdateText ? (
        <InlineTextEditor
          text={segment.text}
          onSave={(text, move) => {
            onUpdateText(index, text);
            editLine(move ? index + move : null);
          }}
          onCancel={() => setEditingText(false)}
          onPlay={onPlaySegment && (() => onPlaySegment(segment))}
        />
      ) : (
        <p
          className={canCut ? 'mb-0 segment-cut-text' : 'mb-0'}
          onClick={
            canCut ? altClickCut((offset) => onSplitSegment(segment, index, offset)) : undefined
          }
        >
          {displayText ?? (
            <SegmentText segment={segment} onSeek={selectMode ? undefined : onSeekToSegment} />
          )}
        </p>
      )}
    </div>
  );
}

export default memo(TranscriptSegment);
