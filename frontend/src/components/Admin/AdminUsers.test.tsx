import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import AdminUsers from './AdminUsers';
import * as adminApi from '../../services/adminApi';
import type { AdminUser } from '../../types/admin';
import { formatDateTime } from '../../utils/projectDates';
import { toLocalInput } from '../../utils/expiryDates';

vi.mock('../../services/adminApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/adminApi')>();
  return {
    ...actual,
    listUsers: vi.fn(),
    createUser: vi.fn(),
    changeUserTokens: vi.fn(),
    getUserTokens: vi.fn(),
    updateUser: vi.fn(),
    resetUserPassword: vi.fn(),
    deleteUser: vi.fn(),
    getUserContent: vi.fn(),
    setUserDailyQuota: vi.fn(),
    setUserUnlimitedTokens: vi.fn(),
    extendJobExpiry: vi.fn(),
    extendProjectExpiry: vi.fn(),
  };
});

const ana: AdminUser = {
  uuid: 'u-ana',
  username: 'ana',
  display_name: 'Ana Silva',
  is_active: true,
  must_change_password: true,
  created_at: '2026-09-28T10:00:00Z',
  last_login_at: null,
  project_count: 2,
  audio_count: 5,
  token_balance: 3,
  unlimited_tokens: false,
  daily_token_quota: null,
  daily_quota: 0,
  daily_used: 0,
};

function renderUsers() {
  const props = { onChanged: vi.fn(), onUnauthorized: vi.fn() };
  render(<AdminUsers {...props} />);
  return props;
}

const row = () => screen.getByText('Ana Silva').closest('tr') as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(adminApi.listUsers).mockResolvedValue([ana]);
});

