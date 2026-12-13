import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import WorkflowSteps from './WorkflowSteps';

describe('WorkflowSteps', () => {
  it('renders all four workflow step labels', () => {
    render(<WorkflowSteps currentStep="upload" />);
    expect(screen.getByText('Carregar Áudio')).toBeInTheDocument();
    expect(screen.getByText('Processamento IA')).toBeInTheDocument();
    expect(screen.getByText('Rever Transcrição')).toBeInTheDocument();
    expect(screen.getByText('Obter Resumo')).toBeInTheDocument();
  });

  it('marks the current step as active', () => {
    render(<WorkflowSteps currentStep="transcript" />);
    const activeLabel = screen.getByText('Rever Transcrição');
    // The label lives inside the `.step` element that carries the `active` class.
    expect(activeLabel.closest('.step')).toHaveClass('active');
  });
});
