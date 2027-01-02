import type { ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import TranscriptView from './TranscriptView';
import * as confidence from '../../utils/wordConfidence';
import type { TranscriptSegment as TranscriptSegmentType } from '../../types/api';

const segments: TranscriptSegmentType[] = [
  { speaker: 'SPEAKER_00', start: 0, end: 2, text: 'Hello everyone' },
  { speaker: 'SPEAKER_01', start: 2, end: 4, text: 'Hi there' },
  { speaker: 'SPEAKER_00', start: 4, end: 6, text: 'How are you' },
];

function renderView(
  overrides: Partial<ComponentProps<typeof TranscriptView>> = {},
  { list = true } = {}
) {
  const props = {
    transcript: { segments },
    selectedFile: { name: 'meeting.mp3' },
    jobId: 'job1',
    handleEditSpeakers: vi.fn(),
    handleEditText: vi.fn(),
    handleMoveSegmentSpeaker: vi.fn(),
    handleBulkMoveSegments: vi.fn(),
    handleDeleteSegments: vi.fn(),
    handleInsertSegmentAfter: vi.fn(),
    handleRequestSplitSegment: vi.fn(),
    handleGenerateSummary: vi.fn(),
    generatingSummary: false,
    summary: null,
    translatedSegments: null,
    translating: false,
    showTranslation: false,
    handleToggleTranslation: vi.fn(),
    canUndo: false,
    handleUndo: vi.fn(),
    ...overrides,
  };
  const view = render(<TranscriptView {...props} />);
  // The view opens on the Kanban; most of these tests are about the list.
  if (list) fireEvent.click(screen.getByTitle('Vista de lista'));
  return { ...view, props };
}

describe('TranscriptView', () => {
  it.each([true, false])(
    'renders no line again for new handlers, but calls them (list: %s)',
    (list) => {
      const { rerender, props } = renderView({}, { list });
      const lines = vi.spyOn(confidence, 'reviewHint'); // called once per line rendered
      const handleEditText = vi.fn();
      rerender(
        <TranscriptView
          {...props}
          generatingSummary
          handleEditText={handleEditText}
          handleInsertSegmentAfter={vi.fn()}
        />
      );
      expect(lines).not.toHaveBeenCalled();

      fireEvent.click(screen.getAllByTitle('Editar texto, tempos e interlocutor')[1]);
      expect(handleEditText).toHaveBeenCalledWith(segments[1], 1);
      lines.mockRestore();
    }
  );

  it('shows every line of a transcript longer than its first lines', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({
      speaker: 'SPEAKER_00',
      start: i,
      end: i + 1,
      text: `Line ${i}`,
    }));
    const { container } = renderView({ transcript: { segments: many } }, { list: false });
    expect(container.querySelectorAll('.kanban-bubble')).toHaveLength(80);
  });

  it('opens on the Kanban view', () => {
    renderView({}, { list: false });
    expect(screen.getByTitle('Vista Kanban (arrasta entre interlocutores)')).toHaveClass(
      'btn-primary'
    );
    expect(screen.getByTitle('Vista de lista')).not.toHaveClass('btn-primary');
  });

  it('shows "Generate AI Summary" before a summary has been generated', () => {
    renderView({ summary: null });
    expect(screen.getByText('Gerar Resumo com IA')).toBeInTheDocument();
  });

  it('shows "View Summary" once a summary already exists', () => {
    renderView({ summary: { summary: 'The team discussed the roadmap.' } });
    expect(screen.getByText('Ver Resumo')).toBeInTheDocument();
    expect(screen.queryByText('Gerar Resumo com IA')).not.toBeInTheDocument();
  });

  it('disables the undo button when there is nothing to undo', () => {
    renderView({ canUndo: false });
    expect(screen.getByTitle('Desfazer última alteração (Ctrl+Z)')).toBeDisabled();
  });

  it('calls handleUndo when the undo button is enabled and clicked', () => {
    const handleUndo = vi.fn();
    renderView({ canUndo: true, handleUndo });
    const undoButton = screen.getByTitle('Desfazer última alteração (Ctrl+Z)');
    expect(undoButton).not.toBeDisabled();
    fireEvent.click(undoButton);
    expect(handleUndo).toHaveBeenCalled();
  });

  it('enters select mode and shows checkboxes for every segment', () => {
    renderView();
    fireEvent.click(screen.getByTitle('Selecionar vários segmentos'));
    expect(screen.getAllByRole('checkbox', { name: 'Selecionar este segmento' })).toHaveLength(
      segments.length
    );
    expect(screen.getByText('0 segmentos selecionados')).toBeInTheDocument();
  });

  it('bulk-moves the selected segments to the chosen speaker and exits select mode', () => {
    const handleBulkMoveSegments = vi.fn();
    renderView({ handleBulkMoveSegments });

    fireEvent.click(screen.getByTitle('Selecionar vários segmentos'));
    const checkboxes = screen.getAllByRole('checkbox', { name: 'Selecionar este segmento' });
    fireEvent.click(checkboxes[0]);
    fireEvent.click(checkboxes[2]);
    expect(screen.getByText('2 segmentos selecionados')).toBeInTheDocument();

    fireEvent.change(screen.getByDisplayValue('Mover para interlocutor...'), {
      target: { value: 'SPEAKER_01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Mover' }));

    expect(handleBulkMoveSegments).toHaveBeenCalledWith([0, 2], 'SPEAKER_01');
    // Select mode is exited afterwards.
    expect(screen.queryAllByRole('checkbox', { name: 'Selecionar este segmento' })).toHaveLength(0);
  });

  it('asks for confirmation before bulk-deleting, then deletes on confirm', () => {
    const handleDeleteSegments = vi.fn();
    renderView({ handleDeleteSegments });

    fireEvent.click(screen.getByTitle('Selecionar vários segmentos'));
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Selecionar este segmento' })[1]);
    fireEvent.click(screen.getByRole('button', { name: /eliminar/i }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Eliminar segmentos selecionados')).toBeInTheDocument();
    expect(handleDeleteSegments).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar' }));

    expect(handleDeleteSegments).toHaveBeenCalledWith([1]);
  });

  it('cancels selection without calling any bulk handler', () => {
    const handleDeleteSegments = vi.fn();
    const handleBulkMoveSegments = vi.fn();
    renderView({ handleDeleteSegments, handleBulkMoveSegments });

    fireEvent.click(screen.getByTitle('Selecionar vários segmentos'));
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Selecionar este segmento' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));

    expect(screen.queryAllByRole('checkbox', { name: 'Selecionar este segmento' })).toHaveLength(0);
    expect(handleDeleteSegments).not.toHaveBeenCalled();
    expect(handleBulkMoveSegments).not.toHaveBeenCalled();
  });

  describe('translation button', () => {
    it('offers a translation for a transcript in another language', () => {
      const handleToggleTranslation = vi.fn();
      renderView({ transcript: { segments, language: 'en' }, handleToggleTranslation });

      fireEvent.click(screen.getByRole('button', { name: /Traduzir para português \(PT\)/i }));
      expect(handleToggleTranslation).toHaveBeenCalledWith(segments);
    });

    it('offers a translation when the language is unknown', () => {
      renderView({ transcript: { segments } });
      expect(
        screen.getByRole('button', { name: /Traduzir para português \(PT\)/i })
      ).toBeInTheDocument();
    });

    it('shows block progress while translating', () => {
      renderView({
        transcript: { segments, language: 'en' },
        translating: true,
        translationProgress: { done: 15, total: 40 },
      });
      expect(screen.getByRole('button', { name: /a traduzir… 15\/40/i })).toBeDisabled();
    });

    it('hides the translation for a transcript that is already in Portuguese', () => {
      renderView({ transcript: { segments, language: 'pt' } });
      expect(
        screen.queryByRole('button', { name: /Traduzir para português \(PT\)/i })
      ).not.toBeInTheDocument();
    });
  });

  describe('deleting a single segment', () => {
    const deleteButtonFor = (text: string) => {
      const row = screen.getByText(text).closest('.transcript-segment') as HTMLElement;
      return within(row).getByTitle('Eliminar este segmento');
    };

    it('asks for confirmation, showing the segment, before deleting it', () => {
      const handleDeleteSegments = vi.fn();
      renderView({ handleDeleteSegments });

      fireEvent.click(deleteButtonFor('Hi there'));

      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Eliminar segmento?')).toBeInTheDocument();
      expect(within(dialog).getByText(/SPEAKER_01 · 0:02 - 0:04/)).toBeInTheDocument();
      expect(within(dialog).getByText('Hi there')).toBeInTheDocument();
      expect(handleDeleteSegments).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Eliminar' }));
      expect(handleDeleteSegments).toHaveBeenCalledWith([1]);
    });

    it('keeps the segment when the confirmation is cancelled', () => {
      const handleDeleteSegments = vi.fn();
      renderView({ handleDeleteSegments });

      fireEvent.click(deleteButtonFor('How are you'));
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancelar' }));

      expect(handleDeleteSegments).not.toHaveBeenCalled();
    });
  });

  it('moves the highlight to the other speaker while a long segment overlaps', () => {
    // Two channels: a two-word segment of one side spans the other side's line.
    const overlapping: TranscriptSegmentType[] = [
      { speaker: 'SPEAKER_00', start: 10, end: 30, text: 'Sim. Está bem.' },
      { speaker: 'SPEAKER_01', start: 12, end: 18, text: 'Então amanhã às nove' },
    ];
    // The active segment scrolls into view (jsdom has neither API).
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    Element.prototype.scrollIntoView = vi.fn();
    const { container } = renderView({ transcript: { segments: overlapping } });
    const audio = container.querySelector('audio') as HTMLAudioElement;
    let time = 0;
    Object.defineProperty(audio, 'currentTime', { get: () => time, configurable: true });
    const active = () => container.querySelector('.transcript-segment-active')?.textContent ?? '';

    time = 11;
    fireEvent.timeUpdate(audio);
    expect(active()).toContain('Sim. Está bem.');

    time = 15;
    fireEvent.timeUpdate(audio);
    expect(active()).toContain('Então amanhã às nove');
    vi.unstubAllGlobals();
  });

  it('keeps the highlight on the line being played when the lines change while paused', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    Element.prototype.scrollIntoView = vi.fn();
    const lines: TranscriptSegmentType[] = [
      { speaker: 'SPEAKER_00', start: 0, end: 2, text: 'first line' },
      { speaker: 'SPEAKER_01', start: 2, end: 4, text: 'second line' },
    ];
    const { container, rerender, props } = renderView({ transcript: { segments: lines } });
    const audio = container.querySelector('audio') as HTMLAudioElement;
    Object.defineProperty(audio, 'currentTime', { get: () => 3, configurable: true });
    fireEvent.timeUpdate(audio);
    const active = () => container.querySelector('.transcript-segment-active')?.textContent ?? '';
    expect(active()).toContain('second line');

    // A line moved before them shifts every index; the highlight follows the line.
    rerender(
      <TranscriptView
        {...props}
        transcript={{
          segments: [{ speaker: 'SPEAKER_01', start: 0, end: 1, text: 'moved line' }, ...lines],
        }}
      />
    );
    expect(active()).toContain('second line');
    vi.unstubAllGlobals();
  });

  it('moves the in-place editor with Tab, saving each line, and closes it past the last', () => {
    const handleUpdateSegmentText = vi.fn();
    renderView({ handleUpdateSegmentText });
    fireEvent.doubleClick(screen.getByText('Hi there'));
    let field = screen.getByLabelText('Texto da fala');
    fireEvent.change(field, { target: { value: 'Hi there!' } });
    fireEvent.keyDown(field, { key: 'Tab' });
    expect(handleUpdateSegmentText).toHaveBeenCalledWith(1, 'Hi there!');

    field = screen.getByLabelText('Texto da fala');
    expect(field).toHaveValue('How are you');
    expect(field).toHaveFocus();
    fireEvent.keyDown(field, { key: 'Tab', shiftKey: true });
    expect(screen.getByLabelText('Texto da fala')).toHaveValue('Hi there');

    fireEvent.keyDown(screen.getByLabelText('Texto da fala'), { key: 'Tab' });
    fireEvent.keyDown(screen.getByLabelText('Texto da fala'), { key: 'Tab' });
    expect(screen.queryByLabelText('Texto da fala')).not.toBeInTheDocument();
  });

  it('counts the lines to review, jumps between them with N, and marks one with R', () => {
    const handleMarkReviewed = vi.fn();
    const flagged = [
      { ...segments[0], low_confidence: true },
      segments[1],
      { ...segments[2], low_confidence: true },
    ];
    const scrolled: string[] = [];
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.getAttribute('data-segment-index') ?? '');
    });
    renderView({ transcript: { segments: flagged }, handleMarkReviewed });
    expect(screen.getByText('2 por rever')).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: 'n' });
    expect(scrolled.at(-1)).toBe('0');
    fireEvent.keyDown(document.body, { key: 'n' });
    expect(scrolled.at(-1)).toBe('2');
    fireEvent.keyDown(document.body, { key: 'N', shiftKey: true });
    expect(scrolled.at(-1)).toBe('0');

    fireEvent.keyDown(document.body, { key: 'r' });
    expect(handleMarkReviewed).toHaveBeenCalledWith(0);
    // With Caps Lock on, N without Shift still goes forward.
    fireEvent.keyDown(document.body, { key: 'N' });
    expect(scrolled.at(-1)).toBe('2');
    vi.unstubAllGlobals();
  });

  it('marks a line as reviewed from its review badge, and says when all are', () => {
    const handleMarkReviewed = vi.fn();
    const { rerender, props } = renderView({
      transcript: { segments: [{ ...segments[0], low_confidence: true }, segments[1]] },
      handleMarkReviewed,
    });
    fireEvent.click(screen.getByTitle(/marcar como revista/));
    expect(handleMarkReviewed).toHaveBeenCalledWith(0);

    rerender(
      <TranscriptView
        {...props}
        transcript={{ segments: [{ ...segments[0], low_confidence: true, reviewed: true }] }}
      />
    );
    expect(screen.getByText('Tudo revisto')).toBeInTheDocument();
    expect(screen.queryByText(/por rever/)).not.toBeInTheDocument();
  });

  it('finds a text whatever its accents, goes to it and replaces it everywhere', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const handleReplaceText = vi.fn();
    renderView({
      transcript: { segments: [{ ...segments[0], text: 'Olá João' }, segments[1], segments[2]] },
      handleReplaceText,
    });
    fireEvent.keyDown(window, { key: 'f' });
    const field = screen.getByLabelText('Localizar');
    fireEvent.change(field, { target: { value: 'joao' } });
    expect(screen.getByText('1 fala')).toBeInTheDocument();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByText('1 de 1 falas')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Substituir por'), { target: { value: 'Rui' } });
    fireEvent.click(screen.getByText('Substituir em todas'));
    expect(handleReplaceText).toHaveBeenCalledWith([0], 'joao', 'Rui', {});
    vi.unstubAllGlobals();
  });

  it('undoes and redoes with the keyboard, but not a concluded transcription', () => {
    const handleUndo = vi.fn();
    const handleRedo = vi.fn();
    const { unmount } = renderView({ canUndo: true, canRedo: true, handleUndo, handleRedo });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(handleUndo).toHaveBeenCalledTimes(1);
    expect(handleRedo).toHaveBeenCalledTimes(1);
    unmount();

    renderView({ canUndo: true, handleUndo, readOnly: true });
    fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
    expect(handleUndo).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])(
    'only reads and plays a concluded transcription (list: %s)',
    async (list) => {
      const handleEditText = vi.fn();
      renderView({ readOnly: true, handleEditText, handleUpdateSegmentText: vi.fn() }, { list });
      const line = await screen.findByText('Hi there');
      fireEvent.doubleClick(line);
      expect(handleEditText).not.toHaveBeenCalled();
      expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
      expect(screen.queryByTitle('Eliminar segmento')).not.toBeInTheDocument();
      expect(screen.getAllByTitle('Reproduzir a partir daqui').length).toBeGreaterThan(0);
      expect(screen.getByText('Editar Interlocutores').closest('button')).toBeDisabled();
    }
  );

  it('gives a line to the other speaker with one click on its name', () => {
    const { props } = renderView();
    fireEvent.click(screen.getAllByTitle(/^Passar esta fala para SPEAKER_01/)[0]);
    expect(props.handleMoveSegmentSpeaker).toHaveBeenCalledWith(0, 'SPEAKER_01');
  });

  it.each([true, false])(
    'opens the names on the speaker double clicked, leaving the line as it is (list: %s)',
    async (list) => {
      const { props } = renderView({}, { list });
      await screen.findByText('Hi there');
      vi.useFakeTimers();
      // In the lines or the columns, and in the information beside them.
      const names = screen
        .getAllByText('SPEAKER_01')
        .filter((el) => el.title.includes('Duplo clique para editar o nome'));
      expect(names).toHaveLength(2);
      for (const name of names) {
        fireEvent.click(name, { detail: 1 });
        fireEvent.click(name, { detail: 2 });
        fireEvent.doubleClick(name);
      }
      vi.advanceTimersByTime(1000);
      expect(vi.mocked(props.handleEditSpeakers).mock.calls).toEqual([
        ['SPEAKER_01'],
        ['SPEAKER_01'],
      ]);
      expect(props.handleMoveSegmentSpeaker).not.toHaveBeenCalled();

      if (list) {
        fireEvent.click(names[0], { detail: 1 });
        vi.advanceTimersByTime(1000);
        expect(props.handleMoveSegmentSpeaker).toHaveBeenCalledWith(1, 'SPEAKER_00');
      }
      vi.useRealTimers();
    }
  );

  it('joins a line to the one above only when the same speaker says both', () => {
    const handleMergeSegmentInto = vi.fn();
    renderView({
      transcript: { segments: [segments[0], { ...segments[2], start: 2 }, segments[1]] },
      handleMergeSegmentInto,
    });
    fireEvent.click(screen.getByTitle('Juntar à fala anterior'));
    expect(handleMergeSegmentInto).toHaveBeenCalledWith(1, 0);
  });
});
