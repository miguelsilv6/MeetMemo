import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ControlModal from './ControlModal';
import * as projectsApi from '../../services/projectsApi';
import type { ProjectAudio } from '../../types/projects';

vi.mock('../../services/projectsApi', () => ({
  createProjectControl: vi.fn(),
  renameProjectControl: vi.fn(),
  deleteProjectControl: vi.fn(),
  setProjectAudioControl: vi.fn(),
}));

const control = { uuid: 'c1', name: 'Alvo A', created_at: '2026-11-01T00:00:00Z' };
const other = { uuid: 'c2', name: 'Alvo B', created_at: '2026-11-02T00:00:00Z' };
const audio = (uuid: string, file_name: string, control_uuid: string | null) =>
  ({ uuid, file_name, control_uuid }) as ProjectAudio;

describe('ControlModal', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a control', async () => {
    const onSaved = vi.fn();
    const onHide = vi.fn();
    render(
      <ControlModal
        projectUuid="p1"
        control={null}
        controls={[]}
        audios={[]}
        onHide={onHide}
        onSaved={onSaved}
      />
    );
    fireEvent.change(screen.getByLabelText('Nome do controlo'), { target: { value: ' Alvo C ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar controlo' }));
    await waitFor(() => expect(onHide).toHaveBeenCalled());
    expect(projectsApi.createProjectControl).toHaveBeenCalledWith('p1', 'Alvo C');
    expect(onSaved).toHaveBeenCalled();
  });

  it('says when the name is taken', async () => {
    vi.mocked(projectsApi.createProjectControl).mockRejectedValue(
      Object.assign(new Error('conflict'), { status: 409 })
    );
    render(
      <ControlModal
        projectUuid="p1"
        control={null}
        controls={[]}
        audios={[]}
        onHide={vi.fn()}
        onSaved={vi.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText('Nome do controlo'), { target: { value: 'Alvo A' } });
    fireEvent.click(screen.getByRole('button', { name: 'Criar controlo' }));
    expect(await screen.findByText(/Já existe um controlo com esse nome/)).toBeInTheDocument();
  });

  it('renames a control and changes which audios are in it', async () => {
    const onHide = vi.fn();
    render(
      <ControlModal
        projectUuid="p1"
        control={control}
        controls={[control, other]}
        audios={[audio('a1', 'one.wav', 'c1'), audio('a2', 'two.wav', 'c2')]}
        onHide={onHide}
        onSaved={vi.fn()}
      />
    );
    fireEvent.change(screen.getByLabelText('Nome do controlo'), { target: { value: 'Alvo Z' } });
    // The audio list is hidden until opened.
    expect(screen.queryByLabelText('one.wav')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Áudios deste controlo (1)' }));
    fireEvent.click(screen.getByLabelText('one.wav'));
    // An audio of another control says so, and moves here when chosen (one control per audio).
    fireEvent.click(screen.getByLabelText('two.wav (está em Alvo B)'));
    fireEvent.click(screen.getByRole('button', { name: /^Guardar/ }));
    await waitFor(() => expect(onHide).toHaveBeenCalled());
    expect(projectsApi.renameProjectControl).toHaveBeenCalledWith('p1', 'c1', 'Alvo Z');
    expect(projectsApi.setProjectAudioControl).toHaveBeenCalledWith('p1', 'a1', null);
    expect(projectsApi.setProjectAudioControl).toHaveBeenCalledWith('p1', 'a2', 'c1');
  });

  it('deletes a control after confirming', async () => {
    const onHide = vi.fn();
    render(
      <ControlModal
        projectUuid="p1"
        control={control}
        controls={[control]}
        audios={[]}
        onHide={onHide}
        onSaved={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar controlo' }));
    expect(screen.getByText(/ficam no inquérito, sem controlo/)).toBeInTheDocument();
    expect(projectsApi.deleteProjectControl).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Eliminar controlo' })[0]);
    await waitFor(() => expect(projectsApi.deleteProjectControl).toHaveBeenCalledWith('p1', 'c1'));
    expect(onHide).toHaveBeenCalled();
  });
});
