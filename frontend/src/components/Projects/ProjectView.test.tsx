import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act, cleanup } from '@testing-library/react';
import ProjectView, { PROJECT_POLL_MS } from './ProjectView';
import * as projectsApi from '../../services/projectsApi';
import * as adminApi from '../../services/adminApi';
import type { ProjectAudio, ProjectDetail } from '../../types/projects';
import { formatDateTime } from '../../utils/projectDates';

vi.mock('../../services/api', () => ({
  getPublicConfig: vi.fn().mockResolvedValue({ default_language: null, max_upload_mb: 1 }),
}));

vi.mock('../../services/adminApi', () => ({ extendProjectExpiry: vi.fn() }));

vi.mock('../../services/projectsApi', () => ({
  getProject: vi.fn(),
  projectExportUrl: (uuid: string) => `/export/${uuid}`,
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  uploadProjectAudios: vi.fn(),
  retryProjectAudio: vi.fn(),
  deleteProjectAudio: vi.fn(),
  setProjectNeverExpires: vi.fn(),
  setProjectTargets: vi.fn(),
  setProjectContacts: vi.fn(),
  setProjectMembers: vi.fn(),
  setProjectAudioControl: vi.fn(),
  listProjects: vi.fn(),
  moveProjectAudio: vi.fn(),
  getProjectSummaries: vi
    .fn()
    .mockResolvedValue({ total: 0, summarized: 0, pending: 0, failed: 0 }),
}));

function audio(uuid: string, status: ProjectAudio['status'], extra = {}): ProjectAudio {
  return {
    uuid,
    file_name: `${uuid}.wav`,
    status,
    workflow_state: status === 'completed' ? 'completed' : 'uploaded',
    progress: status === 'completed' ? 100 : 0,
    queue_position: null,
    error_message: null,
    language: null,
    created_at: '2026-09-27T10:00:00Z',
    ...extra,
  };
}

function project(audios: ProjectAudio[]): ProjectDetail {
  return {
    uuid: 'p1',
    name: 'Inquiry 12',
    reference: '1/26',
    description: 'Calls seized on 26/09',
    created_at: '2026-09-27T10:00:00Z',
    expires_at: new Date(Date.now() + 7 * 24 * 3600 * 1000 - 60_000).toISOString(),
    audios,
  };
}

