import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useTranslation } from 'react-i18next';
import { CELL_REACH_M, cellCoverage } from '../../utils/callRecord';
import type { CellSite } from '../../utils/callRecord';

const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

/** Leaflet puts a string tooltip in as HTML: the file's text goes in as text. */
function asText(text: string): HTMLElement {
  const span = document.createElement('span');
  span.textContent = text;
  return span;
}

/**
 * An OpenStreetMap map of the cells a call went through: each cell, the area
 * its antenna covers, and the estimated place of the call in it.
 */
export default function CellMap({ sites }: { sites: CellSite[] }) {
  const { t } = useTranslation();
  const container = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!container.current || sites.length === 0) return undefined;
    const map = L.map(container.current, { scrollWheelZoom: false });
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 19 }).addTo(map);
    const bounds = L.latLngBounds([]);
    for (const site of sites) {
      const { area, estimate } = cellCoverage(site);
      const cell = L.circleMarker([site.lat, site.lon], { radius: 7, color: '#0d6efd' });
      cell.bindTooltip(
        asText(
          [site.id, site.events.join(', '), site.azimuth === null ? '' : `${site.azimuth}°`]
            .filter(Boolean)
            .join(' · ')
        )
      );
      cell.addTo(map);
      const coverage = area
        ? L.polygon(area, { color: '#0d6efd', weight: 1, fillOpacity: 0.12 })
        : L.circle([site.lat, site.lon], {
            radius: CELL_REACH_M,
            color: '#0d6efd',
            weight: 1,
            fillOpacity: 0.12,
          });
      coverage.addTo(map);
      L.circleMarker(estimate, { radius: 6, color: '#dc3545', fillOpacity: 0.9 })
        .bindTooltip(asText(t('callRecord.map.estimate')))
        .addTo(map);
      bounds.extend(coverage.getBounds());
    }
    map.fitBounds(bounds, { padding: [20, 20] });
    // The map is laid out inside a window that is still opening: size it once it has its own size.
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => map.invalidateSize());
    observer?.observe(container.current);
    return () => {
      observer?.disconnect();
      map.remove();
    };
  }, [sites, t]);

  return (
    <div>
      <div
        ref={container}
        className="cell-map mb-2"
        style={{ height: 320 }}
        role="img"
        aria-label={t('callRecord.map.label')}
      />
      <p className="small text-muted mb-0">
        {t('callRecord.map.legend', { reach: CELL_REACH_M / 1000 })}
      </p>
    </div>
  );
}
