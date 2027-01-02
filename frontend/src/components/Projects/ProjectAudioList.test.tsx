import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
              target_name: 'Arlindo',
              caller_name: 'Carla',
              callee_name: null,
            },
          }),
          audio({ uuid: 'a2', file_name: 'other.wav', call: null }),
        ]}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    expect(screen.getAllByTestId('audio-call').map((el) => el.textContent)).toEqual([
      'Chamada: 17-11-2026 20:31:50',
      'Chamada: —',
    ]);
    expect(screen.getAllByTestId('audio-duration')[0]).toHaveTextContent('Duração: 0:58');
    expect(screen.getAllByTestId('audio-caller')[0]).toHaveTextContent('912052349Carla');
    expect(screen.getAllByTestId('audio-callee')[0]).toHaveTextContent('915592482');
    expect(screen.getByTestId('audio-target')).toHaveAttribute('title', 'Alvo: Arlindo');
    expect(screen.getAllByTestId('audio-product').map((el) => el.textContent)).toEqual([
      'Nº de produto: 2414',
      'Nº de produto: —',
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

  it('shows a section per control, by interception day, and moves dragged audios', async () => {
    const onMove = vi.fn().mockResolvedValue(undefined);
    const onEditControl = vi.fn();
    const controls = [
      { uuid: 'c1', name: 'Alvo A', created_at: '2026-11-01T00:00:00Z' },
      { uuid: 'c2', name: 'Alvo B', created_at: '2026-11-02T00:00:00Z' },
      { uuid: 'c3', name: 'Vazio', created_at: '2026-11-03T00:00:00Z' },
    ];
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
        controls={controls}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
        onMove={onMove}
        onEditControl={onEditControl}
      />
    );

    const groups = screen.getAllByTestId('audio-group');
    // Every control is a section, even an empty one; audios without a control come last.
    expect(groups.map((g) => g.querySelector('h6')?.firstChild?.textContent?.trim())).toEqual([
      'Alvo A',
      'Alvo B',
      'Vazio',
      'Sem controlo',
    ]);
    // In the order chosen, with no separator by day.
    expect(groups[0]).toHaveTextContent(/one\.wav.*two\.wav/);
    expect(screen.queryByText(/Intercetado em|Sem data/)).toBeNull();
    expect(within(groups[2]).getByText('Este controlo ainda não tem áudios.')).toBeInTheDocument();

    // Nothing moves until moving is switched on.
    expect(screen.getByText('three.wav').closest('li')).toHaveAttribute('draggable', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Organizar áudios e controlos' }));
    expect(within(groups[2]).getByText(/Arrasta para aqui/)).toBeInTheDocument();

    // Dragging an audio onto a section moves it there; onto its own section, nothing.
    const store: Record<string, string> = {};
    const dataTransfer = {
      setData: (k: string, v: string) => (store[k] = v),
      getData: (k: string) => store[k],
      get types() {
        return Object.keys(store);
      },
      effectAllowed: '',
      dropEffect: '',
    };
    const row = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
    fireEvent.dragStart(row('three.wav'), { dataTransfer });
    fireEvent.dragOver(groups[2], { dataTransfer });
    expect(groups[2]).toHaveClass('drop-target');
    fireEvent.drop(groups[2], { dataTransfer });
    expect(onMove).toHaveBeenCalledWith([expect.objectContaining({ uuid: 'a3' })], 'c3');
    await act(async () => {});
    fireEvent.dragStart(row('one.wav'), { dataTransfer });
    fireEvent.drop(groups[3], { dataTransfer });
    expect(onMove).toHaveBeenLastCalledWith([expect.objectContaining({ uuid: 'a1' })], null);
    await act(async () => {});
    fireEvent.dragStart(row('four.wav'), { dataTransfer });
    fireEvent.drop(groups[1], { dataTransfer });
    expect(onMove).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByLabelText('Editar o controlo Alvo B'));
    expect(onEditControl).toHaveBeenCalledWith(controls[1]);
  });
});