describe('AdminUsers', () => {
  it('lists accounts with their state and what they own', async () => {
    renderUsers();
    expect(await screen.findByText('Ana Silva')).toBeInTheDocument();
    expect(within(row()).getByText('Ativo')).toBeInTheDocument();
    expect(within(row()).getByText('Palavra-passe temporária')).toBeInTheDocument();
    expect(row()).toHaveTextContent('2 inquéritos, 5 áudios');
  });

  it('creates an account with a temporary password of at least 12 characters', async () => {
    vi.mocked(adminApi.createUser).mockResolvedValue({
      ...ana,
      uuid: 'u-bruno',
      username: 'bruno',
    });
    const props = renderUsers();
    await screen.findByText('Ana Silva');

    // In a window opened by its button, not always on the page.
    expect(screen.queryByLabelText('Utilizador')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar utilizador' }));
    const submit = await screen.findByRole('button', { name: /Criar utilizador/i });
    fireEvent.change(screen.getByLabelText('Utilizador'), { target: { value: 'bruno' } });
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Bruno Costa' } });
    fireEvent.change(screen.getByLabelText('Palavra-passe temporária'), {
      target: { value: 'short' },
    });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Palavra-passe temporária'), {
      target: { value: 'long enough pass' },
    });
    fireEvent.click(submit);

    await waitFor(() =>
      expect(adminApi.createUser).toHaveBeenCalledWith(
        'bruno',
        'Bruno Costa',
        'long enough pass',
        0,
        null
      )
    );
    expect(await screen.findByText('Utilizador bruno criado.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByLabelText('Utilizador')).toBeNull());
    expect(props.onChanged).toHaveBeenCalled();
  });

  it('deletes an account only after its username is typed', async () => {
    vi.mocked(adminApi.deleteUser).mockResolvedValue(undefined);
    renderUsers();
    await screen.findByText('Ana Silva');

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar ana' }));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Eliminar' });
    expect(within(dialog).getByText(/2 inquéritos, 5 áudios/)).toBeInTheDocument();
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Para confirmar, escreve ana'), {
      target: { value: 'ana' },
    });
    fireEvent.click(confirm);

    await waitFor(() => expect(adminApi.deleteUser).toHaveBeenCalledWith('u-ana'));
  });

  it('deactivates an account and resets its password', async () => {
    vi.mocked(adminApi.updateUser).mockResolvedValue({ ...ana, is_active: false });
    vi.mocked(adminApi.resetUserPassword).mockResolvedValue(undefined);
    renderUsers();
    await screen.findByText('Ana Silva');

    fireEvent.click(within(row()).getByRole('button', { name: 'Desativar' }));
    await waitFor(() =>
      expect(adminApi.updateUser).toHaveBeenCalledWith('u-ana', { is_active: false })
    );

    fireEvent.click(screen.getByRole('button', { name: 'Repor a palavra-passe de ana' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Palavra-passe temporária'), {
      target: { value: 'another temp pass' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Repor palavra-passe' }));
    await waitFor(() =>
      expect(adminApi.resetUserPassword).toHaveBeenCalledWith('u-ana', 'another temp pass')
    );
  });

  it("links to the user's projects and audios", async () => {
    vi.mocked(adminApi.getUserContent).mockResolvedValue({
      projects: [
        {
          uuid: 'p1',
          name: 'Caso 12',
          reference: 'NUIPC 1/26',
          created_at: '2026-09-28T10:00:00Z',
          expires_at: '2026-10-05T10:00:00Z',
          audio_count: 3,
        },
      ],
      audios: [
        {
          uuid: 'j1',
          file_name: 'call.wav',
          workflow_state: 'completed',
          created_at: '2026-09-28T10:00:00Z',
          expires_at: '2026-09-28T22:00:00Z',
        },
      ],
    });
    renderUsers();
    await screen.findByText('Ana Silva');

    fireEvent.click(screen.getByRole('button', { name: /Ver conteúdo/i }));
    expect(await screen.findByRole('link', { name: 'Caso 12' })).toHaveAttribute(
      'href',
      '/#/projects/p1'
    );
    expect(screen.getByRole('link', { name: 'call.wav' })).toHaveAttribute('href', '/#/jobs/j1');

    // Each one says when it is deleted, and can be kept longer right there.
    const audioItem = screen.getByRole('link', { name: 'call.wav' }).closest('li') as HTMLElement;
    expect(audioItem).toHaveTextContent(/expira em/);
    // Ahead of today, whenever this runs, and within the year allowed.
    const later = toLocalInput(Date.now() + 30 * 24 * 3600 * 1000);
    vi.mocked(adminApi.extendJobExpiry).mockResolvedValue({ expires_at: '2027-01-01T10:00:00Z' });
    fireEvent.click(within(audioItem).getByText('Prolongar'));
    fireEvent.change(within(audioItem).getByLabelText('Nova data de expiração'), {
      target: { value: later },
    });
    fireEvent.click(within(audioItem).getByText('Guardar nova data'));
    await waitFor(() =>
      expect(adminApi.extendJobExpiry).toHaveBeenCalledWith(
        'j1',
        new Date(later).toISOString()
      )
    );
    expect(
      await within(audioItem).findByText(new RegExp(formatDateTime('2027-01-01T10:00:00Z', 'pt')))
    ).toBeInTheDocument();
    expect(within(audioItem).queryByLabelText('Nova data de expiração')).not.toBeInTheDocument();
  });

  it('gives and takes tokens and shows their history', async () => {
    vi.mocked(adminApi.getUserTokens).mockResolvedValue({
      token_balance: 3,
      unlimited_tokens: false,
      daily_quota: 0,
      daily_used: 0,
      daily_token_quota: null,
      transactions: [
        {
          id: 2,
          created_at: '2026-09-28T11:00:00Z',
          delta: -1,
          balance_after: 3,
          reason: 'charge',
          job_uuid: 'j1',
          file_name: 'call.wav',
          actor: 'ana',
          note: null,
          pool: 'balance',
          quota_day: null,
        },
        {
          id: 1,
          created_at: '2026-09-28T10:00:00Z',
          delta: 4,
          balance_after: 4,
          reason: 'grant',
          job_uuid: null,
          file_name: null,
          actor: 'admin',
          note: 'Tokens iniciais',
          pool: 'balance',
          quota_day: null,
        },
      ],
    });
    vi.mocked(adminApi.changeUserTokens).mockResolvedValue({
      token_balance: 8,
      unlimited_tokens: false,
      daily_quota: 0,
      daily_used: 0,
    });
    renderUsers();
    await screen.findByText('Ana Silva');

    fireEvent.click(screen.getByRole('button', { name: 'Gerir os tokens de ana' }));
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Saldo extra: 3 tokens.')).toBeInTheDocument();
    expect(within(dialog).getByText('call.wav · ana')).toBeInTheDocument();
    expect(within(dialog).getByText('+4')).toBeInTheDocument();

    const remove = within(dialog).getByRole('button', { name: 'Retirar' });
    fireEvent.change(within(dialog).getByLabelText('Quantidade'), { target: { value: '5' } });
    expect(remove).toBeDisabled(); // more than the balance
    fireEvent.change(within(dialog).getByLabelText('Motivo (opcional)'), {
      target: { value: 'Monthly top-up' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar' }));

    await waitFor(() =>
      expect(adminApi.changeUserTokens).toHaveBeenCalledWith('u-ana', 5, 'Monthly top-up')
    );
    expect(await screen.findByText('5 tokens adicionados a ana.')).toBeInTheDocument();
  });

  it('creates an account with its own daily quota', async () => {
    vi.mocked(adminApi.createUser).mockResolvedValue({ ...ana, uuid: 'u-rui', username: 'rui' });
    renderUsers();
    await screen.findByText('Ana Silva');

    fireEvent.click(screen.getByRole('button', { name: 'Adicionar utilizador' }));
    fireEvent.change(await screen.findByLabelText('Utilizador'), { target: { value: 'rui' } });
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Rui' } });
    fireEvent.change(screen.getByLabelText('Palavra-passe temporária'), {
      target: { value: 'long enough pass' },
    });
    const daily = screen.getByLabelText('Quota diária');
    fireEvent.change(daily, { target: { value: '-1' } });
    expect(screen.getByRole('button', { name: /Criar utilizador/i })).toBeDisabled();
    fireEvent.change(daily, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: /Criar utilizador/i }));

    await waitFor(() =>
      expect(adminApi.createUser).toHaveBeenCalledWith('rui', 'Rui', 'long enough pass', 0, 4)
    );
  });

  it("shows today's quota and sets or clears an account's own quota", async () => {
    const withQuota = { ...ana, daily_token_quota: 5, daily_quota: 5, daily_used: 2 };
    vi.mocked(adminApi.listUsers).mockResolvedValue([withQuota]);
    vi.mocked(adminApi.getUserTokens).mockResolvedValue({
      token_balance: 3,
      unlimited_tokens: false,
      daily_quota: 5,
      daily_used: 2,
      daily_token_quota: 5,
      transactions: [
        {
          id: 1,
          created_at: '2026-09-28T11:00:00Z',
          delta: -1,
          balance_after: 3,
          reason: 'charge',
          job_uuid: 'j1',
          file_name: 'call.wav',
          actor: 'ana',
          note: null,
          pool: 'daily',
          quota_day: '2026-09-28',
        },
      ],
    });
    vi.mocked(adminApi.setUserDailyQuota).mockResolvedValue({
      token_balance: 3,
      unlimited_tokens: false,
      daily_quota: 0,
      daily_used: 2,
      daily_token_quota: null,
    });
    renderUsers();

    const cell = await screen.findByRole('button', { name: 'Gerir os tokens de ana' });
    expect(cell).toHaveTextContent('3/5 hoje · +3');
    fireEvent.click(cell);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Hoje: 2 de 5 usados.')).toBeInTheDocument();
    expect(within(dialog).getByText('(valor próprio)')).toBeInTheDocument();
    expect(within(dialog).getByText('quota diária')).toBeInTheDocument(); // the charge's pool

    const perDay = within(dialog).getByLabelText('Tokens por dia');
    expect(perDay).toHaveValue(5);
    const save = within(dialog).getByRole('button', { name: 'Guardar quota' });
    expect(save).toBeDisabled(); // unchanged
    fireEvent.click(within(dialog).getByRole('button', { name: 'Usar o valor por omissão' }));
    expect(perDay).toHaveValue(null);
    fireEvent.click(save);

    await waitFor(() => expect(adminApi.setUserDailyQuota).toHaveBeenCalledWith('u-ana', null));
    expect(
      await screen.findByText('ana passa a usar a quota diária por omissão.')
    ).toBeInTheDocument();
  });

  it('shows no "+0" in the list when there is no extra balance', async () => {
    vi.mocked(adminApi.listUsers).mockResolvedValue([
      { ...ana, token_balance: 0, daily_token_quota: 5, daily_quota: 5, daily_used: 2 },
    ]);
    renderUsers();
    const cell = await screen.findByRole('button', { name: 'Gerir os tokens de ana' });
    expect(cell).toHaveTextContent('3/5 hoje');
    expect(cell).not.toHaveTextContent('+');
  });

  it('gives an account unlimited tokens, shown as ∞', async () => {
    const tokens = {
      token_balance: 0,
      daily_quota: 0,
      daily_used: 0,
      daily_token_quota: null,
      transactions: [],
    };
    vi.mocked(adminApi.getUserTokens)
      .mockResolvedValueOnce({ ...tokens, unlimited_tokens: false })
      .mockResolvedValue({ ...tokens, unlimited_tokens: true });
    vi.mocked(adminApi.setUserUnlimitedTokens).mockResolvedValue({
      token_balance: 0,
      unlimited_tokens: true,
      daily_quota: 0,
      daily_used: 0,
    });
    renderUsers();

    const cell = await screen.findByRole('button', { name: 'Gerir os tokens de ana' });
    fireEvent.click(cell);
    const dialog = await screen.findByRole('dialog');
    const toggle = await within(dialog).findByLabelText('Tokens ilimitados');
    expect(toggle).not.toBeChecked();
    expect(
      within(dialog).queryByText(/Tokens ilimitados ativos: a quota diária e o saldo extra/)
    ).toBeNull();

    vi.mocked(adminApi.listUsers).mockResolvedValue([{ ...ana, unlimited_tokens: true }]);
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(adminApi.setUserUnlimitedTokens).toHaveBeenCalledWith('u-ana', true)
    );
    expect(await screen.findByText('ana passou a ter tokens ilimitados.')).toBeInTheDocument();
    expect(
      await within(dialog).findByText(/Tokens ilimitados ativos: a quota diária e o saldo extra/)
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Tokens ilimitados')).toBeChecked();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Gerir os tokens de ana' })).toHaveTextContent('∞')
    );
  });
});
