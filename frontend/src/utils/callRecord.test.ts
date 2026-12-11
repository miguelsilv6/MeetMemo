import { describe, it, expect } from 'vitest';
import {
  cellCoverage,
  cellSites,
  columnsOf,
  elementsOf,
  fieldLabel,
  formatCallDuration,
  nationalNumber,
} from './callRecord';
import type { CallRecordElement } from '../types/api';

describe('callRecord helpers', () => {
  it('reads durations like a clock', () => {
    expect(formatCallDuration(58)).toBe('0:58');
    expect(formatCallDuration(605)).toBe('10:05');
    expect(formatCallDuration(3725)).toBe('1:02:05');
    expect(formatCallDuration(null)).toBeNull();
  });

  it('turns the file’s attribute names into words', () => {
    expect(fieldLabel('Hora_de_início')).toBe('Hora de início');
  });

  it('groups elements and lists every column any of them has', () => {
    const elements: CallRecordElement[] = [
      { tag: 'Etiqueta', attributes: { Hora: '1', Tipo: 'A' } },
      { tag: 'Ficheiros_de_produtos', attributes: { Nome: 'x' } },
      { tag: 'Etiqueta', attributes: { Hora: '2', Evento: 'E' } },
    ];
    const events = elementsOf(elements, 'Etiqueta');
    expect(events).toHaveLength(2);
    expect(columnsOf(events)).toEqual(['Hora', 'Tipo', 'Evento']);
  });
});

describe('nationalNumber', () => {
  it('drops the Portuguese country code only', () => {
    expect(['351912052349', '+351915592482', '00351211234567'].map(nationalNumber)).toEqual([
      '912052349',
      '915592482',
      '211234567',
    ]);
    expect(['+34612345678', '35191205', '911111', ''].map(nationalNumber)).toEqual([
      '+34612345678',
      '35191205',
      '911111',
      '',
    ]);
    expect(nationalNumber(null)).toBeNull();
  });
});

describe('cellSites and cellCoverage', () => {
  const cell = (event: string, extra: Record<string, string> = {}) => ({
    tag: 'Coordenadas_da_célula',
    attributes: {
      ID_da_Célula: '268-01--131922445',
      Descrição_da_célula: '268-01-8-131922445',
      Tipo_de_evento: event,
      Coordenada_X_da_célula: '-9.32859',
      Coordenada_Y_da_célula: '38.68433',
      Feixe_da_célula: '210',
      ...extra,
    },
  });

  it('merges the events of one cell and reads X as longitude', () => {
    const sites = cellSites([
      cell('Célula Inicial'),
      cell('transferência intercelular'),
      cell('x', { Coordenada_X_da_célula: '' }), // no coordinates: left out
      { tag: 'Etiqueta', attributes: {} },
    ]);
    expect(sites).toEqual([
      {
        id: '268-01-8-131922445',
        lat: 38.68433,
        lon: -9.32859,
        azimuth: 210,
        events: ['Célula Inicial', 'transferência intercelular'],
      },
    ]);
  });

  it('estimates the call inside the sector, towards the azimuth', () => {
    const [site] = cellSites([cell('Célula Inicial')]);
    const { area, estimate } = cellCoverage(site);
    expect(area).toHaveLength(14); // the cell and 13 points of the arc
    // 210°: south-west of the cell, about 551 m away (the sector's centroid).
    expect(estimate[0]).toBeLessThan(site.lat);
    expect(estimate[1]).toBeLessThan(site.lon);
    const metres = Math.hypot(
      (estimate[0] - site.lat) * 111195,
      (estimate[1] - site.lon) * 111195 * Math.cos((site.lat * Math.PI) / 180)
    );
    expect(metres).toBeGreaterThan(540);
    expect(metres).toBeLessThan(560);
  });

  it('puts the estimate on a cell with no azimuth', () => {
    const [site] = cellSites([cell('Célula Inicial', { Feixe_da_célula: '' })]);
    expect(cellCoverage(site)).toEqual({ area: null, estimate: [site.lat, site.lon] });
  });
});
