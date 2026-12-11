import type { CallRecordElement } from '../types/api';

/** 58 → "0:58"; 3725 → "1:02:05". */
export function formatCallDuration(seconds: number | null | undefined): string | null {
  if (seconds === null || seconds === undefined) return null;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  const mm = String(minutes).padStart(hours ? 2 : 1, '0');
  const ss = String(secs).padStart(2, '0');
  return hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** An attribute name of the file as words: "Hora_de_início" → "Hora de início". */
export function fieldLabel(name: string): string {
  return name.replace(/_/g, ' ');
}

/** The record's elements of one kind (participants, cells, events...), in file order. */
export function elementsOf(elements: CallRecordElement[], tag: string): CallRecordElement[] {
  return elements.filter((element) => element.tag === tag);
}

/** The columns of a group of elements: every attribute any of them has, in first-seen order. */
export function columnsOf(elements: CallRecordElement[]): string[] {
  const columns: string[] = [];
  for (const element of elements) {
    for (const name of Object.keys(element.attributes)) {
      if (!columns.includes(name)) columns.push(name);
    }
  }
  return columns;
}

// A Portuguese number with its country code (351, +351 or 00351) and 9 digits.
const PORTUGUESE = /^(?:\+|00)?351(\d{9})$/;

/** A Portuguese number without its country code ("351912052349" → "912052349"). */
export function nationalNumber(value: string): string;
export function nationalNumber(value: string | null | undefined): string | null | undefined;
export function nationalNumber(value: string | null | undefined) {
  return value ? (PORTUGUESE.exec(value.trim())?.[1] ?? value) : value;
}

/** The file's attributes that hold phone numbers (an IMEI never looks like one). */
export const PHONE_ATTRIBUTES = new Set([
  'De',
  'Para',
  'Número_do_alvo',
  'Identificador_do_participante',
]);

/** A cell the call went through, with the events that name it. */
export interface CellSite {
  id: string;
  lat: number;
  lon: number;
  /** The direction its antenna points, in degrees from north; null for none. */
  azimuth: number | null;
  events: string[];
}

/** The cells of the record's "Coordenadas_da_célula" (X is the longitude, Y the latitude). */
export function cellSites(elements: CallRecordElement[]): CellSite[] {
  const sites: CellSite[] = [];
  for (const { attributes: a } of elementsOf(elements, 'Coordenadas_da_célula')) {
    const lon = parseFloat(a['Coordenada_X_da_célula']);
    const lat = parseFloat(a['Coordenada_Y_da_célula']);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
      continue;
    const beam = parseFloat(a['Feixe_da_célula']);
    const azimuth = Number.isFinite(beam) ? beam : null;
    const id = a['Descrição_da_célula'] || a['ID_da_Célula'] || '';
    const event = a['Tipo_de_evento'] || '';
    const same = sites.find((s) => s.lat === lat && s.lon === lon && s.azimuth === azimuth);
    if (same) {
      if (event && !same.events.includes(event)) same.events.push(event);
    } else {
      sites.push({ id, lat, lon, azimuth, events: event ? [event] : [] });
    }
  }
  return sites;
}

// shortcut: one assumed reach and sector width for every cell (no timing
// advance or measured coverage in the file); refine if the file ever gives them.
export const CELL_REACH_M = 1000;
const SECTOR_HALF_WIDTH = 60; // a three-sector site: 120° per antenna
const EARTH_RADIUS_M = 6371000;

/** The point `distance` metres from (lat, lon) towards `bearing` degrees. */
function offset(lat: number, lon: number, bearing: number, distance: number): [number, number] {
  const b = (bearing * Math.PI) / 180;
  const d = distance / EARTH_RADIUS_M;
  const dLat = d * Math.cos(b);
  const dLon = (d * Math.sin(b)) / Math.cos((lat * Math.PI) / 180);
  return [lat + (dLat * 180) / Math.PI, lon + (dLon * 180) / Math.PI];
}

/**
 * The area a sector cell covers (a 120° wedge of CELL_REACH_M along its
 * azimuth) and the estimated place of the call: the wedge's centroid. A cell
 * with no azimuth covers a circle, and the estimate is the cell itself.
 */
export function cellCoverage(site: CellSite): {
  area: [number, number][] | null;
  estimate: [number, number];
} {
  if (site.azimuth === null) return { area: null, estimate: [site.lat, site.lon] };
  const area: [number, number][] = [[site.lat, site.lon]];
  for (let step = -SECTOR_HALF_WIDTH; step <= SECTOR_HALF_WIDTH; step += 10) {
    area.push(offset(site.lat, site.lon, site.azimuth + step, CELL_REACH_M));
  }
  // Centroid of a circular sector of half-angle α: 2·r·sin(α) / (3·α) from its apex.
  const alpha = (SECTOR_HALF_WIDTH * Math.PI) / 180;
  const centroid = (2 * CELL_REACH_M * Math.sin(alpha)) / (3 * alpha);
  return { area, estimate: offset(site.lat, site.lon, site.azimuth, centroid) };
}
