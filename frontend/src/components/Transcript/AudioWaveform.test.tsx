import type { ComponentProps } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AudioWaveform from './AudioWaveform';

const peaks = Array.from({ length: 20 }, (_, i) => ({ min: -0.1 * i, max: 0.1 * i }));

function renderWaveform(overrides: Partial<ComponentProps<typeof AudioWaveform>> = {}) {
  const props = {
    peaks,
    duration: 100,
    currentTime: 0,
    onSeek: vi.fn(),
    ...overrides,
  };
  return { ...render(<AudioWaveform {...props} />), props };
}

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

describe('AudioWaveform', () => {
  it('reflects currentTime/duration as the slider value', () => {
    renderWaveform({ currentTime: 25, duration: 100 });
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuenow', '25');
  });

  it('seeks to the clicked position, scaled by duration', () => {
    const onSeek = vi.fn();
    renderWaveform({ onSeek, duration: 100 });

    fireEvent.pointerDown(screen.getByRole('slider'), { clientX: 400, pointerId: 1 });

    expect(onSeek).toHaveBeenCalledWith(50);
  });

  it('keeps seeking while dragging, and stops once the pointer is released', () => {
    const onSeek = vi.fn();
    renderWaveform({ onSeek, duration: 100 });

    const slider = screen.getByRole('slider');
    fireEvent.pointerDown(slider, { clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(slider, { clientX: 800 });
    expect(onSeek).toHaveBeenLastCalledWith(100);

    fireEvent.pointerUp(slider);
    onSeek.mockClear();
    fireEvent.pointerMove(slider, { clientX: 200 });
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('does not seek when duration is not yet known', () => {
    const onSeek = vi.fn();
    renderWaveform({ onSeek, duration: 0 });

    fireEvent.pointerDown(screen.getByRole('slider'), { clientX: 400, pointerId: 1 });

    expect(onSeek).not.toHaveBeenCalled();
  });

  describe('zoomed view', () => {
    it('seeks within the visible range', () => {
      const { props } = renderWaveform({ viewStart: 30, viewEnd: 60 });
      fireEvent.pointerDown(screen.getByRole('slider'), { clientX: 400, pointerId: 1 });
      expect(props.onSeek).toHaveBeenCalledWith(45);
    });

    it('zooms around the pointer with Ctrl + wheel, without scrolling the page', () => {
      const onZoom = vi.fn();
      renderWaveform({ onZoom, onPan: vi.fn() });
      const canvas = screen.getByRole('slider');

      const zoomIn = new WheelEvent('wheel', {
        deltaY: -100,
        ctrlKey: true,
        clientX: 200,
        cancelable: true,
      });
      canvas.dispatchEvent(zoomIn);
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, clientX: 200 }));

      expect(onZoom).toHaveBeenNthCalledWith(1, 1, 25);
      expect(onZoom).toHaveBeenNthCalledWith(2, -1, 25);
      expect(zoomIn.defaultPrevented).toBe(true);
    });

    it('pans a zoomed view with Shift + wheel, by a tenth of the view', () => {
      const onPan = vi.fn();
      renderWaveform({ viewStart: 30, viewEnd: 60, onPan, onZoom: vi.fn() });
      const canvas = screen.getByRole('slider');

      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, shiftKey: true }));
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, shiftKey: true }));

      expect(onPan).toHaveBeenNthCalledWith(1, 3);
      expect(onPan).toHaveBeenNthCalledWith(2, -3);
    });

    it('does not pan or block page scrolling when the whole track is shown', () => {
      const onPan = vi.fn();
      renderWaveform({ onPan, onZoom: vi.fn() });

      const scroll = new WheelEvent('wheel', { deltaY: 100, cancelable: true });
      screen.getByRole('slider').dispatchEvent(scroll);

      expect(onPan).not.toHaveBeenCalled();
      expect(scroll.defaultPrevented).toBe(false);
    });
  });

  describe('channels', () => {
    const left = Array.from({ length: 20 }, () => ({ min: -0.8, max: 0.8 }));
    const right = Array.from({ length: 20 }, () => ({ min: 0, max: 0 }));

    it("draws each speaker's colour only on their own channel's lane", () => {
      // The colours painted, with the lane (its top) they were painted on.
      const painted: [string, number][] = [];
      let top = 0;
      const ctx = {
        fillStyle: '',
        globalAlpha: 1,
        translate: (_x: number, y: number) => (top = y),
        fillRect: () => painted.push([ctx.fillStyle, top]),
      };
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        new Proxy(ctx, {
          get: (target, key) => Reflect.get(target, key) ?? (() => {}),
        }) as unknown as CanvasRenderingContext2D
      );
      const lanesOf = (color: string) =>
        new Set(painted.filter(([c]) => c === color).map((p) => p[1]));
      const speakerSpans = [
        { start: 0, end: 60, color: 'blue', channel: 0 },
        { start: 40, end: 100, color: 'orange', channel: 1 },
        { start: 0, end: 10, color: 'green' },
      ];
      const { unmount } = renderWaveform({
        channelPeaks: [left, right],
        layout: 'split',
        laneHeight: 64,
        speakerSpans,
      });
      expect(lanesOf('blue')).toEqual(new Set([0]));
      expect(lanesOf('orange')).toEqual(new Set([70]));
      // Whose channel is not known: on both.
      expect(lanesOf('green')).toEqual(new Set([0, 70]));
      unmount();

      // Mixed into one lane, every speaker is on it.
      painted.length = 0;
      renderWaveform({ channelPeaks: [left, right], layout: 'combined', speakerSpans });
      expect(painted.map(([c]) => c)).toEqual(expect.arrayContaining(['blue', 'orange', 'green']));
    });

    it('draws one lane per channel in the split layout', () => {
      renderWaveform({ channelPeaks: [left, right], layout: 'split' });
      const canvas = screen.getByRole('slider');

      expect(canvas).toHaveAttribute('data-lanes', '2');
      expect(canvas).toHaveClass('audio-waveform-split');
      // Two 64px lanes and the gap between them.
      expect(canvas).toHaveAttribute('height', '134');
      expect(canvas.style.height).toBe('134px');
    });

    it('labels the left and right lanes', () => {
      const { container } = renderWaveform({ channelPeaks: [left, right], layout: 'split' });
      const labels = [...container.querySelectorAll('.audio-waveform-lane-label')];

      expect(labels.map((label) => label.textContent)).toEqual(['E', 'D']);
      expect(labels.map((label) => (label as HTMLElement).style.top)).toEqual(['0px', '70px']);
    });

    it('draws the mixed envelope in the combined layout', () => {
      renderWaveform({ channelPeaks: [left, right], layout: 'combined' });
      expect(screen.getByRole('slider')).toHaveAttribute('data-lanes', '1');
    });

    it('falls back to one lane for a mono recording', () => {
      renderWaveform({ channelPeaks: [left], layout: 'split' });
      expect(screen.getByRole('slider')).toHaveAttribute('data-lanes', '1');
    });

    it('seeks from either lane by horizontal position', () => {
      const { props } = renderWaveform({ channelPeaks: [left, right], layout: 'split' });
      fireEvent.pointerDown(screen.getByRole('slider'), { clientX: 200, pointerId: 1 });
      expect(props.onSeek).toHaveBeenCalledWith(25);
    });
  });

  describe('markers', () => {
    const markers = [
      { id: 1, time: 10, label: '0:10 · morada' },
      { id: 2, time: 60, label: '1:00' },
    ];

    it('draws each marker at its time and seeks to it when clicked', () => {
      const { props } = renderWaveform({ markers, duration: 100 });
      const marker = screen.getByRole('button', { name: '0:10 · morada' });
      expect(marker).toHaveStyle({ left: '10%' });
      fireEvent.click(marker);
      expect(props.onSeek).toHaveBeenCalledWith(10);
    });

    it('keeps the drawn canvas when the first marker is added', () => {
      const { rerender, props } = renderWaveform();
      const canvas = screen.getByRole('slider');
      rerender(<AudioWaveform {...props} markers={[{ id: 1, time: 10, label: '0:10' }]} />);
      // The same element: a new one would be blank until something redrew it.
      expect(screen.getByRole('slider')).toBe(canvas);
    });

    it('only draws the markers inside a zoomed view, placed within it', () => {
      renderWaveform({ markers, duration: 100, viewStart: 50, viewEnd: 75 });
      expect(screen.queryByRole('button', { name: '0:10 · morada' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: '1:00' })).toHaveStyle({ left: '40%' });
    });
  });
});
