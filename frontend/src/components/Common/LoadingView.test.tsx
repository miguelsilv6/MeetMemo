import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import LoadingView from './LoadingView';

describe('LoadingView', () => {
  it('announces what is loading', () => {
    render(<LoadingView message="A abrir a transcrição…" />);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('A abrir a transcrição…');
    expect(status).toHaveAttribute('aria-live', 'polite');
  });
});
