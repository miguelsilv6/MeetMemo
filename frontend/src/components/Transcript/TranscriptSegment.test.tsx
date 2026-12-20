import type { ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import TranscriptSegment from './TranscriptSegment';
import type { TranscriptSegment as TranscriptSegmentType } from '../../types/api';

const segment: TranscriptSegmentType = {
  speaker: 'SPEAKER_00',
  start: 65,
  end: 70,
  text: 'Welcome everyone',
};

function renderSegment(overrides: Partial<ComponentProps<typeof TranscriptSegment>> = {}) {
  const props = {
    segment,
    index: 0,
    handleEditText: vi.fn(),
    isActive: false,
    onSeekToSegment: vi.fn(),
    onInsertSegmentAfter: vi.fn(),
    onSplitSegment: vi.fn(),
    ...overrides,
  };
  return { ...render(<TranscriptSegment {...props} />), props };
}

describe('TranscriptSegment', () => {
  it('renders the speaker, text, and formatted timestamps', () => {
    renderSegment();
    expect(screen.getByText('SPEAKER_00')).toBeInTheDocument();
    expect(screen.getByText('Welcome everyone')).toBeInTheDocument();
    expect(screen.getByText('1:05 - 1:10')).toBeInTheDocument();
  });

  it('seeks to the segment start when clicked', () => {
    const onSeekToSegment = vi.fn();
    renderSegment({ onSeekToSegment });
    fireEvent.click(screen.getByText('Welcome everyone'));
    expect(onSeekToSegment).toHaveBeenCalledWith(65);
  });

  it('seeks to a word when it is clicked, and to the segment start elsewhere', () => {
    const onSeekToSegment = vi.fn();
    renderSegment({
      onSeekToSegment,
      segment: {
        ...segment,
        words: [
          { word: ' Welcome', start: 65.2, end: 65.8, probability: 0.9 },
          { word: ' everyone', start: 66.1, end: 66.9, probability: 0.3 },
        ],
      },
    });
    fireEvent.click(screen.getByText('everyone'));
    expect(onSeekToSegment).toHaveBeenLastCalledWith(66.1);
    fireEvent.click(screen.getByText('Welcome'));
    expect(onSeekToSegment).toHaveBeenLastCalledWith(65.2);
    expect(onSeekToSegment).toHaveBeenCalledTimes(2);
  });

  it('no longer underlines doubtful words once the line is reviewed', () => {
    renderSegment({
      segment: {
        ...segment,
        reviewed: true,
        words: [
          { word: ' Welcome', start: 65.2, end: 65.8, probability: 0.9 },
          { word: ' everyone', start: 66.1, end: 66.9, probability: 0.3 },
        ],
      },
    });
    expect(screen.getByText('everyone')).not.toHaveClass('low-confidence-word');
    expect(screen.queryByText('Rever')).not.toBeInTheDocument();
  });

  it('renders displayText instead of the original text when provided', () => {
    renderSegment({ displayText: 'Bem-vindos a todos' });
    expect(screen.getByText('Bem-vindos a todos')).toBeInTheDocument();
    expect(screen.queryByText('Welcome everyone')).not.toBeInTheDocument();
  });

  it('hands the original segment to the edit modal even while displayText is shown', () => {
    const handleEditText = vi.fn();
    renderSegment({ displayText: 'Bem-vindos a todos', handleEditText });
    fireEvent.click(screen.getByTitle('Editar texto, tempos e interlocutor'));
    expect(handleEditText).toHaveBeenCalledWith(segment, 0);
  });

  it('opens the edit modal without also seeking', () => {
    const handleEditText = vi.fn();
    const onSeekToSegment = vi.fn();
    renderSegment({ index: 3, handleEditText, onSeekToSegment });
    fireEvent.click(screen.getByTitle('Editar texto, tempos e interlocutor'));
    expect(handleEditText).toHaveBeenCalledWith(segment, 3);
    expect(onSeekToSegment).not.toHaveBeenCalled();
  });

  it('opens the edit modal on double-click', () => {
    const handleEditText = vi.fn();
    renderSegment({ index: 2, handleEditText });
    fireEvent.doubleClick(screen.getByText('Welcome everyone'));
    expect(handleEditText).toHaveBeenCalledWith(segment, 2);
  });

  it('requests inserting a segment after this one', () => {
    const onInsertSegmentAfter = vi.fn();
    renderSegment({ index: 4, onInsertSegmentAfter });
    fireEvent.click(screen.getByTitle('Inserir segmento a seguir a este'));
    expect(onInsertSegmentAfter).toHaveBeenCalledWith(4);
  });

  it('requests splitting this segment', () => {
    const onSplitSegment = vi.fn();
    renderSegment({ index: 1, onSplitSegment });
    fireEvent.click(
      screen.getByTitle('Dividir este segmento (ou Alt + clique no texto para cortar aí)')
    );
    expect(onSplitSegment).toHaveBeenCalledWith(segment, 1);
  });

  it('cuts the line where the text is Alt + clicked', () => {
    const onSplitSegment = vi.fn();
    const { container } = renderSegment({ index: 1, onSplitSegment });
    const text = container.querySelector('.segment-cut-text') as HTMLElement;
    document.caretRangeFromPoint = () => {
      const range = document.createRange();
      range.setStart(text.firstChild!, 3);
      return range;
    };
    fireEvent.click(text); // a plain click does not cut
    expect(onSplitSegment).not.toHaveBeenCalled();
    fireEvent.click(text, { altKey: true });
    expect(onSplitSegment).toHaveBeenCalledWith(segment, 1, 3);
    Reflect.deleteProperty(document, 'caretRangeFromPoint');
  });

  it('shows a checkbox and hides the action buttons in select mode', () => {
    renderSegment({ selectMode: true });
    expect(screen.getByRole('checkbox')).toBeInTheDocument();
    expect(screen.queryByTitle('Editar texto, tempos e interlocutor')).not.toBeInTheDocument();
    expect(screen.queryByTitle('Inserir segmento a seguir a este')).not.toBeInTheDocument();
    expect(
      screen.queryByTitle('Dividir este segmento (ou Alt + clique no texto para cortar aí)')
    ).not.toBeInTheDocument();
  });

  it('toggles selection when clicked in select mode, instead of seeking', () => {
    const onToggleSelect = vi.fn();
    const onSeekToSegment = vi.fn();
    renderSegment({ selectMode: true, index: 2, onToggleSelect, onSeekToSegment });

    fireEvent.click(screen.getByText('Welcome everyone'));

    expect(onToggleSelect).toHaveBeenCalledWith(2);
    expect(onSeekToSegment).not.toHaveBeenCalled();
  });

  it('toggles selection via the checkbox itself', () => {
    const onToggleSelect = vi.fn();
    renderSegment({ selectMode: true, index: 5, onToggleSelect });

    fireEvent.click(screen.getByRole('checkbox'));

    expect(onToggleSelect).toHaveBeenCalledWith(5);
  });

  it('reflects the isSelected prop on the checkbox', () => {
    renderSegment({ selectMode: true, isSelected: true });
    expect(screen.getByRole('checkbox')).toBeChecked();
  });

  it('does not open the edit modal on double-click while in select mode', () => {
    const handleEditText = vi.fn();
    renderSegment({ selectMode: true, handleEditText });
    fireEvent.doubleClick(screen.getByText('Welcome everyone'));
    expect(handleEditText).not.toHaveBeenCalled();
  });

  it('flags a low-confidence segment for review', () => {
    renderSegment({ segment: { ...segment, low_confidence: true } });
    expect(screen.getByText('Rever')).toHaveAttribute(
      'title',
      'Baixa confiança: confirma esta frase com o áudio'
    );
  });

  it('shows no review flag for a normal segment', () => {
    renderSegment();
    expect(screen.queryByText('Rever')).not.toBeInTheDocument();
  });

  it('underlines the words the model was unsure of, with their confidence', () => {
    renderSegment({
      segment: {
        ...segment,
        text: 'Welcome everyone',
        words: [
          { start: 65, end: 66, word: ' Welcome', probability: 0.97 },
          { start: 66, end: 67, word: ' everyone', probability: 0.32 },
        ],
      },
    });
    const doubtful = screen.getByText('everyone');
    expect(doubtful).toHaveClass('low-confidence-word');
    expect(doubtful).toHaveAttribute('title', expect.stringContaining('32%'));
    expect(doubtful.closest('p')).toHaveTextContent('Welcome everyone');
    expect(document.querySelectorAll('.low-confidence-word')).toHaveLength(1);
  });

  it('flags and colours a line with a doubtful word, saying how many', () => {
    const { container } = renderSegment({
      segment: {
        ...segment,
        words: [
          { start: 65, end: 66, word: ' Welcome', probability: 0.97 },
          { start: 66, end: 67, word: ' everyone', probability: 0.37 },
        ],
      },
    });
    expect(screen.getByText('Rever')).toHaveAttribute(
      'title',
      '1 palavra com baixa confiança: confirma com o áudio'
    );
    expect(container.querySelector('.transcript-segment')).toHaveClass(
      'transcript-segment-low-confidence'
    );
  });

  it('shows plain text once the words no longer match (edited)', () => {
    renderSegment({
      segment: {
        ...segment,
        text: 'Welcome all',
        words: [
          { start: 65, end: 66, word: ' Welcome', probability: 0.97 },
          { start: 66, end: 67, word: ' everyone', probability: 0.32 },
        ],
      },
    });
    expect(screen.getByText('Welcome all')).toBeInTheDocument();
    expect(document.querySelector('.low-confidence-word')).toBeNull();
  });

  it('colours a line the speech model was unsure of', () => {
    const { container, rerender, props } = renderSegment({
      segment: { ...segment, low_confidence: true },
    });
    expect(container.querySelector('.transcript-segment')).toHaveClass(
      'transcript-segment-low-confidence'
    );

    rerender(<TranscriptSegment {...props} segment={segment} />);
    expect(container.querySelector('.transcript-segment')).not.toHaveClass(
      'transcript-segment-low-confidence'
    );
  });

  it('edits the text right in the bubble on double-click, and saves it on Enter', () => {
    const onUpdateText = vi.fn();
    const onSeekToSegment = vi.fn();
    const { props } = renderSegment({ onUpdateText, onSeekToSegment });

    fireEvent.doubleClick(screen.getByText('Welcome everyone'));
    const field = screen.getByLabelText('Texto da fala');
    expect(field).toHaveValue('Welcome everyone');
    expect(props.handleEditText).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: 'Welcome, everyone' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(onUpdateText).toHaveBeenCalledWith(0, 'Welcome, everyone');
    expect(screen.queryByLabelText('Texto da fala')).not.toBeInTheDocument();
    expect(onSeekToSegment).not.toHaveBeenCalled();
  });

  it('closes the in-bubble editor on Escape without saving', () => {
    const onUpdateText = vi.fn();
    renderSegment({ onUpdateText });
    fireEvent.doubleClick(screen.getByText('Welcome everyone'));
    fireEvent.keyDown(screen.getByLabelText('Texto da fala'), { key: 'Escape' });
    expect(onUpdateText).not.toHaveBeenCalled();
    expect(screen.getByText('Welcome everyone')).toBeInTheDocument();
  });

  it('edits the original text even while a translation is shown', () => {
    renderSegment({ onUpdateText: vi.fn(), displayText: 'Bem-vindos todos' });
    fireEvent.doubleClick(screen.getByText('Bem-vindos todos'));
    expect(screen.getByLabelText('Texto da fala')).toHaveValue('Welcome everyone');
  });

  it('still opens the full editor (text, times and speaker) from the pencil', () => {
    const handleEditText = vi.fn();
    renderSegment({ handleEditText, onUpdateText: vi.fn() });
    fireEvent.click(screen.getByTitle('Editar texto, tempos e interlocutor'));
    expect(handleEditText).toHaveBeenCalledWith(segment, 0);
  });
});
