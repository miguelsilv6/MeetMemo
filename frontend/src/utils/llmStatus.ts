import type { TFunction } from 'i18next';
import type { LlmStatus } from '../types/admin';

/** The LLM server's problem in the panel's language (the English text as a fallback). */
export function llmProblem(status: LlmStatus, t: TFunction): string {
  switch (status.error_code) {
    case 'timeout':
      return t('admin.llm.errors.timeout');
    case 'unreachable':
      return t('admin.llm.errors.unreachable');
    case 'http':
      return t('admin.llm.errors.http', { status: status.error_status });
    case 'other':
      return t('admin.llm.errors.other', { detail: status.error });
    default:
      return status.error ?? '';
  }
}