describe('ProjectAudioList organizing', () => {
  const controls = [
    { uuid: 'c1', name: 'Alvo A', created_at: '2026-11-01T00:00:00Z' },
    { uuid: 'c2', name: 'Alvo B', created_at: '2026-11-02T00:00:00Z' },
  ];
  const renderList = (audios: ProjectAudio[]) => {
    const onMove = vi.fn().mockResolvedValue(undefined);
    render(
      <ProjectAudioList
        audios={audios}
        controls={controls}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
        onMove={onMove}
      />
    );
    return onMove;
  };

  it('moves the selected audios to the control chosen, except those hidden or already in it', async () => {
    const onMove = renderList([
      audio({ uuid: 'a1', file_name: 'one.wav', control_uuid: 'c1' }),
      audio({ uuid: 'a2', file_name: 'two.wav', control_uuid: null }),
      audio({ uuid: 'a3', file_name: 'three.wav', control_uuid: null }),
      audio({ uuid: 'a4', file_name: 'other.wav', control_uuid: null }),
    ]);
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Organizar áudios e controlos' }));
    // Nothing is deleted by mistake while organizing.
    expect(screen.queryByRole('button', { name: /^Eliminar/ })).toBeNull();
    expect(screen.queryByLabelText('Mover para')).toBeNull();

    fireEvent.click(screen.getByLabelText('Selecionar todos os áudios de Sem controlo'));
    fireEvent.click(screen.getByLabelText('Selecionar one.wav'));
    expect(screen.getByText('4 áudios selecionados')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Selecionar three.wav'));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'one' } });
    expect(screen.getByText('1 áudio selecionado')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '' } });

    expect(screen.getByRole('button', { name: 'Mover' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Mover para'), { target: { value: 'c1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mover' }));
    await waitFor(() => expect(screen.queryByLabelText('Mover para')).toBeNull());
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove.mock.calls[0][0].map((a: ProjectAudio) => a.uuid)).toEqual(['a2', 'a4']);
    expect(onMove.mock.calls[0][1]).toBe('c1');

    fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('shows the controls of an inquiry still without audios', () => {
    renderList([]);
    expect(screen.getAllByText('Este controlo ainda não tem áudios.')).toHaveLength(2);
    expect(screen.queryByText('Sem controlo')).toBeNull();
  });
});

describe('ProjectAudioList control order and closing', () => {
  const controls = ['A', 'B', 'C'].map((name) => ({
    uuid: name.toLowerCase(),
    name,
    created_at: '2026-11-01T00:00:00Z',
  }));
  const renderList = (onReorderControls = vi.fn()) => {
    const view = render(
      <ProjectAudioList
        audios={[
          audio({ uuid: 'a1', file_name: 'one.wav', control_uuid: 'a' }),
          audio({ uuid: 'a2', file_name: 'two.wav', control_uuid: 'b' }),
        ]}
        controls={controls}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
        onMove={vi.fn()}
        onReorderControls={onReorderControls}
      />
    );
    return { ...view, onReorderControls };
  };

  it('moves a control with its arrows or by dragging its title', () => {
    const { onReorderControls } = renderList();
    expect(screen.queryByLabelText('Mover o controlo A para baixo')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Organizar áudios e controlos' }));
    expect(screen.getByLabelText('Mover o controlo A para cima')).toBeDisabled();
    expect(screen.getByLabelText('Mover o controlo C para baixo')).toBeDisabled();
    fireEvent.click(screen.getByLabelText('Mover o controlo A para baixo'));
    expect(onReorderControls).toHaveBeenLastCalledWith(['b', 'a', 'c']);

    const drag = (from: number, to: number) => {
      const store: Record<string, string> = {};
      const dataTransfer = {
        setData: (k: string, v: string) => (store[k] = v),
        getData: (k: string) => store[k] ?? '',
        get types() {
          return Object.keys(store);
        },
      };
      const groups = screen.getAllByTestId('audio-group');
      fireEvent.dragStart(groups[from].querySelector('.project-audio-group') as Element, {
        dataTransfer,
      });
      fireEvent.dragOver(groups[to], { dataTransfer });
      fireEvent.drop(groups[to], { dataTransfer });
    };
    drag(2, 0);
    expect(onReorderControls).toHaveBeenLastCalledWith(['c', 'a', 'b']);
    drag(0, 3); // onto "no control": the last
    expect(onReorderControls).toHaveBeenLastCalledWith(['b', 'c', 'a']);
    drag(1, 1);
    expect(onReorderControls).toHaveBeenCalledTimes(3);
  });

  it('groups the audios of a control by target', () => {
    const call = (target: string | null, target_name: string | null = null) => ({
      caller: null,
      callee: null,
      start: '17-11-2026 20:31:50',
      duration_seconds: null,
      target,
      target_name,
    });
    const props = { onOpen: vi.fn(), onRetry: vi.fn(), onDelete: vi.fn() };
    const inControl = { control_uuid: 'a' };
    render(
      <ProjectAudioList
        {...props}
        audios={[
          audio({ uuid: '1', file_name: '1.wav', ...inControl, call: null }),
          audio({ uuid: '2', file_name: '2.wav', ...inControl, call: call('351915000000') }),
          audio({ uuid: '3', file_name: '3.wav', ...inControl, call: call('912000000', 'Rui') }),
          audio({ uuid: '4', file_name: '4.wav', ...inControl, call: call('915000000') }),
          audio({ uuid: '5', file_name: '5.wav', control_uuid: 'b', call: null }),
        ]}
        controls={controls}
      />
    );
    const groups = screen.getAllByTestId('audio-target-group');
    expect(groups.map((g) => g.firstElementChild?.textContent)).toEqual([
      'Alvo 912000000 · Rui (1)',
      'Alvo 915000000 (2)',
      'Sem alvo (1)',
    ]);
    // With and without 351, the same target.
    expect(groups[1]).toHaveTextContent(/2\.wav.*4\.wav/);
    // A control without any target has no such separator.
    expect(screen.getByText('5.wav')).toBeInTheDocument();
  });

  it('closes a control, hiding its audios, and remembers it', () => {
    localStorage.clear();
    const { unmount } = renderList();
    fireEvent.click(screen.getByRole('button', { name: 'A' }));
    expect(screen.queryByText('one.wav')).not.toBeInTheDocument();
    expect(screen.getByText('two.wav')).toBeInTheDocument();
    unmount();

    renderList();
    const title = screen.getByRole('button', { name: 'A' });
    expect(title).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(title);
    expect(screen.getByText('one.wav')).toBeInTheDocument();
  });
});

describe('ProjectAudioList states', () => {
  it('shows one state per audio and filters by it', () => {
    render(
      <ProjectAudioList
        audios={[
          audio({ uuid: 'a1', file_name: 'transcrita.wav' }),
          audio({ uuid: 'a2', file_name: 'concluida.wav', concluded_at: '2026-12-01T10:00:00Z' }),
          audio({ uuid: 'a3', file_name: 'erro.wav', status: 'error' }),
        ]}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getAllByTestId('audio-state').map((el) => el.textContent)).toEqual([
      'Transcrita',
      'Concluída',
      'Erro',
    ]);

    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'concluded' } });
    expect(screen.getByText('concluida.wav')).toBeInTheDocument();
    expect(screen.queryByText('transcrita.wav')).not.toBeInTheDocument();
    expect(screen.queryByText('erro.wav')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'completed' } });
    expect(screen.getByText('transcrita.wav')).toBeInTheDocument();
    expect(screen.queryByText('concluida.wav')).not.toBeInTheDocument();
  });
});

