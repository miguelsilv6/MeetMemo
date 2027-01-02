import { memo, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, SyntheticEvent } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent, DragMoveEvent, DragStartEvent } from '@dnd-kit/core';
import { Badge, Button, Form } from '@govtechsg/sgds-react';
import { AlertTriangle, Pencil, Play, Plus, Scissors, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getSpeakerColor } from '../../utils/speakerColors';
import { formatTime } from '../../utils/timeFormat';
import { buildKanbanRows } from '../../utils/kanbanRows';
import type { DropPlacement } from '../../utils/moveSegment';
import { dropTargetOf, nearestDropPoint } from '../../utils/kanbanDrop';
import type { DropTarget } from '../../utils/kanbanDrop';
import RemoveSpeakerModal from '../Modals/RemoveSpeakerModal';
import OriginalTimes from './OriginalTimes';
import SegmentText from './SegmentText';
import { altClickCut } from '../../utils/segmentCut';
import { reviewHint } from '../../utils/wordConfidence';
import InlineTextEditor from './InlineTextEditor';
import type { TranscriptSegment as TranscriptSegmentType } from '../../types/api';

interface TranscriptKanbanViewProps {
  segments: TranscriptSegmentType[];
  /** Translated text to render instead of each segment's original text, by index. */
  displayTextByIndex?: string[];
  activeSegmentIndex: number;
  handleEditText: (segment: TranscriptSegmentType, index: number) => void;
  onSeekToSegment: (time: number) => void;
  onMoveSegmentSpeaker: (index: number, newSpeaker: string) => void;
  /** Moves a segment before/after another one, said by `speaker` (the column it was dropped in). */
  onMoveSegmentTo?: (
    index: number,
    targetIndex: number,
    placement: DropPlacement,
    speaker: string
  ) => void;
  /** Saves a new text edited right in a bubble (double click). */
  onUpdateText?: (index: number, text: string) => void;
  /** Merges a segment into another one (dropped onto the middle of its bubble). */
  onMergeSegmentInto?: (index: number, targetIndex: number) => void;
  onBulkMoveSegments: (indices: number[], newSpeaker: string) => void;
  onDeleteSegments: (indices: number[]) => void;
  onInsertSegmentAfter: (index: number) => void;
  onSplitSegment: (segment: TranscriptSegmentType, index: number, cutOffset?: number) => void;
  /** Asks to delete one segment; the caller confirms before deleting. */
  onRequestDeleteSegment?: (index: number) => void;
  /** When true, bubbles render as checkbox rows for bulk actions instead of their normal controls/drag handle. */
  selectMode?: boolean;
  selectedIndices?: Set<number>;
  onToggleSelect?: (index: number) => void;
  /** Which line's text is being edited in place: given, the caller opens and moves the editor (Tab); left out, each line keeps it itself. */
  editingIndex?: number | null;
  onEditingIndexChange?: (index: number | null) => void;
  /** Plays or pauses a line's audio (Ctrl+Space while editing it). */
  onPlaySegment?: (segment: TranscriptSegmentType) => void;
  /** Confirms a line flagged for review as right (a click on its review mark). */
  onMarkReviewed?: (index: number) => void;
  /** Opens the speakers' names on one of them (a double click on its column's name). */
  onRenameSpeaker?: (speaker: string) => void;
  /** Nothing can be changed (the transcription is concluded): only read and played. */
  readOnly?: boolean;
  /** Every line on the first render, not the first ones and then the rest: one is about to be scrolled to. */
  allAtOnce?: boolean;
}

const MIN_COLUMN_WIDTH_PX = 220;
const ADD_COLUMN_WIDTH_PX = 200;
// Lines on the page as soon as a transcript opens (more than fit the screen); the rest follow.
const FIRST_LINES = 30;
// Require a small drag distance before activating, so a plain click
// (play-from-here / edit) is never swallowed as a drag gesture. Kept the same
// object on every render: a new one makes dnd-kit render every line again.
const SENSOR_OPTIONS = { activationConstraint: { distance: 8 } };
// Grid row 1 holds the sticky column headers; transcript rows start at 2.
const FIRST_CONTENT_ROW = 2;

