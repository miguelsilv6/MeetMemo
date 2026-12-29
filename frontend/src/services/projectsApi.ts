// Client for the projects API.

import { API_BASE_URL, apiCall } from './api';
import type {
  ImportedProject,
  Project,
  ProjectControl,
  ProjectDetail,
  ProjectDetails,
  ProjectListResponse,
  ProjectSummariesState,
  ProjectTarget,
  UploadResult,
} from '../types/projects';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

export async function listProjects(): Promise<ProjectListResponse> {
  return apiCall<ProjectListResponse>('/projects');
}

export async function createProject(details: ProjectDetails): Promise<Project> {
  return apiCall<Project>('/projects', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(details),
  });
}

export async function getProject(uuid: string): Promise<ProjectDetail> {
  return apiCall<ProjectDetail>(`/projects/${uuid}`);
}

export async function updateProject(uuid: string, details: ProjectDetails): Promise<Project> {
  return apiCall<Project>(`/projects/${uuid}`, {
    method: 'PATCH',
    headers: JSON_HEADERS,
    body: JSON.stringify(details),
  });
}

/** Give exactly these users (by username) access to the project. */
export async function setProjectMembers(
  uuid: string,
  usernames: string[]
): Promise<{ uuid: string; username: string }[]> {
  return apiCall(`/projects/${uuid}/members`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ usernames }),
  });
}

/** Move an audio to another project (the administrator only). */
export async function moveProjectAudio(
  uuid: string,
  audioUuid: string,
  targetProjectUuid: string
): Promise<void> {
  await apiCall(`/projects/${uuid}/audios/${audioUuid}/move`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project_uuid: targetProjectUuid }),
  });
}

export async function deleteProject(uuid: string): Promise<void> {
  await apiCall<void>(`/projects/${uuid}`, { method: 'DELETE' });
}

/** Upload audios to a project; each is queued for processing on the server. */
export async function uploadProjectAudios(
  uuid: string,
  files: File[],
  language: string | null,
  numSpeakers: number | null = null,
  controlUuid: string | null = null
): Promise<UploadResult[]> {
  const formData = new FormData();
  files.forEach((file) => formData.append('files', file));
  if (language) formData.append('language', language);
  if (numSpeakers) formData.append('num_speakers', String(numSpeakers));
  if (controlUuid) formData.append('control_uuid', controlUuid);
  const response = await apiCall<{ results: UploadResult[] }>(`/projects/${uuid}/audios`, {
    method: 'POST',
    body: formData,
  });
  return response.results;
}

export async function retryProjectAudio(uuid: string, audioUuid: string): Promise<void> {
  await apiCall<void>(`/projects/${uuid}/audios/${audioUuid}/retry`, { method: 'POST' });
}

export async function deleteProjectAudio(uuid: string, audioUuid: string): Promise<void> {
  await apiCall<void>(`/projects/${uuid}/audios/${audioUuid}`, { method: 'DELETE' });
}

/** Make a project never expire, or expire again (users with unlimited tokens). */
export async function setProjectNeverExpires(
  uuid: string,
  neverExpires: boolean
): Promise<Project> {
  return apiCall<Project>(`/projects/${uuid}/never-expires`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ never_expires: neverExpires }),
  });
}

export async function createProjectControl(uuid: string, name: string): Promise<ProjectControl> {
  return apiCall<ProjectControl>(`/projects/${uuid}/controls`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ name }),
  });
}

export async function renameProjectControl(
  uuid: string,
  controlUuid: string,
  name: string
): Promise<ProjectControl> {
  return apiCall<ProjectControl>(`/projects/${uuid}/controls/${controlUuid}`, {
    method: 'PATCH',
    headers: JSON_HEADERS,
    body: JSON.stringify({ name }),
  });
}

export async function deleteProjectControl(uuid: string, controlUuid: string): Promise<void> {
  await apiCall<void>(`/projects/${uuid}/controls/${controlUuid}`, { method: 'DELETE' });
}

/** Move an audio to one of the project's controls (null: to none). */
export async function setProjectAudioControl(
  uuid: string,
  audioUuid: string,
  controlUuid: string | null
): Promise<void> {
  await apiCall<void>(`/projects/${uuid}/audios/${audioUuid}/control`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ control_uuid: controlUuid }),
  });
}

/** Replace the inquiry's targets (name → the "Alvo" of its calls). */
export async function setProjectTargets(
  uuid: string,
  targets: ProjectTarget[]
): Promise<ProjectTarget[]> {
  return apiCall<ProjectTarget[]>(`/projects/${uuid}/targets`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ targets }),
  });
}

/** Replace the inquiry's contacts (name → the numbers behind "De" / "Para"). */
export async function setProjectContacts(
  uuid: string,
  contacts: ProjectTarget[]
): Promise<ProjectTarget[]> {
  return apiCall<ProjectTarget[]>(`/projects/${uuid}/contacts`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ contacts }),
  });
}

/** How many of the project's transcribed audios have an AI summary, or wait for one. */
export async function getProjectSummaries(uuid: string): Promise<ProjectSummariesState> {
  return apiCall<ProjectSummariesState>(`/projects/${uuid}/summaries`);
}

/** Ask for the summary of every transcribed audio without one, made in the background. */
export async function summarizeProject(uuid: string): Promise<void> {
  await apiCall(`/projects/${uuid}/summaries`, { method: 'POST' });
}

/** The Word document with each call's data and summary (no transcripts). */
export function projectSummariesDocxUrl(uuid: string): string {
  return `${API_BASE_URL}/projects/${uuid}/summaries/docx`;
}

/** Put the project's controls in this order (all of them). */
export async function orderProjectControls(uuid: string, controlUuids: string[]): Promise<void> {
  await apiCall<void>(`/projects/${uuid}/controls/order`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ control_uuids: controlUuids }),
  });
}

/** Where the whole project can be downloaded as one verifiable file. */
export function projectExportUrl(uuid: string): string {
  return `${API_BASE_URL}/projects/${uuid}/export`;
}

/** Where one transcribed audio can be downloaded as one verifiable file. */
export function transcriptionExportUrl(uuid: string): string {
  return `${API_BASE_URL}/jobs/${uuid}/export`;
}

function importPackage(endpoint: string, file: File): Promise<ImportedProject> {
  const formData = new FormData();
  formData.append('file', file);
  return apiCall<ImportedProject>(endpoint, { method: 'POST', body: formData });
}

/** Import an exported project as a new one; refused (422) if any file was changed. */
export async function importProject(file: File): Promise<ImportedProject> {
  return importPackage('/projects/import', file);
}

/** Import an exported transcription as a new audio, outside any project. */
export async function importTranscription(file: File): Promise<ImportedProject> {
  return importPackage('/jobs/import', file);
}
