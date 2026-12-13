import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AdminDocxTemplate from './AdminDocxTemplate';
import * as adminApi from '../../services/adminApi';

vi.mock('../../services/adminApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../services/adminApi')>()),
  getDocxTemplate: vi.fn(),
  uploadDocxTemplate: vi.fn(),
  deleteDocxTemplate: vi.fn(),
}));

const MARKERS = ['titulo', 'data_exportacao', 'transcricao', 'dados_chamada', 'caller_imei'];
const TEMPLATE = {
  file_name: 'Relatório.docx',
  size: 20480,
  sha256: 'a'.repeat(64),
  updated_by: 'admin',
  updated_at: '2026-12-13T10:00:00Z',
};

beforeEach(() => vi.clearAllMocks());

describe('AdminDocxTemplate', () => {
  it('lists the markers ready to copy into Word', async () => {
    vi.mocked(adminApi.getDocxTemplate).mockResolvedValue({ template: null, markers: MARKERS });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<AdminDocxTemplate active onUnauthorized={vi.fn()} />);

    expect(await screen.findByText('{{transcricao}}')).toBeInTheDocument();
    expect(screen.getByText('Dados da chamada: De (IMEI)')).toBeInTheDocument();
    expect(
      screen.getByText(/Sem template: a transcrição é exportada no formato/)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copiar {{caller_imei}}' }));
    expect(await screen.findByText('Copiado')).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledWith('{{caller_imei}}');
  });

  it('copies over plain HTTP too, where there is no Clipboard API', async () => {
    vi.mocked(adminApi.getDocxTemplate).mockResolvedValue({ template: null, markers: MARKERS });
    Object.assign(navigator, { clipboard: undefined });
    const execCommand = vi.fn().mockReturnValue(true);
    Object.assign(document, { execCommand });
    render(<AdminDocxTemplate active onUnauthorized={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Copiar {{titulo}}' }));
    expect(await screen.findByText('Copiado')).toBeInTheDocument();
    expect(execCommand).toHaveBeenCalledWith('copy');
  });

  it('imports a template and goes back to the built-in layout', async () => {
    vi.mocked(adminApi.getDocxTemplate).mockResolvedValue({ template: null, markers: MARKERS });
    vi.mocked(adminApi.uploadDocxTemplate).mockResolvedValue({
      template: TEMPLATE,
      markers: MARKERS,
    });
    vi.mocked(adminApi.deleteDocxTemplate).mockResolvedValue({ template: null, markers: MARKERS });
    const onChanged = vi.fn();
    render(<AdminDocxTemplate active onUnauthorized={vi.fn()} onChanged={onChanged} />);

    const file = new File(['PK'], 'Relatório.docx');
    fireEvent.change(await screen.findByLabelText('Importar template (.docx)'), {
      target: { files: [file] },
    });
    expect(await screen.findByText(/Em uso: Relatório.docx \(20 KB\)/)).toBeInTheDocument();
    expect(adminApi.uploadDocxTemplate).toHaveBeenCalledWith(file);
    expect(onChanged).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Usar o formato predefinido/ }));
    expect(
      await screen.findByText(/Template removido\. A transcrição volta a ser exportada no/)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Sem template: a transcrição é exportada no formato/)
    ).toBeInTheDocument();
  });

  it('says why a file was refused', async () => {
    vi.mocked(adminApi.getDocxTemplate).mockResolvedValue({ template: null, markers: MARKERS });
    vi.mocked(adminApi.uploadDocxTemplate).mockRejectedValue(
      new Error('The file is not a Word document (.docx).')
    );
    render(<AdminDocxTemplate active onUnauthorized={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText('Importar template (.docx)'), {
      target: { files: [new File(['x'], 'x.docx')] },
    });
    expect(await screen.findByText(/not a Word document/)).toBeInTheDocument();
  });
});
