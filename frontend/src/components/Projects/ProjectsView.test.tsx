import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, renderHook, screen, fireEvent, waitFor } from '@testing-library/react';
import ProjectsView from './ProjectsView';
import * as projectsApi from '../../services/projectsApi';
import useSession from '../../hooks/useSession';
import type { Me } from '../../types/auth';
import type { ProjectSummary } from '../../types/projects';

vi.mock('../../services/projectsApi', () => ({
  listProjects: vi.fn(),
  createProject: vi.fn(),
}));

vi.mock('../../services/authApi', () => ({
  getMe: vi.fn(() => new Promise(() => {})),
  logout: vi.fn(),
}));

const inFiveDays = new Date(Date.now() + 5 * 24 * 3600 * 1000 - 60_000).toISOString();

const project: ProjectSummary = {
  uuid: 'p1',
  name: 'Inquiry 12',
  reference: 'NUIPC 1/26',
  description: null,
  created_at: '2026-09-27T10:00:00Z',
  expires_at: inFiveDays,
  audio_count: 4,
  completed_count: 3,
  error_count: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectsApi.listProjects).mockResolvedValue({
    projects: [project],
    retention_days: 7,
  });
});

describe('ProjectsView', () => {
  it('shows the last list at once when opened again, until the session changes', async () => {
    const first = render(<ProjectsView onOpenProject={vi.fn()} />);
    await screen.findByText('Inquiry 12');
    first.unmount();

    vi.mocked(projectsApi.listProjects).mockReturnValue(new Promise(() => {}));
    const second = render(<ProjectsView onOpenProject={vi.fn()} />);
    expect(screen.getByText('Inquiry 12')).toBeInTheDocument();
    second.unmount();

    const session = renderHook(() => useSession());
    act(() => session.result.current.signedIn({ username: 'rui' } as Me));
    render(<ProjectsView onOpenProject={vi.fn()} />);
    expect(screen.queryByText('Inquiry 12')).not.toBeInTheDocument();
  });

  it('lists projects with their progress, failures and expiry', async () => {
    const onOpen = vi.fn();
    render(<ProjectsView onOpenProject={onOpen} />);

    expect(await screen.findByText('Inquiry 12')).toBeInTheDocument();
    expect(screen.getByText('3 de 4 áudios transcritos')).toBeInTheDocument();
    expect(screen.getByText('1 com erro')).toBeInTheDocument();
    expect(screen.getByText('Expira em 5 dias')).toBeInTheDocument();
    expect(
      screen.getByText(
        'O inquérito e todos os seus ficheiros são eliminados automaticamente ao fim de 7 dias.'
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Inquiry 12'));
    expect(onOpen).toHaveBeenCalledWith('p1');
  });

  it('marks with a green check a project whose transcriptions are all concluded', async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValue({
      projects: [
        { ...project, concluded_count: 3 },
        { ...project, uuid: 'p2', name: 'Inquiry 13', concluded_count: 4 },
      ],
      retention_days: 7,
    });
    render(<ProjectsView onOpenProject={vi.fn()} />);
    await screen.findByText('Inquiry 13');
    const checks = screen.getAllByTestId('project-concluded');
    expect(checks).toHaveLength(1);
    expect(checks[0].closest('button')).toHaveTextContent('Inquiry 13');
    expect(checks[0]).toHaveAccessibleName(/Inquérito concluído/);
  });

  it('creates a project and opens it', async () => {
    vi.mocked(projectsApi.createProject).mockResolvedValue({ ...project, uuid: 'new' });
    const onOpen = vi.fn();
    render(<ProjectsView onOpenProject={onOpen} />);
    await screen.findByText('Inquiry 12');

    const submit = screen.getByRole('button', { name: /Criar inquérito/i });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Nome do inquérito'), {
      target: { value: '  Case 13 ' },
    });
    fireEvent.change(screen.getByLabelText('NUIPC'), { target: { value: ' ' } });
    fireEvent.click(submit);

    await waitFor(() => expect(onOpen).toHaveBeenCalledWith('new'));
    expect(projectsApi.createProject).toHaveBeenCalledWith({
      name: 'Case 13',
      reference: null,
      description: null,
    });
  });

  it('says when there are no projects', async () => {
    vi.mocked(projectsApi.listProjects).mockResolvedValue({ projects: [], retention_days: 7 });
    render(<ProjectsView onOpenProject={vi.fn()} />);
    expect(await screen.findByText('Ainda não há inquéritos.')).toBeInTheDocument();
  });
});
