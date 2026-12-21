import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import ProcessingView from './ProcessingView';

describe('ProcessingView', () => {
  it('renders the processing heading and step labels', () => {
    render(<ProcessingView processingProgress={0} />);
    expect(screen.getByText('A Processar a Tua Comunicação')).toBeInTheDocument();
    expect(screen.getByText(/A transcrever com Whisper AI\.\.\./)).toBeInTheDocument();
  });

  it('reflects the current progress percentage', () => {
    const { rerender } = render(<ProcessingView processingProgress={45} />);
    expect(screen.getByText('45%')).toBeInTheDocument();

    rerender(<ProcessingView processingProgress={100} />);
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('shows how long it still takes, or that it is being worked out', () => {
    const at = new Date(Date.now() + 5 * 60_000).toISOString();
    const { rerender } = render(
      <ProcessingView processingProgress={20} eta={{ seconds: 300, at }} />
    );
    expect(screen.getByTestId('eta')).toHaveTextContent(
      /Faltam cerca de 5 min \(termina por volta das .+\)/
    );

    rerender(<ProcessingView processingProgress={20} eta={{ seconds: null, at: null }} />);
    expect(screen.getByTestId('eta')).toHaveTextContent('A calcular o tempo restante…');

    rerender(<ProcessingView processingProgress={100} eta={{ seconds: 0, at: null }} />);
    expect(screen.queryByTestId('eta')).not.toBeInTheDocument();
  });

  it('says when the audio is waiting for its turn', () => {
    render(<ProcessingView processingProgress={1} eta={{ seconds: null, at: null, waiting: 2 }} />);
    expect(screen.getByText(/Em espera \(2\.º na fila\)/)).toBeInTheDocument();
  });
});