/** A single draggable speech bubble, with its time and actions underneath. */
const KanbanBubble = memo(function KanbanBubble({
  segment,
  index,
  displayText,
  isActive,
  isMergeTarget = false,
  handleEditText,
  onUpdateText,
  onSeekToSegment,
  onInsertSegmentAfter,
  onSplitSegment,
  onRequestDeleteSegment,
  selectMode,
  isSelected,
  onToggleSelect,
  editingIndex,
  onEditingIndexChange,
  onPlaySegment,
  onMarkReviewed,
  readOnly,
}: {
  segment: TranscriptSegmentType;
  index: number;
  displayText?: string;
  isActive: boolean;
  /** A dragged line would be merged into this one if dropped now. */
  isMergeTarget?: boolean;
  onUpdateText?: (index: number, text: string) => void;
  handleEditText: (segment: TranscriptSegmentType, index: number) => void;
  onSeekToSegment: (time: number) => void;
  onInsertSegmentAfter: (index: number) => void;
  onSplitSegment: (segment: TranscriptSegmentType, index: number, cutOffset?: number) => void;
  onRequestDeleteSegment?: (index: number) => void;
  selectMode: boolean;
  isSelected: boolean;
  onToggleSelect?: (index: number) => void;
  editingIndex?: number | null;
  onEditingIndexChange?: (index: number | null) => void;
  onPlaySegment?: (segment: TranscriptSegmentType) => void;
  onMarkReviewed?: (index: number) => void;
  readOnly: boolean;
}) {
  const { t } = useTranslation();
  // The whole line, or some of its words, to check against the audio.
  const review = reviewHint(segment, t);
  // Its text being edited right in the bubble (double click): it does not drag meanwhile.
  const [localEditing, setLocalEditing] = useState(false);
  const editingText = editingIndex !== undefined ? editingIndex === index : localEditing;
  // Opens the editor on a line (this one, or the next/previous after Tab), or closes it (null).
  const editLine = (target: number | null) =>
    onEditingIndexChange ? onEditingIndexChange(target) : setLocalEditing(target === index);
  const canCut = displayText === undefined && !selectMode && !readOnly;
  const setEditingText = (on: boolean) => editLine(on ? index : null);
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: String(index),
    data: { index, speaker: segment.speaker },
    disabled: selectMode || readOnly || editingText,
  });
  // Also a drop target: another line dropped on it goes before or after it.
  const { setNodeRef: setDropRef } = useDroppable({
    id: `segment-${index}`,
    data: { type: 'segment', index, speaker: segment.speaker },
    disabled: selectMode,
  });
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const setRefs = (node: HTMLDivElement | null) => {
    bubbleRef.current = node;
    setNodeRef(node);
    setDropRef(node);
  };

  // Follows the playback: the line being heard is kept in view (not while it is edited).
  useEffect(() => {
    if (!isActive || editingText) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    bubbleRef.current?.scrollIntoView?.({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when it becomes active
  }, [isActive]);

  const handlePlayFromHere = (e: SyntheticEvent) => {
    e.stopPropagation();
    onSeekToSegment(Number(segment.start));
  };

  const handleClick = selectMode ? () => onToggleSelect?.(index) : handlePlayFromHere;

  return (
    <div
      ref={setRefs}
      data-segment-index={index}
      {...(selectMode || readOnly || editingText ? {} : listeners)}
      {...(selectMode || readOnly || editingText ? {} : attributes)}
      className={`kanban-bubble ${isActive ? 'kanban-bubble-active' : ''} ${
        isDragging ? 'kanban-bubble-dragging' : ''
      } ${selectMode ? 'kanban-bubble-selectable' : ''} ${isSelected ? 'kanban-bubble-selected' : ''} ${
        review ? 'kanban-bubble-low-confidence' : ''
      } ${isMergeTarget ? 'kanban-bubble-merge-target' : ''}`}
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
        if (e.key === 'Enter' || e.key === ' ') handleClick(e);
      }}
    >
      <div className="kanban-bubble-text">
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
        {isMergeTarget && (
          <span className="kanban-merge-label" data-testid="kanban-merge-label">
            {t('kanban.mergeHere')}
          </span>
        )}
      </div>
      <div className="kanban-bubble-meta d-flex flex-wrap align-items-center gap-1">
        {selectMode && (
          <Form.Check
            type="checkbox"
            checked={isSelected}
            onChange={() => onToggleSelect?.(index)}
            onClick={(e) => e.stopPropagation()}
            aria-label={t('transcript.selectSegment')}
          />
        )}
        <small className="text-muted kanban-bubble-timestamp">
          {formatTime(segment.start)} - {formatTime(segment.end)}
        </small>
        <OriginalTimes segment={segment} onSeekToSegment={onSeekToSegment} />
        {review && onMarkReviewed && !selectMode && !readOnly && (
          <Button
            variant="link"
            size="sm"
            className="p-0 d-inline-flex text-warning"
            title={`${review}. ${t('transcript.markReviewed')}`}
            aria-label={`${review}. ${t('transcript.markReviewed')}`}
            onClick={(e) => {
              e.stopPropagation();
              onMarkReviewed(index);
            }}
          >
            <AlertTriangle size={12} />
          </Button>
        )}
        {review && (!onMarkReviewed || selectMode || readOnly) && (
          <span
            className="d-inline-flex text-warning"
            role="img"
            title={review}
            aria-label={review}
          >
            <AlertTriangle size={12} />
          </span>
        )}
        {!selectMode && (
          <>
            <Button
              variant="link"
              size="sm"
              className="p-0 kanban-bubble-action"
              onClick={handlePlayFromHere}
              title={t('transcript.playFromHere')}
              style={{ color: 'var(--primary)' }}
            >
              <Play size={12} />
            </Button>
          </>
        )}
        {!selectMode && !readOnly && (
          <>
            <Button
              variant="link"
              size="sm"
              className="p-0 kanban-bubble-action"
              onClick={(e) => {
                e.stopPropagation();
                handleEditText(segment, index);
              }}
              title={t('transcript.editThisSegment')}
              style={{ color: '#f0ad4e' }}
            >
              <Pencil size={12} />
            </Button>
            <Button
              variant="link"
              size="sm"
              className="p-0 kanban-bubble-action"
              onClick={(e) => {
                e.stopPropagation();
                onInsertSegmentAfter(index);
              }}
              title={t('transcript.insertSegmentAfter')}
              style={{ color: 'var(--text-secondary)' }}
            >
              <Plus size={12} />
            </Button>
            <Button
              variant="link"
              size="sm"
              className="p-0 kanban-bubble-action"
              onClick={(e) => {
                e.stopPropagation();
                onSplitSegment(segment, index);
              }}
              title={t('transcript.splitSegment')}
              style={{ color: 'var(--text-secondary)' }}
            >
              <Scissors size={12} />
            </Button>
            {onRequestDeleteSegment && (
              <Button
                variant="link"
                size="sm"
                className="p-0 kanban-bubble-action"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestDeleteSegment(index);
                }}
                title={t('transcript.deleteSegment')}
                style={{ color: 'var(--mm-danger, #dc3545)' }}
              >
                <Trash2 size={12} />
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
});

/** Sticky header cell naming a speaker column, with its bubble count and remove action. */
function KanbanColumnHeader({
  speaker,
  count,
  selectMode,
  onRequestRemoveSpeaker,
  onRename,
  style,
}: {
  speaker: string;
  count: number;
  selectMode: boolean;
  onRequestRemoveSpeaker: (speaker: string) => void;
  onRename?: (speaker: string) => void;
  style: CSSProperties;
}) {
  const { t } = useTranslation();
  const color = getSpeakerColor(speaker);

  return (
    <div
      className="kanban-column-header d-flex align-items-center justify-content-between"
      style={{ ...style, borderBottomColor: color.bg }}
    >
      <Badge
        title={onRename ? `${speaker}. ${t('transcript.renameHint')}` : speaker}
        onDoubleClick={onRename && (() => onRename(speaker))}
        className="text-truncate"
        style={{ backgroundColor: color.bg, color: color.text, maxWidth: '100%' }}
      >
        {speaker}
      </Badge>
      <div className="d-flex align-items-center gap-1">
        <small className="text-muted">{count}</small>
        {!selectMode && (
          <Button
            variant="link"
            size="sm"
            className="p-0 kanban-column-remove-btn"
            onClick={() => onRequestRemoveSpeaker(speaker)}
            title={t('kanban.removeSpeaker', { speaker })}
            style={{ color: 'var(--mm-danger, #dc3545)' }}
          >
            <X size={16} />
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * A speaker column's full-height background, which is also its drop target:
 * dragging a bubble anywhere over it reassigns the segment to that speaker.
 */
function KanbanColumnDropZone({
  speaker,
  isFirst,
  isEmpty,
  isTarget,
  style,
}: {
  speaker: string;
  isFirst: boolean;
  isEmpty: boolean;
  /** A bubble being dragged would land in this column. */
  isTarget: boolean;
  style: CSSProperties;
}) {
  const { t } = useTranslation();
  const { setNodeRef } = useDroppable({ id: speaker, data: { type: 'column', speaker } });

  return (
    <div
      ref={setNodeRef}
      className={`kanban-column ${isFirst ? 'kanban-column-first' : ''} ${
        isTarget ? 'kanban-column-over' : ''
      }`}
      style={style}
    >
      {isEmpty && (
        <p className="kanban-column-empty text-muted small mb-0">{t('kanban.dropHere')}</p>
      )}
    </div>
  );
}

/** Header cell that lets the user add a new, initially empty, speaker column. */
function AddSpeakerColumn({ onAdd }: { onAdd: (name: string) => void }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');

  const commit = () => {
    const trimmed = name.trim();
    if (trimmed) onAdd(trimmed);
    setName('');
    setEditing(false);
  };

  if (!editing) {
    return (
      <button type="button" className="kanban-add-column" onClick={() => setEditing(true)}>
        <Plus size={16} className="me-1" />
        {t('kanban.addSpeaker')}
      </button>
    );
  }

  return (
    <div className="kanban-add-column kanban-add-column-editing">
      <Form.Control
        autoFocus
        size="sm"
        placeholder={t('kanban.speakerNamePlaceholder')}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          if (e.key === 'Escape') {
            setName('');
            setEditing(false);
          }
        }}
        onBlur={commit}
      />
    </div>
  );
}

/**
 * Kanban-style transcript view: one column per speaker, and one row per
 * segment in chronological order, so the conversation reads top to bottom
 * across columns and no two lines ever sit side by side. Dragging a bubble
 * next to another one moves it there: it takes that column's speaker and,
 * if it was elsewhere in time, times between its new neighbours. Speakers can also be
 * added (an empty column to drag/move lines into) or removed (moving or
 * deleting their lines first).
 */
export default function TranscriptKanbanView({
  segments,
  displayTextByIndex,
  activeSegmentIndex,
  handleEditText,
  onSeekToSegment,
  onMoveSegmentSpeaker,
  onMoveSegmentTo,
  onMergeSegmentInto,
  onUpdateText,
  onBulkMoveSegments,
  onDeleteSegments,
  onInsertSegmentAfter,
  onSplitSegment,
  onRequestDeleteSegment,
  selectMode = false,
  selectedIndices = new Set<number>(),
  onToggleSelect,
  editingIndex,
  onEditingIndexChange,
  onPlaySegment,
  onMarkReviewed,
  onRenameSpeaker,
  readOnly = false,
  allAtOnce = false,
}: TranscriptKanbanViewProps) {
  const { t } = useTranslation();
  const [draggingIndex, setDraggingIndex] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  // Speakers added via "Add speaker" that have no segments yet. Purely a UI
  // placeholder — there is nothing to persist until a segment actually moves
  // into one, so this does not survive a reload.
  const [extraSpeakers, setExtraSpeakers] = useState<string[]>([]);
  const [removingSpeaker, setRemovingSpeaker] = useState<string | null>(null);

  const sensors = useSensors(useSensor(PointerSensor, SENSOR_OPTIONS));

  const rows = useMemo(() => buildKanbanRows(segments), [segments]);
  const shownRows = useDeferredValue(rows.length, allAtOnce ? rows.length : FIRST_LINES);

  // Columns in order of who speaks first, so the conversation starts on the left.
  const dataSpeakers = useMemo(
    () => [
      ...new Set(
        rows.flatMap((row) => (row.kind === 'segment' ? [segments[row.index].speaker] : []))
      ),
    ],
    [rows, segments]
  );
  const speakers = useMemo(
    () => [...dataSpeakers, ...extraSpeakers.filter((s) => !dataSpeakers.includes(s))],
    [dataSpeakers, extraSpeakers]
  );

  const segmentCountBySpeaker = useMemo(() => {
    const counts = new Map<string, number>();
    segments.forEach((s) => counts.set(s.speaker, (counts.get(s.speaker) ?? 0) + 1));
    return counts;
  }, [segments]);

  const draggingSegment = draggingIndex !== null ? segments[draggingIndex] : null;
  // The row of the bubble a dragged line would go next to.
  const dropRow =
    dropTarget?.index != null
      ? rows.findIndex((row) => row.kind === 'segment' && row.index === dropTarget.index)
      : -1;

  const handleDragStart = (event: DragStartEvent) => {
    setDraggingIndex(Number(event.active.id));
  };

  const handleDragMove = (event: DragMoveEvent) => {
    const target = dropTargetOf(event);
    setDropTarget((prev) =>
      prev?.speaker === target?.speaker &&
      prev?.index === target?.index &&
      prev?.placement === target?.placement
        ? prev
        : target
    );
  };

  const endDrag = () => {
    setDraggingIndex(null);
    setDropTarget(null);
  };

  // Dropped onto the middle of a bubble: merged into it. Dropped at the height
  // of a bubble (in any column): the line takes the speaker of the column it
  // was dropped in and that place in the conversation (times included). With
  // no bubble to go next to, or without that handler: only the speaker changes.
  const handleDragEnd = (event: DragEndEvent) => {
    endDrag();
    const target = dropTargetOf(event);
    if (!target) return;

    const index = Number(event.active.id);
    if (target.placement === 'merge' && target.index !== null && onMergeSegmentInto) {
      onMergeSegmentInto(index, target.index);
    } else if (target.index !== null && onMoveSegmentTo) {
      const placement = target.placement === 'merge' ? 'after' : target.placement;
      onMoveSegmentTo(index, target.index, placement, target.speaker);
    } else if (target.speaker !== event.active.data.current?.speaker) {
      onMoveSegmentSpeaker(index, target.speaker);
    }
  };

  const handleAddSpeaker = (name: string) => {
    const alreadyExists = speakers.some((s) => s.toLowerCase() === name.toLowerCase());
    if (alreadyExists) return;
    setExtraSpeakers((prev) => [...prev, name]);
  };

  const removingIndices = removingSpeaker
    ? segments.flatMap((s, index) => (s.speaker === removingSpeaker ? [index] : []))
    : [];
  const otherSpeakers = removingSpeaker ? speakers.filter((s) => s !== removingSpeaker) : [];

  const closeRemoveModal = () => setRemovingSpeaker(null);

  const handleRequestRemoveSpeaker = (speaker: string) => {
    if ((segmentCountBySpeaker.get(speaker) ?? 0) === 0) {
      // Nothing to lose — just drop the empty placeholder column.
      setExtraSpeakers((prev) => prev.filter((s) => s !== speaker));
      return;
    }
    setRemovingSpeaker(speaker);
  };

  if (segments.length === 0) {
    return null;
  }

  const contentRowSpan = `${FIRST_CONTENT_ROW} / span ${Math.max(rows.length, 1)}`;
  const gridTemplateColumns =
    `repeat(${speakers.length}, minmax(${MIN_COLUMN_WIDTH_PX}px, 1fr))` +
    (selectMode ? '' : ` ${ADD_COLUMN_WIDTH_PX}px`);

  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={nearestDropPoint}
        onDragStart={handleDragStart}
        onDragMove={handleDragMove}
        onDragEnd={handleDragEnd}
        onDragCancel={endDrag}
      >
        <div className="kanban-board" style={{ gridTemplateColumns }}>
          {speakers.map((speaker, column) => (
            <KanbanColumnHeader
              key={`header-${speaker}`}
              speaker={speaker}
              count={segmentCountBySpeaker.get(speaker) ?? 0}
              selectMode={selectMode || readOnly}
              onRequestRemoveSpeaker={handleRequestRemoveSpeaker}
              // A column still without lines has no name to edit there.
              onRename={segmentCountBySpeaker.has(speaker) ? onRenameSpeaker : undefined}
              style={{ gridColumn: column + 1, gridRow: 1 }}
            />
          ))}
          {!selectMode && !readOnly && (
            <div
              className="kanban-column-header kanban-add-column-cell"
              style={{ gridColumn: speakers.length + 1, gridRow: 1 }}
            >
              <AddSpeakerColumn onAdd={handleAddSpeaker} />
            </div>
          )}

          {speakers.map((speaker, column) => (
            <KanbanColumnDropZone
              key={`zone-${speaker}`}
              speaker={speaker}
              isFirst={column === 0}
              isEmpty={(segmentCountBySpeaker.get(speaker) ?? 0) === 0}
              isTarget={dropTarget?.speaker === speaker}
              style={{ gridColumn: column + 1, gridRow: contentRowSpan }}
            />
          ))}

          {rows.slice(0, shownRows).map((row, position) => {
            const gridRow = FIRST_CONTENT_ROW + position;
            if (row.kind === 'silence') {
              return (
                <div
                  key={`silence-${position}`}
                  className="kanban-gap-label text-muted"
                  style={{ gridColumn: `1 / span ${speakers.length}`, gridRow }}
                >
                  {t('kanban.silenceGap', { duration: formatTime(row.durationSeconds) })}
                </div>
              );
            }
            const segment = segments[row.index];
            return (
              <div
                key={row.index}
                className="kanban-cell"
                style={{ gridColumn: speakers.indexOf(segment.speaker) + 1, gridRow }}
              >
                <KanbanBubble
                  segment={segment}
                  index={row.index}
                  displayText={displayTextByIndex?.[row.index]}
                  isActive={row.index === activeSegmentIndex}
                  isMergeTarget={
                    !!onMergeSegmentInto &&
                    dropTarget?.placement === 'merge' &&
                    dropTarget.index === row.index
                  }
                  handleEditText={handleEditText}
                  onUpdateText={onUpdateText}
                  onSeekToSegment={onSeekToSegment}
                  onInsertSegmentAfter={onInsertSegmentAfter}
                  onSplitSegment={onSplitSegment}
                  onRequestDeleteSegment={onRequestDeleteSegment}
                  selectMode={selectMode}
                  isSelected={selectedIndices.has(row.index)}
                  onToggleSelect={onToggleSelect}
                  // Only the line edited changes, not all of them.
                  editingIndex={
                    editingIndex === undefined || editingIndex === row.index ? editingIndex : null
                  }
                  onEditingIndexChange={onEditingIndexChange}
                  onPlaySegment={onPlaySegment}
                  onMarkReviewed={onMarkReviewed}
                  readOnly={readOnly}
                />
              </div>
            );
          })}

          {/* Where the dragged line would land: a bar in the column it is
              dropped in, at the top or bottom of the row it goes next to. */}
          {onMoveSegmentTo &&
            dropTarget &&
            dropRow >= 0 &&
            !(dropTarget.placement === 'merge' && onMergeSegmentInto) && (
              <div
                className={`kanban-drop-bar kanban-drop-bar-${dropTarget.placement === 'merge' ? 'after' : dropTarget.placement}`}
                style={{
                  gridColumn: speakers.indexOf(dropTarget.speaker) + 1,
                  gridRow: FIRST_CONTENT_ROW + dropRow,
                }}
                data-testid="kanban-drop-bar"
                aria-hidden="true"
              />
            )}
        </div>
        <DragOverlay>
          {draggingSegment ? (
            <div className="kanban-bubble kanban-bubble-overlay">
              <div className="kanban-bubble-text">
                <p className="mb-0">
                  {(draggingIndex !== null && displayTextByIndex?.[draggingIndex]) ??
                    draggingSegment.text}
                </p>
              </div>
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <RemoveSpeakerModal
        key={removingSpeaker ?? 'none'}
        show={removingSpeaker !== null}
        onHide={closeRemoveModal}
        speaker={removingSpeaker}
        segmentCount={removingIndices.length}
        otherSpeakers={otherSpeakers}
        onMove={(targetSpeaker) => {
          onBulkMoveSegments(removingIndices, targetSpeaker);
          closeRemoveModal();
        }}
        onDelete={() => {
          onDeleteSegments(removingIndices);
          closeRemoveModal();
        }}
      />
    </>
  );
}
