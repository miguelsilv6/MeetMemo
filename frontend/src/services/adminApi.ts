// Client for the admin panel API. Kept separate from api.ts because admin
// calls need the session cookie, a custom anti-CSRF header, 204 handling, and
// readable FastAPI validation errors.

import type {
  AdminSettingsResponse,
  AdminUser,
  TokenTransaction,
  UserContent,
  UserTokenState,
  AuditEntry,
  JobProcessingInfo,
  LlmStatus,
  TacDatabaseStatus,
  DocxTemplateResponse,
  RuntimeSettings,
  SaveSettingsResponse,
} from '../types/admin';

const ADMIN_BASE_URL = '/api/v1/admin';

export class AdminApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
  }
}

interface ValidationIssue {
  loc?: (string | number)[];
  msg?: string;
}

/** Turn a FastAPI `detail` (string or validation-error list) into readable text. */
export function formatErrorDetail(detail: unknown): string | null {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    const messages = (detail as ValidationIssue[])
      .map((issue) => {
        const field = (issue.loc ?? []).filter((part) => part !== 'body').join('.');
        return field ? `${field}: ${issue.msg ?? ''}` : (issue.msg ?? '');
      })
      .filter(Boolean);
    return messages.length > 0 ? messages.join('; ') : null;
  }
  return null;
}

async function adminRequest<T>(
  path: string,
  { method = 'GET', body }: { method?: string; body?: unknown } = {}
): Promise<T> {
  const response = await fetch(`${ADMIN_BASE_URL}${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'X-MeetMemo-Admin': '1',
      // FormData sets its own multipart Content-Type (with the boundary).
      ...(body !== undefined && !(body instanceof FormData)
        ? { 'Content-Type': 'application/json' }
        : {}),
    },
    body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    let detail: unknown = null;
    try {
      detail = (await response.json()).detail;
    } catch {
      // Non-JSON error body; fall back to the status text.
    }
    throw new AdminApiError(
      response.status,
      formatErrorDetail(detail) ?? (response.statusText || `HTTP ${response.status}`)
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

/** Whether the LLM server answers, the configured model and what it has loaded. */
export function getLlmStatus(): Promise<LlmStatus> {
  return adminRequest('/llm-status');
}

export function getAdminSettings(): Promise<AdminSettingsResponse> {
  return adminRequest('/settings');
}

export function saveAdminSettings(settings: RuntimeSettings): Promise<SaveSettingsResponse> {
  return adminRequest('/settings', { method: 'PUT', body: settings });
}

export function getAdminAudit(limit = 100): Promise<AuditEntry[]> {
  return adminRequest(`/audit?limit=${limit}`);
}

export function changeAdminPassword(currentPassword: string, newPassword: string): Promise<void> {
  return adminRequest('/password', {
    method: 'POST',
    body: { current_password: currentPassword, new_password: newPassword },
  });
}

export function listUsers(): Promise<AdminUser[]> {
  return adminRequest('/users');
}

export function createUser(
  username: string,
  displayName: string,
  password: string,
  initialTokens = 0,
  dailyQuota: number | null = null
): Promise<AdminUser> {
  return adminRequest('/users', {
    method: 'POST',
    body: {
      username,
      display_name: displayName,
      password,
      initial_tokens: initialTokens,
      daily_token_quota: dailyQuota,
    },
  });
}

export function updateUser(
  uuid: string,
  changes: { display_name?: string; is_active?: boolean }
): Promise<AdminUser> {
  return adminRequest(`/users/${uuid}`, { method: 'PATCH', body: changes });
}

export function resetUserPassword(uuid: string, password: string): Promise<void> {
  return adminRequest(`/users/${uuid}/password`, { method: 'POST', body: { password } });
}

export function deleteUser(uuid: string): Promise<void> {
  return adminRequest(`/users/${uuid}`, { method: 'DELETE' });
}

export function getUserContent(uuid: string): Promise<UserContent> {
  return adminRequest(`/users/${uuid}/content`);
}

export function changeUserTokens(
  uuid: string,
  delta: number,
  note: string | null
): Promise<UserTokenState> {
  return adminRequest(`/users/${uuid}/tokens`, { method: 'POST', body: { delta, note } });
}

/** How an audio was processed: its models, language and the settings it ran with. */
export function getJobProcessing(uuid: string): Promise<JobProcessingInfo> {
  return adminRequest(`/jobs/${uuid}/processing`);
}

/** Keep an audio (outside a project) until a later date (ISO, at most a year from now). */
export function extendJobExpiry(uuid: string, expiresAt: string): Promise<{ expires_at: string }> {
  return adminRequest(`/jobs/${uuid}/expiry`, { method: 'PUT', body: { expires_at: expiresAt } });
}

/** Keep a project (and its audios) until a later date (ISO, at most a year from now). */
export function extendProjectExpiry(
  uuid: string,
  expiresAt: string
): Promise<{ expires_at: string }> {
  return adminRequest(`/projects/${uuid}/expiry`, {
    method: 'PUT',
    body: { expires_at: expiresAt },
  });
}

/** The account's own daily quota, or null to follow the panel's default. */
export function setUserDailyQuota(
  uuid: string,
  quota: number | null
): Promise<UserTokenState & { daily_token_quota: number | null }> {
  return adminRequest(`/users/${uuid}/daily-quota`, {
    method: 'PUT',
    body: { daily_token_quota: quota },
  });
}

/** Give the account unlimited tokens (never charged), or take them away. */
export function setUserUnlimitedTokens(uuid: string, unlimited: boolean): Promise<UserTokenState> {
  return adminRequest(`/users/${uuid}/unlimited-tokens`, {
    method: 'PUT',
    body: { unlimited_tokens: unlimited },
  });
}

export function getUserTokens(uuid: string): Promise<
  UserTokenState & {
    daily_token_quota: number | null;
    transactions: TokenTransaction[];
  }
> {
  return adminRequest(`/users/${uuid}/tokens`);
}

/** The TAC database IMEIs are looked up in (the bundled copy or the last download). */
export function getTacDatabase(): Promise<TacDatabaseStatus> {
  return adminRequest('/tac-database');
}

/** Download the TAC database from Osmocom on the server and use it from now on. */
export function updateTacDatabase(): Promise<TacDatabaseStatus> {
  return adminRequest('/tac-database/update', { method: 'POST' });
}

/** The Word template of the transcript export and the markers it can hold. */
export function getDocxTemplate(): Promise<DocxTemplateResponse> {
  return adminRequest('/docx-template');
}

/** Export the transcript in this Word document (.docx) from now on. */
export function uploadDocxTemplate(file: File): Promise<DocxTemplateResponse> {
  const body = new FormData();
  body.append('file', file);
  return adminRequest('/docx-template', { method: 'PUT', body });
}

/** Go back to the built-in layout. */
export function deleteDocxTemplate(): Promise<DocxTemplateResponse> {
  return adminRequest('/docx-template', { method: 'DELETE' });
}
