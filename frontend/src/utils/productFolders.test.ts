import { describe, it, expect } from 'vitest';
import { droppedFiles, findProducts, relativePath } from './productFolders';
import { neverExpires } from './projectDates';

function file(path: string): File {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const f = new File(['x'], name);
  Object.defineProperty(f, 'webkitRelativePath', { value: path });
  return f;
}

describe('findProducts', () => {
  it('pairs the audio in __CLIENT__ with the TranslatedPRI.xml above it', () => {
    const files = [
      file('2414/RawData/e153.vsf'),
      file('2414/RawData/e153_PRI.xml'),
      file('2414/__CLIENT__/e153c371-f8fc.wav'),
      file('2414/Pri.json'),
      file('2414/Pri.xml'),
      file('2414/TranslatedPRI.xml'),
    ];

    const [product, ...rest] = findProducts(files);

    expect(rest).toEqual([]);
    expect(product.audio.name).toBe('e153c371-f8fc.wav');
    expect(product.callRecord?.webkitRelativePath).toBe('2414/TranslatedPRI.xml');
    expect(product.folder).toBe('2414');
  });

  it('gives each product of a case folder its own record', () => {
    const files = [
      file('Caso/2414/__CLIENT__/a.wav'),
      file('Caso/2414/TranslatedPRI.xml'),
      file('Caso/2415/__CLIENT__/b.wav'),
      file('Caso/2415/TranslatedPRI.xml'),
      file('Caso/2416/__CLIENT__/c.wav'), // no record: imported without one
    ];

    const products = findProducts(files);

    expect(products.map((p) => [p.audio.name, p.callRecord?.webkitRelativePath ?? null])).toEqual([
      ['a.wav', 'Caso/2414/TranslatedPRI.xml'],
      ['b.wav', 'Caso/2415/TranslatedPRI.xml'],
      ['c.wav', null],
    ]);
  });

  it('takes audios from anywhere when there is no __CLIENT__ folder', () => {
    const products = findProducts([
      file('pasta/chamada.mp3'),
      file('pasta/translatedpri.XML'), // the name in any case
      file('pasta/notas.txt'),
    ]);

    expect(products).toHaveLength(1);
    expect(products[0].callRecord?.name).toBe('translatedpri.XML');
  });

  it('finds nothing without audio', () => {
    expect(findProducts([file('p/TranslatedPRI.xml'), file('p/RawData/x.bin')])).toEqual([]);
  });
});

// A dropped file or folder, as the browser's FileSystemEntry API gives it.
const fileEntry = (path: string) => ({
  isFile: true,
  isDirectory: false,
  name: path.slice(path.lastIndexOf('/') + 1),
  fullPath: `/${path}`,
  file: (resolve: (file: File) => void) =>
    resolve(new File(['x'], path.slice(path.lastIndexOf('/') + 1))),
});
const folderEntry = (path: string, children: object[]) => ({
  isFile: false,
  isDirectory: true,
  name: path.slice(path.lastIndexOf('/') + 1),
  fullPath: `/${path}`,
  createReader: () => {
    // Two batches, then an empty one, as readEntries does.
    const batches = [children.slice(0, 1), children.slice(1), []];
    return { readEntries: (resolve: (entries: object[]) => void) => resolve(batches.shift()!) };
  },
});
const drop = (entries: object[], files: File[] = []) =>
  ({
    items: entries.map((entry) => ({ webkitGetAsEntry: () => entry })),
    files,
  }) as unknown as DataTransfer;

describe('droppedFiles', () => {
  it('reads a dropped case folder like a chosen one', async () => {
    const dropped = drop([
      folderEntry('Caso', [
        folderEntry('Caso/2414', [
          fileEntry('Caso/2414/TranslatedPRI.xml'),
          fileEntry('Caso/2414/raw.bin'),
          folderEntry('Caso/2414/__CLIENT__', [fileEntry('Caso/2414/__CLIENT__/e153.wav')]),
        ]),
      ]),
    ]);
    const { files, folder } = await droppedFiles(dropped);
    expect(folder).toBe(true);
    expect(files.map(relativePath).sort()).toEqual([
      'Caso/2414/TranslatedPRI.xml',
      'Caso/2414/__CLIENT__/e153.wav',
    ]);
    const [product] = findProducts(files);
    expect(product.folder).toBe('Caso/2414');
    expect(product.callRecord?.name).toBe('TranslatedPRI.xml');
  });

  it('keeps dropped files as they are', async () => {
    const audio = new File(['x'], 'a.wav');
    expect(await droppedFiles(drop([fileEntry('a.wav')], [audio]))).toEqual({
      files: [audio],
      folder: false,
    });
  });
});

describe('neverExpires', () => {
  it('tells a project that is never deleted', () => {
    expect(neverExpires('9999-12-31T00:00:00+00:00')).toBe(true);
    expect(neverExpires('2026-12-31T00:00:00+00:00')).toBe(false);
  });
});
