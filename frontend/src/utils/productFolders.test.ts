import { describe, expect, it } from 'vitest';
import { droppedFiles, findProducts, relativePath } from './productFolders';
import { neverExpires } from './projectDates';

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
