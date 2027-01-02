import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ImportView from './ImportView';

const props = {
  onTranscriptionImported: vi.fn(),
  onOpenProject: vi.fn(),
  onOpenTranscription: vi.fn(),
};

describe('ImportView', () => {
  it('offers transcriptions only to who may import them', () => {
    const { rerender } = render(<ImportView {...props} />);
    expect(screen.getByText('Importar inquérito')).toBeInTheDocument();
    expect(screen.queryByText('Importar transcrição')).toBeNull();

    rerender(<ImportView {...props} canImportTranscriptions />);
    expect(screen.getByText('Importar inquérito')).toBeInTheDocument();
    expect(screen.getByText('Importar transcrição')).toBeInTheDocument();
  });
});
