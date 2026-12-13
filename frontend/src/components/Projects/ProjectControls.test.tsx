import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ProjectControls from './ProjectControls';
import * as projectsApi from '../../services/projectsApi';

vi.mock('../../services/projectsApi', () => ({
  createProjectControl: vi.fn(),
  renameProjectControl: vi.fn(),
  deleteProjectControl: vi.fn(),
}));

const controls = [{ uuid: 'c1', name: 'Alvo A', created_at: '2026-11-01T00:00:00Z' }];

describe('ProjectControls', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates, renames and deletes controls', async () => {
    const onChanged = vi.fn();
    render(
      <ProjectControls
        projectUuid="p1"
        controls={controls}
        audios={[]}
        onChanged={onChanged}
        onError={vi.fn()}
      />
    );
    expect(screen.getByText('(0 audios)')).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/New control/), { target: { value: ' Alvo B ' } });
    fireEvent.click(screen.getByRole('button', { name: /Add control/ }));
    await waitFor(() =>
      expect(projectsApi.createProjectControl).toHaveBeenCalledWith('p1', 'Alvo B')
    );
    expect(onChanged).toHaveBeenCalled();

    fireEvent.click(screen.getByLabelText('Rename Alvo A'));
    const input = screen.getByDisplayValue('Alvo A');
    fireEvent.change(input, { target: { value: 'Alvo C' } });
    fireEvent.submit(input);
    await waitFor(() =>
      expect(projectsApi.renameProjectControl).toHaveBeenCalledWith('p1', 'c1', 'Alvo C')
    );

    fireEvent.click(screen.getByLabelText('Delete Alvo A'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(projectsApi.deleteProjectControl).toHaveBeenCalledWith('p1', 'c1'));
  });

  it('reports an error, such as a duplicate name', async () => {
    vi.mocked(projectsApi.createProjectControl).mockRejectedValue(new Error('duplicate'));
    const onError = vi.fn();
    render(
      <ProjectControls
        projectUuid="p1"
        controls={[]}
        audios={[]}
        onChanged={vi.fn()}
        onError={onError}
      />
    );
    fireEvent.change(screen.getByPlaceholderText(/New control/), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('button', { name: /Add control/ }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('duplicate'));
  });
});
