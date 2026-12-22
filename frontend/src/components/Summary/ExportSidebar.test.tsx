import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ExportSidebar from './ExportSidebar';
import * as api from '../../services/api';

vi.mock('../../services/api');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ExportSidebar', () => {
  it('exports the summary + transcript Markdown with the job id and filename', () => {
    render(
      <ExportSidebar
        jobId="job1"
        selectedFile={{ name: 'meeting.mp3' }}
        handleStartNewMeeting={vi.fn()}
      />
    );
    fireEvent.click(screen.getAllByText('Exportar Markdown')[0]);
    expect(api.downloadMarkdown).toHaveBeenCalledWith('job1', 'meeting.mp3');
  });

  it('exports the transcript-only Word document with the job id and filename', () => {
    render(
      <ExportSidebar
        jobId="job1"
        selectedFile={{ name: 'meeting.mp3' }}
        handleStartNewMeeting={vi.fn()}
      />
    );
    fireEvent.click(screen.getByText('Exportar Word'));
    expect(api.downloadTranscriptDocx).toHaveBeenCalledWith('job1', 'meeting.mp3', false);

    fireEvent.click(screen.getByLabelText('Só as falas (sem dados da chamada)'));
    fireEvent.click(screen.getByText('Exportar Word'));
    expect(api.downloadTranscriptDocx).toHaveBeenLastCalledWith('job1', 'meeting.mp3', true);
    fireEvent.click(screen.getAllByText('Exportar Markdown')[1]);
    expect(api.downloadTranscriptMarkdown).toHaveBeenCalledWith('job1', 'meeting.mp3', true);
  });

  it('starts a new meeting via the handler', () => {
    const handleStartNewMeeting = vi.fn();
    render(
      <ExportSidebar
        jobId="job1"
        selectedFile={null}
        handleStartNewMeeting={handleStartNewMeeting}
      />
    );
    fireEvent.click(screen.getByText('Iniciar Nova Comunicação'));
    expect(handleStartNewMeeting).toHaveBeenCalled();
  });

  it('does not attempt a download when there is no job id', () => {
    render(<ExportSidebar jobId={null} selectedFile={null} handleStartNewMeeting={vi.fn()} />);
    fireEvent.click(screen.getAllByText('Exportar Markdown')[0]);
    expect(api.downloadMarkdown).not.toHaveBeenCalled();
  });
});
