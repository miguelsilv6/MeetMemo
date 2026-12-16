import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import CallRecordSection from './CallRecordSection';
import * as api from '../../services/api';
import { CALL_RECORD } from '../../test/callRecordFixture';

vi.mock('../../services/api', () => ({
  getCallRecord: vi.fn(),
  uploadCallRecord: vi.fn(),
  callRecordFileUrl: (uuid: string) => `/api/v1/jobs/${uuid}/call-record/file`,
}));

// Leaflet does not run in jsdom: the map shows the cells it is given.
vi.mock('./CellMap', () => ({
  default: ({ sites }: { sites: { id: string }[] }) => (
    <div data-testid="cell-map">{sites.map((site) => site.id).join(',')}</div>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

const row = (container: HTMLElement, label: string) =>
  within(container).getByText(label).closest('div, tr') as HTMLElement;

describe('CallRecordSection', () => {
  it('shows who called whom, when and for how long', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue(CALL_RECORD);
    render(<CallRecordSection jobId="job1" />);

    const section = await screen.findByTestId('call-record');
    expect(api.getCallRecord).toHaveBeenCalledWith('job1');
    // Portuguese numbers without their country code.
    expect(within(row(section, 'De')).getByText('912052349')).toBeInTheDocument();
    expect(within(row(section, 'Para')).getByText('915592482')).toBeInTheDocument();
    expect(within(row(section, 'Início')).getByText('17-11-2026 20:31:50')).toBeInTheDocument();
    expect(within(row(section, 'Duração')).getByText('0:58')).toBeInTheDocument();
    expect(
      within(row(section, 'Atendida às')).getByText('17-11-2026 20:32:10')
    ).toBeInTheDocument();
    // The product number leads, in bold.
    expect(row(section, 'Nº de produto do alvo')).toHaveClass('fw-bold');
    expect(within(section).queryByRole('button', { name: /Substituir XML/ })).toBeNull();
    // The case and the target are kept for the details.
    expect(within(section).queryByText('00000-25.0JGLSB')).toBeNull();
    expect(within(section).queryByText(/O GUID do ficheiro \(/)).toBeNull();
  });

  it('names De and Para with the inquiry’s contacts', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({
      ...CALL_RECORD,
      data: {
        ...CALL_RECORD.data,
        summary: { ...CALL_RECORD.data.summary, caller_name: 'Carla', callee_name: null },
      },
    });
    render(<CallRecordSection jobId="job1" />);

    const section = await screen.findByTestId('call-record');
    expect(within(row(section, 'De')).getByText('912052349 (Carla)')).toBeInTheDocument();
    expect(within(row(section, 'Para')).getByText('915592482')).toBeInTheDocument();
  });

  it('names the target number with the inquiry’s target', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({
      ...CALL_RECORD,
      data: {
        ...CALL_RECORD.data,
        summary: { ...CALL_RECORD.data.summary, target_number: '911111', target_name: 'Arlindo' },
      },
    });
    render(<CallRecordSection jobId="job1" />);

    const section = await screen.findByTestId('call-record');
    expect(within(row(section, 'Nome do alvo')).getByText('Arlindo')).toBeInTheDocument();
    expect(within(row(section, 'Número do alvo')).getByText('911111')).toBeInTheDocument();
  });

  it('opens every detail: fields, participants, cells, events, all fields and origin', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({
      ...CALL_RECORD,
      history: [
        {
          source_name: 'old.xml',
          sha256: 'b'.repeat(64),
          imported_by: 'ana',
          imported_at: '2026-11-25T10:00:00Z',
          replaced_by: 'admin',
          replaced_at: '2026-11-26T15:00:00Z',
        },
      ],
    });
    render(<CallRecordSection jobId="job1" />);

    fireEvent.click(await screen.findByRole('button', { name: /Ver todos os dados/ }));
    const details = await screen.findByTestId('call-record-details');
    // The raw XML tag is also called "Caso": the first one is the translated label.
    const caseRow = within(details).getAllByText('Caso')[0].closest('div, tr') as HTMLElement;
    expect(within(caseRow).getByText('00000-25.0JGLSB')).toBeInTheDocument();
    // Not among the fields shown (still under "Todos os campos do ficheiro").
    for (const hidden of ['Produto', 'Subcaso', 'ID da interceção']) {
      expect(within(details).queryByRole('rowheader', { name: hidden })).toBeNull();
    }
    for (const group of ['Participantes', 'Células', 'Eventos']) {
      expect(within(details).getByText(group)).toBeInTheDocument();
    }
    expect(within(details).getByText('-9.32859')).toBeInTheDocument();
    expect(within(details).queryByTestId('cell-map')).toBeNull(); // the map has its own window
    expect(screen.getByRole('button', { name: /Substituir XML/ })).toBeInTheDocument();
    expect(within(details).getByText('Coordenada X da célula')).toBeInTheDocument();
    expect(within(details).getByText('Todos os campos do ficheiro (5)')).toBeInTheDocument();
    expect(within(details).getByText('Caminho do produto')).toBeInTheDocument();
    expect(within(details).getByText('a'.repeat(64))).toBeInTheDocument();
    expect(within(details).getByText(/Substituiu old\.xml .*por admin/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Descarregar o XML original/ })).toHaveAttribute(
      'href',
      '/api/v1/jobs/job1/call-record/file'
    );
  });

  it('shows the handset its IMEI names, with the check digit worked out', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({
      ...CALL_RECORD,
      devices: [
        {
          imei: '356759041234560',
          kind: 'imei',
          full_imei: '356759041234569',
          check_digit: '9',
          given_check_digit: '0',
          tac: '35675904',
          serial: '123456',
          check_digit_valid: false,
          software_version: null,
          brand: 'Oppo',
          model: 'N1',
          other_names: null,
        },
      ],
    });
    render(<CallRecordSection jobId="job1" />);

    fireEvent.click(await screen.findByRole('button', { name: /Ver todos os dados/ }));
    const details = await screen.findByTestId('call-record-details');
    const device = within(details).getByText('356759041234569').closest('tr') as HTMLElement;
    expect(device).toHaveTextContent('No ficheiro: 356759041234560');
    expect(device).toHaveTextContent('35675904OppoN19 (calculado; o ficheiro tem 0)');
    expect(
      within(details).queryByText(/Fonte: imeicheck\.com \(o IMEI foi enviado a esse serviço/)
    ).toBeNull();
  });

  it('names imeicheck.com for a handset looked up online', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({
      ...CALL_RECORD,
      devices: [
        {
          imei: '999999011234561',
          kind: 'imei',
          full_imei: '999999011234561',
          check_digit: '1',
          given_check_digit: '1',
          tac: '99999901',
          serial: '123456',
          check_digit_valid: true,
          software_version: null,
          brand: 'Samsung',
          model: 'SM-S928B',
          other_names: 'Galaxy S24 Ultra',
          source: 'imeicheck.com',
        },
      ],
    });
    render(<CallRecordSection jobId="job1" />);

    fireEvent.click(await screen.findByRole('button', { name: /Ver todos os dados/ }));
    const details = await screen.findByTestId('call-record-details');
    expect(
      within(details).getByText(/Fonte: imeicheck\.com \(o IMEI foi enviado a esse serviço/)
    ).toBeInTheDocument();
  });

  it('gives the caller’s IMEI a line of its own', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({
      ...CALL_RECORD,
      data: {
        ...CALL_RECORD.data,
        summary: { ...CALL_RECORD.data.summary, caller_imei: '356759041234569' },
      },
    });
    render(<CallRecordSection jobId="job1" />);

    const line = (await screen.findByText('De (IMEI)')).parentElement as HTMLElement;
    expect(line).toHaveTextContent('356759041234569');
  });

  it('opens the cells on a map in a window', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue(CALL_RECORD);
    render(<CallRecordSection jobId="job1" />);

    fireEvent.click(await screen.findByRole('button', { name: /Ver mapa/ }));
    expect(await screen.findByTestId('cell-map')).toBeInTheDocument();
    expect(screen.getByText('Localização da célula')).toBeInTheDocument();
  });

  it('shows the handset’s brand and model among the call data', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({
      ...CALL_RECORD,
      data: {
        ...CALL_RECORD.data,
        summary: { ...CALL_RECORD.data.summary, caller_device: 'Oppo N1' },
      },
    });
    render(<CallRecordSection jobId="job1" />);

    const line = (await screen.findByText('De (equipamento)')).parentElement as HTMLElement;
    expect(line).toHaveTextContent('Oppo N1');
  });

  it('warns when the file is not this audio’s', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue({ ...CALL_RECORD, guid_matches_audio: false });
    render(<CallRecordSection jobId="job1" />);

    expect(await screen.findByText(/O GUID do ficheiro \(/)).toBeInTheDocument();
  });

  it('imports one for an audio that has none', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue(null);
    vi.mocked(api.uploadCallRecord).mockResolvedValue(CALL_RECORD);
    render(<CallRecordSection jobId="job1" />);

    expect(await screen.findByText('Sem dados da chamada.')).toBeInTheDocument();
    const xml = new File(['<Produto/>'], 'TranslatedPRI.xml', { type: 'application/xml' });
    fireEvent.change(screen.getByLabelText('Associar TranslatedPRI.xml'), {
      target: { files: [xml] },
    });

    expect(await screen.findByText('912052349')).toBeInTheDocument();
    expect(api.uploadCallRecord).toHaveBeenCalledWith('job1', xml);
  });

  it('says why a file was refused and keeps what it had', async () => {
    vi.mocked(api.getCallRecord).mockResolvedValue(null);
    vi.mocked(api.uploadCallRecord).mockRejectedValue(
      new Error('Not a TranslatedPRI.xml: its root is <Product>, not <Produto>')
    );
    render(<CallRecordSection jobId="job1" />);
    await screen.findByText('Sem dados da chamada.');

    fireEvent.change(screen.getByLabelText('Associar TranslatedPRI.xml'), {
      target: { files: [new File(['<Product/>'], 'x.xml')] },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(/its root is <Product>/);
    expect(screen.getByText('Sem dados da chamada.')).toBeInTheDocument();
  });
});
