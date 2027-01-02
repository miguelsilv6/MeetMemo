import type { ComponentProps } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import EditSpeakersModal from './EditSpeakersModal';

function renderModal(overrides: Partial<ComponentProps<typeof EditSpeakersModal>> = {}) {
  const props = {
    show: true,
    onHide: vi.fn(),
    editingSpeakers: { SPEAKER_00: 'SPEAKER_00', SPEAKER_01: 'Ana' },
    setEditingSpeakers: vi.fn(),
    handleSaveSpeakers: vi.fn(),
    ...overrides,
  };
  render(<EditSpeakersModal {...props} />);
  return props;
}

describe('EditSpeakersModal', () => {
  it('shows one name field per speaker, filled with its current name', () => {
    renderModal();

    expect(screen.getByLabelText('SPEAKER_00')).toHaveValue('SPEAKER_00');
    expect(screen.getByLabelText('SPEAKER_01')).toHaveValue('Ana');
  });

  it('opens with the chosen speaker selected', async () => {
    renderModal({ focusedSpeaker: 'SPEAKER_01' });
    const input = screen.getByLabelText<HTMLInputElement>('SPEAKER_01');
    await waitFor(() => expect(input).toHaveFocus());
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'Ana'.length]);
  });

  it('renames a speaker as the user types', () => {
    const props = renderModal();

    fireEvent.change(screen.getByLabelText('SPEAKER_00'), { target: { value: 'João Silva' } });

    expect(props.setEditingSpeakers).toHaveBeenCalledWith({
      SPEAKER_00: 'João Silva',
      SPEAKER_01: 'Ana',
    });
  });

  it('saves or cancels', () => {
    const props = renderModal();
    const dialog = screen.getByRole('dialog');

    fireEvent.click(within(dialog).getByRole('button', { name: /guardar/i }));
    expect(props.handleSaveSpeakers).toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(props.onHide).toHaveBeenCalled();
  });

  it('offers no automatic name suggestions', () => {
    renderModal();

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/sugest/i)).not.toBeInTheDocument();
  });

  it('before a summary, says the summary uses these names and offers to go on without', () => {
    const props = renderModal({ beforeSummary: true, onSkip: vi.fn() });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByTestId('names-before-summary')).toHaveTextContent(
      /O resumo por IA vai usar estes nomes\. Alguns/
    );

    fireEvent.click(within(dialog).getByRole('button', { name: 'Continuar sem alterar' }));
    expect(props.onSkip).toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar e gerar resumo' }));
    expect(props.handleSaveSpeakers).toHaveBeenCalled();
  });

  it('a plain edit has neither the notice nor the skip button', () => {
    renderModal({ onSkip: vi.fn() });
    expect(screen.queryByTestId('names-before-summary')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar sem alterar' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Guardar Alterações' })).toBeInTheDocument();
  });
});
