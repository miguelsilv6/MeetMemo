import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import CellMap from './CellMap';

describe('CellMap', () => {
  it('draws a cell with no antenna direction (a circle) without failing', () => {
    const { container } = render(
      <CellMap
        sites={[
          { id: 'c1', lat: 38.68433, lon: -9.32859, azimuth: 210, events: ['Célula Inicial'] },
          { id: 'c2', lat: 38.69, lon: -9.33, azimuth: null, events: [] },
        ]}
      />
    );
    expect(container.querySelector('.leaflet-container')).not.toBeNull();
  });
});
