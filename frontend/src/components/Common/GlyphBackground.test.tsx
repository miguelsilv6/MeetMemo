import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import GlyphBackground from './GlyphBackground';

describe('GlyphBackground', () => {
  it('renders its children over a hidden canvas', () => {
    const { container } = render(
      <GlyphBackground className="login-form">
        <button type="button">Entrar</button>
      </GlyphBackground>
    );
    expect(screen.getByRole('button', { name: 'Entrar' })).toBeInTheDocument();
    expect(container.querySelector('.login-form canvas')).toHaveAttribute('aria-hidden', 'true');
  });
});
