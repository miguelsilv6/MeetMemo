import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import ProjectAudioList from './ProjectAudioList';
import type { ProjectAudio } from '../../types/projects';

const audio = (overrides: Partial<ProjectAudio>): ProjectAudio => ({
  uuid: 'a1',
  file_name: 'e153c371.wav',
  status: 'completed',
  workflow_state: 'completed',
  progress: 100,
  queue_position: null,
  error_message: null,
  language: null,
  created_at: '2026-11-26T15:00:00Z',
  ...overrides,
});

describe('ProjectAudioList call data', () => {
  it('shows who called whom, when and for how long, for an audio with call data', () => {
    render(
      <ProjectAudioList
        audios={[
          audio({
            call: {
              caller: '351912052349',
              callee: '+351915592482',
              start: '17-11-2026 20:31:50',
              duration_seconds: 58,
              target_product_number: '2414',
            },
          }),
          audio({ uuid: 'a2', file_name: 'other.wav', call: null }),
        ]}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    const [line] = screen.getAllByTestId('audio-call');
    expect(line).toHaveTextContent('912052349 → 915592482 · 17-11-2026 20:31:50 · 0:58');
    expect(screen.getAllByTestId('audio-call')).toHaveLength(1); // not for the other audio
    expect(screen.getAllByTestId('audio-product').map((el) => el.textContent)).toEqual([
      'Product no.: 2414',
      'Product no.: —',
    ]);
  });
});

describe('ProjectAudioList controls', () => {
  const call = (start: string) => ({
    caller: null,
    callee: null,
    start,
    duration_seconds: null,
    target_product_number: null,
  });

  it('groups audios by control, then by interception day, and moves them', () => {
    const onMove = vi.fn();
    render(
      <ProjectAudioList
        audios={[
          audio({
            uuid: 'a1',
            file_name: 'one.wav',
            control_uuid: 'c1',
            call: call('18-11-2026 09:00:00'),
          }),
          audio({
            uuid: 'a2',
            file_name: 'two.wav',
            control_uuid: 'c1',
            call: call('17-11-2026 20:31:50'),
          }),
          audio({ uuid: 'a3', file_name: 'three.wav', control_uuid: null }),
          audio({ uuid: 'a4', file_name: 'four.wav', control_uuid: 'c2' }),
        ]}
        controls={[
          { uuid: 'c1', name: 'Alvo A', created_at: '2026-11-01T00:00:00Z' },
          { uuid: 'c2', name: 'Alvo B', created_at: '2026-11-02T00:00:00Z' },
          { uuid: 'c3', name: 'Vazio', created_at: '2026-11-03T00:00:00Z' },
        ]}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
        onMove={onMove}
      />
    );

    const groups = screen.getAllByTestId('audio-group');
    // An empty control shows no group; audios without a control come last.
    expect(groups.map((g) => g.querySelector('h6')?.firstChild?.textContent?.trim())).toEqual([
      'Alvo A',
      'Alvo B',
      'No control',
    ]);
    expect(groups[0]).toHaveTextContent(
      /Intercepted on 17-11-2026.*two\.wav.*Intercepted on 18-11-2026.*one\.wav/
    );
    expect(within(groups[2]).getByText('No interception date')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Control of three.wav'), { target: { value: 'c2' } });
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'a3' }), 'c2');
    fireEvent.change(screen.getByLabelText('Control of one.wav'), { target: { value: '' } });
    expect(onMove).toHaveBeenLastCalledWith(expect.objectContaining({ uuid: 'a1' }), null);
  });
});
