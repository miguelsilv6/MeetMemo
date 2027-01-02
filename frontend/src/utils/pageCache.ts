/**
 * What each page last showed, by API path: opening it again shows that at once
 * while the current data loads. In memory only, and emptied when the session
 * ends, so nobody sees what another account opened.
 */
let pages = new Map<string, unknown>();

export const cachedPage = <T>(path: string) => pages.get(path) as T | undefined;
export const clearPages = () => {
  pages = new Map();
};

/**
 * Keeps what a page is about to ask for. Call it before the request: an answer
 * that arrives once the session has changed goes to the old, discarded pages.
 */
export const pageWriter = (path: string) => {
  const session = pages;
  return (data: unknown) => void session.set(path, data);
};
