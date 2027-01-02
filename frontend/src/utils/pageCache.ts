/**
 * What each page last showed, by API path: opening it again shows that at once
 * while the current data loads. In memory only, and emptied when the session
 * ends, so nobody sees what another account opened.
 */
const pages = new Map<string, unknown>();

export const cachedPage = <T>(path: string) => pages.get(path) as T | undefined;
export const cachePage = (path: string, data: unknown) => void pages.set(path, data);
export const clearPages = () => pages.clear();
