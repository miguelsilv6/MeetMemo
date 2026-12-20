import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import AudioPlayer from './AudioPlayer';
import type { SpeakerSpan } from './AudioWaveform';
import * as api from '../../services/api';

vi.mock('../../services/api');

function setDuration(container: HTMLElement, seconds: number) {
  const audio = container.querySelector('audio') as HTMLAudioElement;
  Object.defineProperty(audio, 'duration', { value: seconds, configurable: true });
  fireEvent.loadedMetadata(audio);
}

// jsdom's <audio> has no real media pipeline, so a plain `currentTime = x`
// assignment is silently dropped; back it with a real value so the setter
// actually sticks and can be asserted on.
function makeCurrentTimeSettable(audio: HTMLAudioElement) {
  let value = 0;
  Object.defineProperty(audio, 'currentTime', {
    get: () => value,
    set: (v: number) => {
      value = v;
    },
    configurable: true,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getAudioUrl).mockReturnValue('/api/v1/jobs/job1/audio');
  vi.mocked(api.listCuePoints).mockResolvedValue([]);
});

describe('AudioPlayer', () => {
  it('renders nothing without a jobId', () => {
    const { container } = render(<AudioPlayer jobId={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the waveform once peaks load, replacing the plain progress bar', async () => {
    vi.mocked(api.getWaveformPeaks).mockResolvedValue({
      peaks: [
        { min: -0.5, max: 0.5 },
        { min: -0.2, max: 0.3 },
      ],
    });
    const { container } = render(<AudioPlayer jobId="job1" />);
    setDuration(container, 120);

    await waitFor(() =>
      expect(container.querySelector('canvas.audio-waveform')).toBeInTheDocument()
    );
    expect(container.querySelector('.audio-progress-container')).not.toBeInTheDocument();
  });

  it('falls back to the plain progress bar when there are no peaks', async () => {
    vi.mocked(api.getWaveformPeaks).mockResolvedValue({ peaks: [] });
    const { container } = render(<AudioPlayer jobId="job1" />);
    setDuration(container, 120);

    await waitFor(() => expect(api.getWaveformPeaks).toHaveBeenCalled());
    expect(container.querySelector('.audio-progress-container')).toBeInTheDocument();
    expect(container.querySelector('canvas.audio-waveform')).not.toBeInTheDocument();
  });

  it('falls back to the plain progress bar while peaks are still loading', () => {
    vi.mocked(api.getWaveformPeaks).mockReturnValue(new Promise(() => {})); // never resolves
    const { container } = render(<AudioPlayer jobId="job1" />);
    setDuration(container, 120);

    expect(container.querySelector('.audio-progress-container')).toBeInTheDocument();
    expect(container.querySelector('canvas.audio-waveform')).not.toBeInTheDocument();
  });
});

describe('AudioPlayer waveform seeking', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({
      width: 800,
      height: 48,
      left: 0,
      top: 0,
      right: 800,
      bottom: 48,
      x: 0,
      y: 0,
      toJSON: () => {},
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('seeking via the waveform updates the underlying audio element', async () => {
    vi.mocked(api.getWaveformPeaks).mockResolvedValue({
      peaks: [
        { min: -0.5, max: 0.5 },
        { min: -0.2, max: 0.3 },
      ],
    });
    const { container } = render(<AudioPlayer jobId="job1" />);
    const audio = container.querySelector('audio') as HTMLAudioElement;
    makeCurrentTimeSettable(audio);
    setDuration(container, 100);

    await waitFor(() =>
      expect(container.querySelector('canvas.audio-waveform')).toBeInTheDocument()
    );
    const canvas = container.querySelector('canvas.audio-waveform') as HTMLElement;
    fireEvent.pointerDown(canvas, { clientX: 400, pointerId: 1 });

    expect(audio.currentTime).toBe(50);
  });
});

describe('AudioPlayer speed, zoom and shortcuts', () => {
  const PEAKS = [
    { min: -0.5, max: 0.5 },
    { min: -0.2, max: 0.3 },
  ];

  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.getWaveformPeaks).mockResolvedValue({ peaks: PEAKS });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.querySelectorAll('.modal.show').forEach((el) => el.remove());
  });

  async function renderLoaded(duration = 120, speakerSpans?: SpeakerSpan[]) {
    const view = render(<AudioPlayer jobId="job1" speakerSpans={speakerSpans} />);
    const audio = view.container.querySelector('audio') as HTMLAudioElement;
    makeCurrentTimeSettable(audio);
    setDuration(view.container, duration);
    await waitFor(() =>
      expect(view.container.querySelector('canvas.audio-waveform')).toBeInTheDocument()
    );
    return { ...view, audio };
  }

  function playTo(audio: HTMLAudioElement, time: number) {
    audio.currentTime = time;
    fireEvent.timeUpdate(audio);
  }

  it('changes the playback speed and remembers it', async () => {
    const { audio } = await renderLoaded();
    const select = screen.getByLabelText('Velocidade de reprodução');

    fireEvent.change(select, { target: { value: '1.5' } });

    expect(audio.playbackRate).toBe(1.5);
    expect(localStorage.getItem('meetmemo-playback-rate')).toBe('1.5');
    expect(select.closest('.audio-speed')).toHaveClass('audio-speed-changed');
  });

  it('colours the waveform by speaker, and turns that off and on', async () => {
    const spans = [{ start: 0, end: 30, color: '#1c64d6' }];
    await renderLoaded(120, spans);
    const toggle = screen.getByRole('button', { name: /Cores dos interlocutores/ });
    expect(toggle).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(localStorage.getItem('meetmemo-waveform-speaker-colors')).toBe('off');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
  });

  it('has no speaker colour toggle without a transcript', async () => {
    await renderLoaded();
    expect(screen.queryByRole('button', { name: /Cores dos interlocutores/ })).toBeNull();
  });

  it('starts at the remembered playback speed', async () => {
    localStorage.setItem('meetmemo-playback-rate', '0.75');
    const { audio } = await renderLoaded();

    expect(screen.getByLabelText('Velocidade de reprodução')).toHaveValue('0.75');
    expect(audio.playbackRate).toBe(0.75);
  });

  it('zooms the waveform, shows the visible range and loads its detailed peaks', async () => {
    await renderLoaded(120);
    expect(screen.getByText('Zoom 1×')).toBeInTheDocument();
    expect(screen.queryByLabelText('Deslocar a waveform ampliada')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTitle('Aproximar a waveform (+)'));

    expect(screen.getByText('Zoom 2×')).toBeInTheDocument();
    expect(screen.getByLabelText('Deslocar a waveform ampliada')).toBeInTheDocument();
    expect(screen.getByTitle('A mostrar 0:00 – 1:00')).toBeInTheDocument();
    await waitFor(() =>
      expect(api.getWaveformPeaks).toHaveBeenCalledWith('job1', 0, 60, 800, true)
    );

    fireEvent.click(screen.getByTitle('Afastar a waveform (−)'));
    expect(screen.getByText('Zoom 1×')).toBeInTheDocument();
    expect(screen.queryByLabelText('Deslocar a waveform ampliada')).not.toBeInTheDocument();
  });

  it('keeps the playhead in view while playing', async () => {
    const { audio } = await renderLoaded(120);
    fireEvent.click(screen.getByTitle('Aproximar a waveform (+)'));
    fireEvent.click(screen.getByTitle('Aproximar a waveform (+)'));
    expect(screen.getByText('Zoom 4×')).toBeInTheDocument();

    playTo(audio, 20);
    expect(screen.getByTitle('A mostrar 0:00 – 0:30')).toBeInTheDocument();

    playTo(audio, 50);
    expect(screen.getByTitle('A mostrar 0:47 – 1:17')).toBeInTheDocument();
  });

  it('pans the zoomed view with its slider without moving playback', async () => {
    const { audio } = await renderLoaded(120);
    fireEvent.click(screen.getByTitle('Aproximar a waveform (+)'));

    fireEvent.change(screen.getByLabelText('Deslocar a waveform ampliada'), {
      target: { value: '30' },
    });

    expect(screen.getByTitle('A mostrar 0:30 – 1:30')).toBeInTheDocument();
    expect(audio.currentTime).toBe(0);
  });

  it('supports keyboard shortcuts for play, seek, speed and zoom', async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    const { audio } = await renderLoaded(120);
    playTo(audio, 30);

    fireEvent.keyDown(document.body, { key: ' ' });
    expect(play).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(audio.currentTime).toBe(35);
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    expect(audio.currentTime).toBe(30);

    fireEvent.keyDown(document.body, { key: '.' });
    expect(audio.playbackRate).toBe(1.25);
    fireEvent.keyDown(document.body, { key: ',' });
    fireEvent.keyDown(document.body, { key: ',' });
    expect(audio.playbackRate).toBe(0.75);

    fireEvent.keyDown(document.body, { key: '+' });
    expect(screen.getByText('Zoom 2×')).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '-' });
    expect(screen.getByText('Zoom 1×')).toBeInTheDocument();
  });

  it('marks cue points with M, lists them and draws them on the waveform', async () => {
    const saved = {
      id: 1,
      position_seconds: 15,
      note: 'menciona a morada',
      created_by: 'ana',
      created_at: '2026-10-25T10:00:00Z',
      updated_at: '2026-10-25T10:00:00Z',
    };
    vi.mocked(api.listCuePoints).mockResolvedValue([saved]);
    vi.mocked(api.createCuePoint).mockResolvedValue({
      ...saved,
      id: 2,
      position_seconds: 30,
      note: '',
    });
    const { audio } = await renderLoaded(120);
    await screen.findByRole('button', { name: 'menciona a morada' });
    playTo(audio, 30);

    fireEvent.keyDown(document.body, { key: 'm' });

    await waitFor(() => expect(api.createCuePoint).toHaveBeenCalledWith('job1', 30));
    // Listed (its time) and drawn (a marker): both seek to it.
    expect(await screen.findAllByRole('button', { name: '0:30' })).toHaveLength(2);
    // A marker per cue point over the waveform; clicking one seeks there.
    const marker = screen.getByRole('button', { name: '0:15 · menciona a morada' });
    fireEvent.click(marker);
    expect(audio.currentTime).toBe(15);
  });

  it('ignores shortcuts while typing or while a dialog is open', async () => {
    const { audio } = await renderLoaded(120);
    playTo(audio, 30);
    const field = document.createElement('input');
    document.body.appendChild(field);

    fireEvent.keyDown(field, { key: 'ArrowRight' });
    fireEvent.keyDown(field, { key: '.' });
    expect(audio.currentTime).toBe(30);
    expect(audio.playbackRate).toBe(1);
    field.remove();

    const dialog = document.createElement('div');
    dialog.className = 'modal show';
    document.body.appendChild(dialog);
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(audio.currentTime).toBe(30);
  });

  it('lists the shortcuts in a panel toggled from the player', async () => {
    await renderLoaded();
    const toggle = screen.getByTitle('Atalhos de teclado (?)');
    expect(screen.queryByText('Reproduzir / pausar')).not.toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Reproduzir / pausar')).toBeInTheDocument();
    expect(screen.getByText('Recuar / avançar 5 segundos')).toBeInTheDocument();
    expect(screen.getByText('Mais lento / mais rápido')).toBeInTheDocument();
    expect(screen.getAllByText('Espaço')).toHaveLength(2);

    fireEvent.click(toggle);
    expect(screen.queryByText('Reproduzir / pausar')).not.toBeInTheDocument();
  });

  it('toggles the shortcuts panel with "?", editing shortcuts included', async () => {
    await renderLoaded();
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    expect(screen.getByText('Gravar e editar a fala seguinte')).toBeInTheDocument();
    expect(screen.getByText('Ouvir / pausar esta fala (retoma 2 s antes)')).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: '?', shiftKey: true });
    expect(screen.queryByText('Gravar e editar a fala seguinte')).not.toBeInTheDocument();
  });

  it('shows the Space shortcut in the play button tooltip', async () => {
    await renderLoaded();
    expect(screen.getByTitle('Reproduzir (Espaço)')).toBeInTheDocument();
  });
});

