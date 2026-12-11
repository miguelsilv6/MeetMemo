import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import JobNotes from './JobNotes';
import EditableFileName from './EditableFileName';
import * as api from '../../services/api';

vi.mock('../../services/api', () => ({
  getJobNotes: vi.fn(),
  saveJobNotes: vi.fn(),
  renameJob: vi.fn(),
}));

beforeEach(() => vi.clearAllMocks());

describe('JobNotes', () => {
  it('loads the notes and saves the changes', async () => {
    vi.mocked(api.getJobNotes).mockResolvedValue('Primeira nota');
    vi.mocked(api.saveJobNotes).mockImplementation(async (_uuid, notes) => notes);
    render(<JobNotes jobId="job1" />);

    const box = await screen.findByDisplayValue('Primeira nota');
    const save = screen.getByRole('button', { name: 'Save notes' });
    expect(save).toBeDisabled(); // nothing changed yet
    fireEvent.change(box, { target: { value: 'Fala de um encontro' } });
    expect(screen.getByText('Unsaved changes')).toBeInTheDocument();
    fireEvent.click(save);

    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(api.saveJobNotes).toHaveBeenCalledWith('job1', 'Fala de um encontro');
  });

  it('says why the notes were not saved', async () => {
    vi.mocked(api.getJobNotes).mockResolvedValue('');
    vi.mocked(api.saveJobNotes).mockRejectedValue(new Error('Job not found'));
    render(<JobNotes jobId="job1" />);

    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save notes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Job not found');
  });
});

describe('EditableFileName', () => {
  it('renames the audio and reports the name the server saved', async () => {
    vi.mocked(api.renameJob).mockResolvedValue({ new_name: 'Chamada 2414.wav' });
    const onRenamed = vi.fn();
    render(<EditableFileName jobId="job1" name="e153c371.wav" onRenamed={onRenamed} />);

    fireEvent.click(screen.getByRole('button', { name: 'Change the file name' }));
    fireEvent.change(screen.getByLabelText('File name'), {
      target: { value: ' Chamada 2414.wav ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await vi.waitFor(() => expect(onRenamed).toHaveBeenCalledWith('Chamada 2414.wav'));
    expect(api.renameJob).toHaveBeenCalledWith('job1', 'Chamada 2414.wav');
  });

  it('cannot be edited without an audio', () => {
    render(<EditableFileName jobId={null} name="x.wav" />);
    expect(screen.queryByRole('button', { name: 'Change the file name' })).toBeNull();
  });
});