describe('ProjectAudioList targets', () => {
  it('filters by each saved target, until it is removed', () => {
    const call = (target_name: string | null) => ({
      call: { caller: null, callee: null, start: null, duration_seconds: null, target_name },
    });
    const list = (names: string[]) => (
      <ProjectAudioList
        audios={[
          audio({ uuid: 'a1', file_name: 'um.wav', ...call('Arlindo') }),
          audio({ uuid: 'a2', file_name: 'dois.wav', ...call('Bruno') }),
          audio({ uuid: 'a3', file_name: 'tres.wav', ...call(null) }),
        ]}
        targets={names.map((name) => ({ name, numbers: ['912000000'] }))}
        onOpen={vi.fn()}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    const { rerender } = render(list(['Arlindo', 'Bruno']));
    const filter = screen.getByLabelText('Alvo');
    expect(
      within(filter)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Todos', 'Arlindo (1)', 'Bruno (1)']);
    fireEvent.change(filter, { target: { value: 'Bruno' } });
    expect(screen.getAllByText(/\.wav$/).map((el) => el.textContent)).toEqual(['dois.wav']);

    rerender(list(['Arlindo']));
    expect(screen.getAllByText(/\.wav$/)).toHaveLength(3);
  });
});

describe('ProjectAudioList AI summary', () => {
  it('marks an audio with an AI summary and opens it from the button', () => {
    const onOpen = vi.fn();
    const onOpenSummary = vi.fn();
    render(
      <ProjectAudioList
        audios={[
          audio({ uuid: 'a1', file_name: 'com-resumo.wav', has_summary: true }),
          audio({ uuid: 'a2', file_name: 'sem-resumo.wav', has_summary: false }),
        ]}
        onOpen={onOpen}
        onOpenSummary={onOpenSummary}
        onRetry={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(screen.getAllByTestId('audio-ai')).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Tem resumo com IA' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ver resumo com IA' }));
    expect(onOpenSummary).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'a1' }));
    // The audio without a summary keeps "Abrir transcrição".
    expect(screen.getAllByRole('button', { name: 'Abrir transcrição' })).toHaveLength(1);
  });
});