describe('AudioPlayer channels and pinning', () => {
  const PEAKS = [
    { min: -0.5, max: 0.5 },
    { min: -0.2, max: 0.3 },
  ];

  class FakeNode {
    connect = vi.fn();
    disconnect = vi.fn();
  }
  let audioContexts: number;

  class FakeAudioContext {
    state = 'running';
    destination = new FakeNode();
    constructor() {
      audioContexts += 1;
    }
    createMediaElementSource = () => new FakeNode();
    createChannelSplitter = () => new FakeNode();
    createChannelMerger = () => new FakeNode();
    createGain = () => Object.assign(new FakeNode(), { gain: { value: 1 } });
    resume = vi.fn();
    close = vi.fn(async () => {});
  }

  type ObserverCallback = (entries: Partial<IntersectionObserverEntry>[]) => void;
  let observerCallback: ObserverCallback | null;

  beforeEach(() => {
    audioContexts = 0;
    observerCallback = null;
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: ObserverCallback) {
          observerCallback = callback;
        }
        observe() {}
        disconnect() {}
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderWithChannels(channels: number) {
    vi.mocked(api.getWaveformPeaks).mockResolvedValue({
      peaks: PEAKS,
      channels,
      channel_peaks: Array.from({ length: channels }, () => PEAKS),
    });
    const view = render(<AudioPlayer jobId="job1" />);
    setDuration(view.container, 120);
    await waitFor(() =>
      expect(view.container.querySelector('canvas.audio-waveform')).toBeInTheDocument()
    );
    return view;
  }

  it('offers no channel choice for a mono recording', async () => {
    await renderWithChannels(1);

    const select = screen.getByLabelText('Canal a ouvir');
    expect(select).toBeDisabled();
    expect(select).toHaveDisplayValue('Áudio mono');
    expect(screen.queryByRole('group', { name: 'Vista da waveform' })).not.toBeInTheDocument();
  });

  it('plays only the chosen channel of a stereo recording', async () => {
    await renderWithChannels(2);
    const select = screen.getByLabelText('Canal a ouvir');
    expect(select).toBeEnabled();
    expect(audioContexts).toBe(0);

    fireEvent.change(select, { target: { value: 'left' } });

    expect(audioContexts).toBe(1);
    expect(select).toHaveValue('left');
    expect(select.closest('.audio-channel')).toHaveClass('audio-channel-changed');
  });

  it('shows each channel in its own lane on request', async () => {
    const { container } = await renderWithChannels(2);
    const canvas = () => container.querySelector('canvas.audio-waveform') as HTMLElement;
    expect(canvas()).toHaveAttribute('data-lanes', '1');

    fireEvent.click(screen.getByRole('button', { name: 'Canais separados' }));
    expect(canvas()).toHaveAttribute('data-lanes', '2');
    expect(screen.getByRole('button', { name: 'Canais separados' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Combinada' }));
    expect(canvas()).toHaveAttribute('data-lanes', '1');
  });

  it('pins a compact player once it scrolls up out of view', async () => {
    await renderWithChannels(2);
    expect(
      screen.queryByRole('region', { name: 'Leitor de áudio (fixo)' })
    ).not.toBeInTheDocument();

    // Scrolled past: above the viewport.
    act(() =>
      observerCallback?.([{ isIntersecting: false, boundingClientRect: { top: -300 } as DOMRect }])
    );
    const pinned = screen.getByRole('region', { name: 'Leitor de áudio (fixo)' });
    expect(within(pinned).getByTitle('Reproduzir (Espaço)')).toBeInTheDocument();
    expect(within(pinned).getByLabelText('Velocidade de reprodução')).toBeInTheDocument();
    expect(within(pinned).getByLabelText('Canal a ouvir')).toBeInTheDocument();
    expect(pinned.querySelector('canvas.audio-waveform')).toBeInTheDocument();

    // Back in view.
    act(() =>
      observerCallback?.([{ isIntersecting: true, boundingClientRect: { top: 80 } as DOMRect }])
    );
    expect(
      screen.queryByRole('region', { name: 'Leitor de áudio (fixo)' })
    ).not.toBeInTheDocument();
  });

  it('does not pin a player that is only below the fold', async () => {
    await renderWithChannels(2);

    act(() =>
      observerCallback?.([{ isIntersecting: false, boundingClientRect: { top: 1200 } as DOMRect }])
    );

    expect(
      screen.queryByRole('region', { name: 'Leitor de áudio (fixo)' })
    ).not.toBeInTheDocument();
  });
});