function renderView(overrides = {}) {
  const props = { projectUuid: 'p1', onBack: vi.fn(), onOpenAudio: vi.fn(), ...overrides };
  render(<ProjectView {...props} />);
  return props;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ProjectView', () => {
  it('offers the export only when no audio is being processed', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([audio('done', 'completed')]));
    renderView();
    expect(await screen.findByRole('link', { name: 'Exportar inquérito' })).toHaveAttribute(
      'href',
      '/export/p1'
    );
    cleanup();

    vi.mocked(projectsApi.getProject).mockResolvedValue(project([audio('waiting', 'queued')]));
    renderView();
    await screen.findByText('Inquiry 12');
    expect(screen.queryByRole('link', { name: 'Exportar inquérito' })).not.toBeInTheDocument();
  });

  it('shows the details, the automatic deletion date and each audio status', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(
      project([
        audio('done', 'completed'),
        audio('running', 'processing', { progress: 45 }),
        audio('waiting', 'queued', {
          queue_position: 2,
          eta_seconds: 12 * 60,
          eta_at: new Date(Date.now() + 12 * 60_000).toISOString(),
        }),
        audio('broken', 'error', { error_message: 'Transcription failed: bad file' }),
      ])
    );
    renderView();

    expect(await screen.findByText('Inquiry 12')).toBeInTheDocument();
    expect(screen.getByText('1/26', { selector: 'dd' })).toBeInTheDocument();
    expect(screen.getByText('Calls seized on 26/09')).toBeInTheDocument();
    expect(
      screen.getByText(/serão eliminados automaticamente em .* \(daqui a 7 dias\)/)
    ).toBeInTheDocument();
    expect(screen.getByText('4 áudios')).toBeInTheDocument();

    const row = (name: string) =>
      screen.getByText(`${name}.wav`).closest('[data-status]') as HTMLElement;
    expect(within(row('done')).getByText('Transcrita')).toBeInTheDocument();
    expect(within(row('running')).getByText('A processar · 45%')).toBeInTheDocument();
    expect(within(row('waiting')).getByText('Em fila (n.º 2)')).toBeInTheDocument();
    // Waiting and processing audios say how long they still take; done ones do not.
    expect(within(row('waiting')).getByTestId('eta')).toHaveTextContent(/Faltam cerca de 12 min/);
    expect(within(row('running')).getByTestId('eta')).toHaveTextContent(
      'A calcular o tempo restante…'
    );
    expect(within(row('done')).queryByTestId('eta')).not.toBeInTheDocument();
    expect(within(row('broken')).getByText('Transcription failed: bad file')).toBeInTheDocument();
  });

  it('shows when each audio was imported and the language detected in it', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(
      project([
        audio('unsure', 'completed', { detected_language: 'en', language_probability: 0.42 }),
        audio('sure', 'completed', { detected_language: 'pt', language_probability: 0.97 }),
        audio('chosen', 'completed', { detected_language: 'es', language_probability: null }),
        audio('waiting', 'queued', { queue_position: 1 }),
      ])
    );
    renderView();
    await screen.findByText('Inquiry 12');

    expect(
      screen.getByText('Importado em', { selector: '.project-audio-header *' })
    ).toBeInTheDocument();
    const row = (name: string) =>
      screen.getByText(`${name}.wav`).closest('[data-status]') as HTMLElement;
    expect(row('unsure').querySelector('.project-audio-date')).toHaveTextContent(
      formatDateTime('2026-09-27T10:00:00Z', 'pt')
    );
    const language = (name: string) => within(row(name)).getByTestId('audio-language');
    expect(language('unsure')).toHaveTextContent('Inglês');
    expect(within(language('unsure')).getByText('42%')).toHaveClass('bg-danger');
    expect(within(language('sure')).getByText('97%')).toHaveClass('bg-success');
    // A language chosen rather than detected has no confidence to show.
    expect(language('chosen')).toHaveTextContent('Espanhol');
    expect(language('chosen')).not.toHaveTextContent('%');
    expect(language('waiting')).toHaveTextContent('—');
  });

  it('lists the audios in import order and can show the newest first', async () => {
    localStorage.clear();
    vi.mocked(projectsApi.getProject).mockResolvedValue(
      project([
        audio('first', 'completed', { created_at: '2026-09-27T10:00:00Z' }),
        audio('second', 'completed', { created_at: '2026-09-27T11:00:00Z' }),
        audio('third', 'completed', { created_at: '2026-09-27T12:00:00Z' }),
      ])
    );
    renderView();
    await screen.findByText('Inquiry 12');
    const names = () =>
      [...document.querySelectorAll('.project-audio-item[data-status] .project-audio-name')].map(
        (element) => element.textContent
      );

    expect(names()).toEqual(['first.wav', 'second.wav', 'third.wav']);
    fireEvent.change(screen.getByLabelText('Ordenar:'), { target: { value: 'imported-desc' } });
    expect(names()).toEqual(['third.wav', 'second.wav', 'first.wav']);
    expect(localStorage.getItem('meetmemo-project-audios-sort')).toBe('imported-desc');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SECOND' } });
    expect(names()).toEqual(['second.wav']);
    localStorage.clear();
  });

  it('refreshes while audios are waiting and stops once all are done', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(projectsApi.getProject)
      .mockResolvedValueOnce(project([audio('a', 'queued', { queue_position: 1 })]))
      .mockResolvedValueOnce(project([audio('a', 'processing', { progress: 50 })]))
      .mockResolvedValue(project([audio('a', 'completed')]));
    renderView();

    expect(await screen.findByText('Em fila (n.º 1)')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROJECT_POLL_MS);
    });
    expect(await screen.findByText('A processar · 50%')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROJECT_POLL_MS);
    });
    expect(await screen.findByText('Transcrita')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROJECT_POLL_MS * 3);
    });
    expect(projectsApi.getProject).toHaveBeenCalledTimes(3);
  });

  it('refreshes the token balance when an audio fails (its token comes back)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.mocked(projectsApi.getProject)
      .mockResolvedValueOnce(project([audio('a', 'processing', { progress: 10 })]))
      .mockResolvedValue(project([audio('a', 'error', { error_message: 'boom' })]));
    const onBalanceChange = vi.fn();
    renderView({ onBalanceChange });

    expect(await screen.findByText('A processar · 10%')).toBeInTheDocument();
    expect(onBalanceChange).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(PROJECT_POLL_MS);
    });
    expect(await screen.findByText('boom')).toBeInTheDocument();
    expect(onBalanceChange).toHaveBeenCalledTimes(1);
  });

  it('uploads several files one by one and reports each result', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    vi.mocked(projectsApi.uploadProjectAudios)
      .mockResolvedValueOnce([{ file_name: 'one.wav', status: 'queued', uuid: 'j1' }])
      .mockResolvedValueOnce([
        { file_name: 'two.mp3', status: 'duplicate', uuid: 'j1', detail: 'one.wav' },
      ]);
    renderView();
    await screen.findByText('Ainda não há áudios neste inquérito.');

    const files = [
      new File(['1'], 'one.wav', { type: 'audio/wav' }),
      new File(['2'], 'two.mp3', { type: 'audio/mpeg' }),
      new File(['n'], 'notes.txt', { type: 'text/plain' }),
    ];
    fireEvent.change(screen.getByLabelText('Escolhe um ou mais ficheiros'), { target: { files } });

    expect(await screen.findByText(/formato não suportado/)).toBeInTheDocument();
    expect(screen.getByText(/em fila para processamento/)).toBeInTheDocument();
    expect(
      screen.getByText(/já existe neste inquérito \(como one\.wav\), ignorado/)
    ).toBeInTheDocument();
    expect(projectsApi.uploadProjectAudios).toHaveBeenCalledTimes(2);
    expect(vi.mocked(projectsApi.uploadProjectAudios).mock.calls[0][1]).toEqual([files[0]]);
    // The list is refreshed after each stored file.
    expect(projectsApi.getProject).toHaveBeenCalledTimes(3);
  });

  it('skips files over the upload limit without sending them', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    renderView();
    expect(await screen.findByText(/\(máx\. 1 MB\)/)).toBeInTheDocument();

    const big = new File(['x'], 'long.wav', { type: 'audio/wav' });
    Object.defineProperty(big, 'size', { value: 2 * 1024 * 1024 });
    fireEvent.change(screen.getByLabelText('Escolhe um ou mais ficheiros'), {
      target: { files: [big] },
    });

    expect(await screen.findByText(/excede o limite de 1 MB por ficheiro/)).toBeInTheDocument();
    expect(projectsApi.uploadProjectAudios).not.toHaveBeenCalled();
  });

  it('blocks uploads without tokens and stops sending once they run out', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    vi.mocked(projectsApi.uploadProjectAudios)
      .mockResolvedValueOnce([{ file_name: 'one.wav', status: 'queued', uuid: 'j1' }])
      .mockResolvedValueOnce([{ file_name: 'two.wav', status: 'no_tokens' }]);
    const onBalanceChange = vi.fn();
    renderView({ tokenBalance: 2, onBalanceChange });
    await screen.findByText('Ainda não há áudios neste inquérito.');

    const files = ['one.wav', 'two.wav', 'three.wav'].map(
      (name) => new File(['x'], name, { type: 'audio/wav' })
    );
    fireEvent.change(screen.getByLabelText('Escolhe um ou mais ficheiros'), { target: { files } });

    expect(
      await screen.findAllByText(/não foi carregado: não tens tokens disponíveis/)
    ).toHaveLength(2);
    // The third file was never sent: the second showed the tokens had run out.
    expect(projectsApi.uploadProjectAudios).toHaveBeenCalledTimes(2);
    expect(onBalanceChange).toHaveBeenCalled();
  });

  it('explains that uploading needs tokens when the balance is zero', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    renderView({ tokenBalance: 0 });
    expect(await screen.findByText(/Não tens tokens disponíveis/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Escolhe um ou mais ficheiros/i })).toHaveAttribute(
      'aria-disabled',
      'true'
    );
  });

  it('opens completed audios and retries failed ones', async () => {
    const done = audio('done', 'completed');
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([done, audio('broken', 'error')]));
    vi.mocked(projectsApi.retryProjectAudio).mockResolvedValue(undefined);
    const props = renderView();
    await screen.findByText('Inquiry 12');

    fireEvent.click(screen.getByRole('button', { name: /Abrir transcrição/i }));
    expect(props.onOpenAudio).toHaveBeenCalledWith(expect.objectContaining({ uuid: 'p1' }), done);

    fireEvent.click(screen.getByRole('button', { name: /tentar novamente/i }));
    await waitFor(() => expect(projectsApi.retryProjectAudio).toHaveBeenCalledWith('p1', 'broken'));
  });

  it('deletes an audio or the whole project only after confirmation', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([audio('a', 'completed')]));
    vi.mocked(projectsApi.deleteProjectAudio).mockResolvedValue(undefined);
    vi.mocked(projectsApi.deleteProject).mockResolvedValue(undefined);
    const props = renderView();
    await screen.findByText('Inquiry 12');

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar a.wav' }));
    expect(screen.getByText(/Eliminar «a\.wav» deste inquérito/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(projectsApi.deleteProjectAudio).toHaveBeenCalledWith('p1', 'a'));

    fireEvent.click(screen.getByRole('button', { name: /Eliminar inquérito/i }));
    expect(
      await screen.findByText(/Eliminar o inquérito «Inquiry 12» e o seu áudio/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
    expect(projectsApi.deleteProject).toHaveBeenCalledWith('p1');
  });

  it('sets "never expires" in the project edit form, saved with the details', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    vi.mocked(projectsApi.updateProject).mockResolvedValue(undefined as never);
    vi.mocked(projectsApi.setProjectNeverExpires).mockResolvedValue({
      expires_at: '9999-12-31T23:59:59Z',
    } as never);
    renderView({ canSkipExpiry: true });
    await screen.findByText('Inquiry 12');

    // Only inside "Editar", not next to the expiry notice.
    expect(screen.queryByRole('checkbox', { name: /Não expira/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Editar dados' }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Não expira/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Guardar/ }));

    await waitFor(() =>
      expect(projectsApi.setProjectNeverExpires).toHaveBeenCalledWith('p1', true)
    );
    expect(projectsApi.updateProject).toHaveBeenCalled();
  });

  it('shares the project with one user at a time, and takes the access away', async () => {
    const shared = (...names: string[]) => names.map((n) => ({ uuid: n, username: n }));
    const now = (...names: string[]) =>
      vi
        .mocked(projectsApi.getProject)
        .mockResolvedValue({ ...project([]), can_manage: true, members: shared(...names) });
    now('rui');
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Partilhar' }));
    const input = screen.getByLabelText('Adicionar utilizador');
    const add = (name: string) => {
      fireEvent.change(input, { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Adicionar' }));
    };

    add('Rui');
    expect(screen.getByText('«Rui» já tem acesso.')).toBeInTheDocument();
    expect(projectsApi.setProjectMembers).not.toHaveBeenCalled();

    vi.mocked(projectsApi.setProjectMembers).mockRejectedValueOnce(
      Object.assign(new Error('There is no user'), { status: 422 })
    );
    add('ninguem');
    expect(await screen.findByText(/Não existe nenhum utilizador «ninguem»/)).toBeInTheDocument();
    expect(input).toHaveValue('ninguem');

    // The owner is left out by the server.
    vi.mocked(projectsApi.setProjectMembers).mockResolvedValueOnce(shared('rui'));
    add('dono');
    expect(await screen.findByText(/«dono» é o dono do inquérito/)).toBeInTheDocument();

    // Someone else was given access meanwhile: kept.
    now('rui', 'ana');
    vi.mocked(projectsApi.setProjectMembers).mockResolvedValueOnce(shared('ana', 'eva', 'rui'));
    add(' eva ');
    await waitFor(() => expect(input).toHaveValue(''));
    expect(projectsApi.setProjectMembers).toHaveBeenLastCalledWith('p1', ['rui', 'ana', 'eva']);

    vi.mocked(projectsApi.setProjectMembers).mockResolvedValueOnce(shared('ana'));
    fireEvent.click(screen.getByRole('button', { name: 'Retirar o acesso a rui' }));
    await waitFor(() =>
      expect(projectsApi.setProjectMembers).toHaveBeenLastCalledWith('p1', ['ana'])
    );
  });

  it('moves the selected audios to a control', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue({
      ...project([audio('one', 'completed'), audio('two', 'completed')]),
      controls: [{ uuid: 'c1', name: 'Alvo A', created_at: '2026-09-27T10:00:00Z' }],
    });
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'Organizar áudios e controlos' }));
    fireEvent.click(screen.getByLabelText('Selecionar todos os áudios de Sem controlo'));
    fireEvent.change(screen.getByLabelText('Mover para'), { target: { value: 'c1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mover' }));
    await waitFor(() =>
      expect(vi.mocked(projectsApi.setProjectAudioControl).mock.calls).toEqual([
        ['p1', 'one', 'c1'],
        ['p1', 'two', 'c1'],
      ])
    );
    await waitFor(() => expect(screen.queryByLabelText('Mover para')).toBeNull());
  });

  it('lets a user it is shared with work on it, but not delete it or share it', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue({ ...project([]), can_manage: false });
    renderView();
    await screen.findByText('Inquiry 12');
    expect(screen.queryByRole('button', { name: /Eliminar inquérito/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Editar dados' }));
    expect(screen.queryByRole('button', { name: 'Partilhar' })).toBeNull();
  });

  it('lets the administrator move a processed audio to another project', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(
      project([audio('done', 'completed'), audio('waiting', 'queued')])
    );
    vi.mocked(projectsApi.listProjects).mockResolvedValue({
      projects: [
        { ...project([]), audio_count: 0, completed_count: 0, error_count: 0 },
        {
          ...project([]),
          uuid: 'p2',
          name: 'Inquiry 13',
          owner: 'eva',
          audio_count: 0,
          completed_count: 0,
          error_count: 0,
        },
      ],
      retention_days: 7,
    });
    vi.mocked(projectsApi.moveProjectAudio).mockResolvedValue(undefined);
    renderView({ canTransfer: true });
    await screen.findByText('done.wav');
    // Only once moving is switched on.
    expect(screen.queryByRole('button', { name: /para outro inquérito/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Organizar áudios e controlos' }));
    // Not an audio still waiting to be processed.
    expect(
      screen.queryByRole('button', { name: 'Mover waiting.wav para outro inquérito' })
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Mover done.wav para outro inquérito' }));

    const select = await screen.findByLabelText('Inquérito de destino');
    // Not the project it is in.
    await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(2));
    expect(within(select).getByRole('option', { name: 'Inquiry 13 (eva)' })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'p2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mover' }));
    // Asked to be confirmed first.
    expect(projectsApi.moveProjectAudio).not.toHaveBeenCalled();
    expect(
      screen.getByText('Confirmas que queres mover «done.wav» de «Inquiry 12» para «Inquiry 13»?')
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, mover' }));
    await waitFor(() =>
      expect(projectsApi.moveProjectAudio).toHaveBeenCalledWith('p1', 'done', 'p2')
    );
  });

  it('shows no move button to users', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([audio('done', 'completed')]));
    renderView();
    await screen.findByText('done.wav');
    expect(screen.queryByRole('button', { name: /para outro inquérito/ })).toBeNull();
  });

  it('edits the NUIPC, the NAI and the operator for the Word export', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    vi.mocked(projectsApi.updateProject).mockResolvedValue(undefined as never);
    renderView();
    await screen.findByText('Inquiry 12');

    fireEvent.click(screen.getByRole('button', { name: 'Editar dados' }));
    fireEvent.change(screen.getByLabelText('NUIPC'), { target: { value: '2/26' } });
    fireEvent.change(screen.getByLabelText('NAI'), { target: { value: ' 7/26 ' } });
    fireEvent.change(screen.getByLabelText('Operadora'), { target: { value: 'MEO' } });
    fireEvent.click(screen.getByRole('button', { name: /^Guardar/ }));

    await waitFor(() =>
      expect(projectsApi.updateProject).toHaveBeenCalledWith(
        'p1',
        expect.objectContaining({ reference: '2/26', nai: '7/26', operator: 'MEO' })
      )
    );
  });

  it('adds, edits and removes targets, each saved on its own', async () => {
    const arlindo = { name: 'Arlindo', numbers: ['912000000'] };
    vi.mocked(projectsApi.getProject).mockResolvedValue({ ...project([]), targets: [arlindo] });
    vi.mocked(projectsApi.setProjectTargets).mockResolvedValue([]);
    renderView();
    const panel = await screen.findByTestId('project-targets');
    expect(panel).toHaveTextContent('Arlindo912000000');
    const button = (name: string | RegExp) => within(panel).getByRole('button', { name });
    const field = (name: string) => within(panel).getByRole('textbox', { name });

    fireEvent.click(button('Editar Arlindo'));
    fireEvent.change(field('Números de telefone'), { target: { value: '913000000' } });
    fireEvent.click(button(/^Guardar/));
    await waitFor(() =>
      expect(projectsApi.setProjectTargets).toHaveBeenLastCalledWith('p1', [
        { name: 'Arlindo', numbers: ['912000000', '913000000'] },
      ])
    );
    await waitFor(() => expect(within(panel).queryByRole('textbox')).toBeNull());

    fireEvent.click(button('Adicionar alvo'));
    fireEvent.change(field('Nome'), { target: { value: ' Bruno ' } });
    fireEvent.change(field('Números de telefone'), { target: { value: '914000000, 915000000' } });
    fireEvent.click(button(/^Guardar/));
    await waitFor(() =>
      expect(projectsApi.setProjectTargets).toHaveBeenLastCalledWith('p1', [
        arlindo,
        { name: 'Bruno', numbers: ['914000000', '915000000'] },
      ])
    );
    await waitFor(() => expect(within(panel).queryByRole('textbox')).toBeNull());

    // Removed only once confirmed; not saved: it says why, and stays.
    vi.mocked(projectsApi.setProjectTargets).mockClear();
    fireEvent.click(button('Remover Arlindo'));
    expect(projectsApi.setProjectTargets).not.toHaveBeenCalled();
    vi.mocked(projectsApi.setProjectTargets).mockRejectedValueOnce(new Error('sem ligação'));
    fireEvent.click(button('Remover'));
    expect(await within(panel).findByText('sem ligação')).toBeInTheDocument();
    fireEvent.click(button('Remover'));
    await waitFor(() => expect(projectsApi.setProjectTargets).toHaveBeenLastCalledWith('p1', []));
    await waitFor(() => expect(button('Remover Arlindo')).toBeInTheDocument());
  });

  it('names a target of the calls only in the targets panel', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue({
      ...project([
        audio('one', 'completed', {
          control_uuid: 'c1',
          call: {
            caller: '913000000',
            callee: '914000000',
            start: null,
            duration_seconds: null,
            target: '351913000000',
          },
        }),
      ]),
      controls: [{ uuid: 'c1', name: 'Controlo', created_at: '2026-09-27T10:00:00Z' }],
      targets: [{ name: 'Arlindo', numbers: ['912000000'] }],
    });
    vi.mocked(projectsApi.setProjectTargets).mockResolvedValue([]);
    renderView();
    const panel = within(await screen.findByTestId('project-targets'));
    // Suggested with the targets, not with the people of the calls too.
    const suggested = (scope: typeof panel) =>
      scope.getAllByRole('button', { name: /Dar um nome/ }).map((b) => b.textContent);
    expect(suggested(panel)).toEqual(['913000000 · 1 chamada']);
    expect(suggested(within(screen.getByTestId('project-contacts')))).toEqual([
      '914000000 · 1 chamada',
    ]);
    // The separator of its audios only shows it.
    const separator = screen.getByText(/Alvo 913000000/).closest('div') as HTMLElement;
    expect(within(separator).queryByRole('button')).toBeNull();

    fireEvent.click(panel.getByRole('button', { name: 'Dar um nome ao número 913000000' }));
    const input = panel.getByRole('textbox', { name: 'Nome' });
    fireEvent.change(input, { target: { value: ' Bruno ' } });
    fireEvent.click(panel.getByRole('button', { name: /^Guardar/ }));
    await waitFor(() =>
      expect(projectsApi.setProjectTargets).toHaveBeenCalledWith('p1', [
        { name: 'Arlindo', numbers: ['912000000'] },
        { name: 'Bruno', numbers: ['913000000'] },
      ])
    );
    await waitFor(() => expect(input).not.toBeInTheDocument());
  });

  it('names the numbers of the calls: suggests, checks and keeps what others saved', async () => {
    const call = (caller: string, callee: string) => ({
      call: { caller, callee, start: null, duration_seconds: null },
    });
    const carla = { name: 'Carla', numbers: ['912052349', '910000000'] };
    const data = {
      ...project([
        audio('one', 'completed', call('351912052349', '913000000')),
        audio('two', 'completed', call('914000000', '351913000000')),
      ]),
      contacts: [carla],
    };
    vi.mocked(projectsApi.getProject).mockResolvedValue(data);
    vi.mocked(projectsApi.setProjectContacts).mockResolvedValue([]);
    renderView();

    // The numbers without a name, the most frequent first; one click starts an entry.
    expect(
      (await screen.findAllByRole('button', { name: /Dar um nome/ })).map((b) => b.textContent)
    ).toEqual(['913000000 · 2 chamadas', '914000000 · 1 chamada']);
    fireEvent.click(screen.getByRole('button', { name: 'Dar um nome ao número 913000000' }));
    const name = screen.getByRole('textbox', { name: 'Nome' });
    expect(name).toHaveFocus();
    expect(screen.queryByText('Falta o nome.')).not.toBeInTheDocument();

    // Incomplete or repeated: pointed out, and nothing is saved.
    const save = () => fireEvent.click(screen.getByRole('button', { name: /^Guardar/ }));
    save();
    expect(screen.getByText('Falta o nome.')).toBeInTheDocument();
    fireEvent.change(name, { target: { value: 'carla' } });
    expect(screen.getByText(/Este nome está repetido/)).toBeInTheDocument();
    save();
    expect(projectsApi.setProjectContacts).not.toHaveBeenCalled();
    fireEvent.change(name, { target: { value: 'Rui' } });

    // While typing an entry, a suggestion joins it.
    fireEvent.click(screen.getByRole('button', { name: 'Juntar o número 914000000' }));
    // A pasted column is several numbers; one is another's (with 351), so it is removed.
    fireEvent.paste(screen.getByRole('textbox', { name: 'Números de telefone' }), {
      clipboardData: { getData: () => '915000000\n351910000000' },
    });
    expect(screen.getByText('O número 351910000000 já está noutro nome.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remover o número 351910000000' }));

    const eva = { name: 'Eva', numbers: ['916000000'] };
    vi.mocked(projectsApi.getProject).mockResolvedValue({ ...data, contacts: [carla, eva] });
    save();
    await waitFor(() =>
      expect(projectsApi.setProjectContacts).toHaveBeenCalledWith('p1', [
        carla,
        eva,
        { name: 'Rui', numbers: ['913000000', '914000000', '915000000'] },
      ])
    );
    expect(projectsApi.setProjectTargets).not.toHaveBeenCalled();
    expect(projectsApi.updateProject).not.toHaveBeenCalled();
  });

  it('explains that an expired project is gone', async () => {
    vi.mocked(projectsApi.getProject).mockRejectedValue(
      Object.assign(new Error('Project not found'), { status: 404 })
    );
    renderView();
    expect(
      await screen.findByText(/Este inquérito não existe ou já expirou \(e foi eliminado/)
    ).toBeInTheDocument();
  });

  it('lets only the administrator extend the project', async () => {
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    renderView();
    await screen.findByText('Inquiry 12');
    expect(screen.queryByText('Prolongar')).not.toBeInTheDocument();
  });

  it('extends the project to a later date for the administrator', async () => {
    const later = new Date(Date.now() + 40 * 24 * 3600 * 1000).toISOString();
    vi.mocked(projectsApi.getProject).mockResolvedValue(project([]));
    vi.mocked(adminApi.extendProjectExpiry).mockResolvedValue({ expires_at: later });
    renderView({ canExtend: true, canUpload: false });

    fireEvent.click(await screen.findByText('Prolongar'));
    expect(screen.getByText('Prolongar expiração — Inquiry 12')).toBeInTheDocument();
    fireEvent.click(screen.getByText('+30 dias'));
    fireEvent.click(screen.getByText('Guardar nova data'));

    await waitFor(() => expect(adminApi.extendProjectExpiry).toHaveBeenCalled());
    expect(vi.mocked(adminApi.extendProjectExpiry).mock.calls[0][0]).toBe('p1');
    expect(
      await screen.findByText(new RegExp(`em ${formatDateTime(later, 'pt').replace(/[()]/g, '.')}`))
    ).toBeInTheDocument();
  });
});
