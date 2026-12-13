import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import RecordingCard from './RecordingCard';

// jsdom's default host is localhost (a secure context), so recording support
// hinges on the presence of mediaDevices.getUserMedia + MediaRecorder.
function enableRecordingApis() {
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() },
    configurable: true,
    writable: true,
  });
  vi.stubGlobal('MediaRecorder', function MediaRecorder() {});
}

beforeEach(() => {
  enableRecordingApis();
});

afterEach(() => {
  vi.unstubAllGlobals();
  // @ts-expect-error remove the injected property between tests
  delete navigator.mediaDevices;
});

describe('RecordingCard', () => {
  it('starts recording when supported', () => {
    const onStartRecording = vi.fn();
    render(<RecordingCard onStartRecording={onStartRecording} isRecording={false} />);

    const button = screen.getByRole('button', { name: /iniciar gravação/i });
    expect(button).not.toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Para melhores resultados, usa um microfone de qualidade e/i
    );
    fireEvent.click(button);
    expect(onStartRecording).toHaveBeenCalled();
  });

  it('disables the button and warns when recording is unsupported', () => {
    // Simulate a browser without recording support.
    Object.defineProperty(navigator, 'mediaDevices', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    vi.stubGlobal('MediaRecorder', undefined);

    render(<RecordingCard onStartRecording={vi.fn()} isRecording={false} />);
    // The unavailable reason is surfaced as the button wrapper's title, and the
    // button is disabled so recording can't be started.
    expect(screen.getByTitle(/O teu navegador não suporta gravação de áudio/i)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      /O teu navegador não suporta gravação de áudio/i
    );
    expect(screen.getByRole('button', { name: /iniciar gravação/i })).toBeDisabled();
  });

  it('shows a recording label while recording', () => {
    render(<RecordingCard onStartRecording={vi.fn()} isRecording />);
    expect(screen.getByRole('button', { name: /A gravar\.\.\./i })).toBeDisabled();
  });
});
