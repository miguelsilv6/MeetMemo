import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Form } from '@govtechsg/sgds-react';
import { PlugZap } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { AdminApiError, checkLlmServer } from '../../services/adminApi';
import type { LlmMode, LlmStatus, RuntimeSettings } from '../../types/admin';
import { llmProblem } from '../../utils/llmStatus';

type LlmServerFields = Pick<RuntimeSettings, 'llm_mode' | 'llm_external_url' | 'llm_model_name'>;

interface AdminLlmServerProps {
  value: LlmServerFields;
  onChange: (changes: Partial<LlmServerFields>) => void;
  /** Where the local Ollama is reached (set in the environment). */
  localUrl: string;
  /** Why the typed address cannot be used (translated), or null. */
  addressError: string | null;
  onUnauthorized: () => void;
}

const MODES: LlmMode[] = ['local', 'external'];

/**
 * The LLM server for summaries and translations: the local Ollama or one at
 * another address, checked before saving, and the model picked from those
 * the server has.
 */
export default function AdminLlmServer({
  value,
  onChange,
  localUrl,
  addressError,
  onUnauthorized,
}: AdminLlmServerProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<LlmStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [requestError, setRequestError] = useState<string | null>(null);
  // The server the shown result is about: a newer check replaces an older one.
  const checkId = useRef(0);
  const external = value.llm_mode === 'external';
  const canCheck = !checking && !(external && addressError);

  const check = useCallback(
    async (server: LlmServerFields) => {
      const id = ++checkId.current;
      setChecking(true);
      setRequestError(null);
      try {
        const result = await checkLlmServer(server);
        if (id === checkId.current) setStatus(result);
      } catch (err) {
        if (err instanceof AdminApiError && err.status === 401) {
          onUnauthorized();
          return;
        }
        if (id === checkId.current) {
          setStatus(null);
          setRequestError((err as Error).message);
        }
      } finally {
        if (id === checkId.current) setChecking(false);
      }
    },
    [onUnauthorized]
  );

  // The saved server is checked when the tab opens, so its models are listed at once.
  const initial = useRef(value);
  useEffect(() => {
    const server = initial.current;
    if (server.llm_mode === 'local' || server.llm_external_url) check(server);
  }, [check]);

  const forget = () => {
    checkId.current++;
    setStatus(null);
    setRequestError(null);
    setChecking(false);
  };

  const chooseMode = (mode: LlmMode) => {
    // An unusable address is dropped on leaving external mode, or saving would fail.
    onChange(
      mode === 'local' && addressError
        ? { llm_mode: mode, llm_external_url: null }
        : { llm_mode: mode }
    );
    forget();
    if (mode === 'local') check({ ...value, llm_mode: mode });
  };

  const models = status?.reachable ? status.available_models : [];
  const current = value.llm_model_name;
  const currentMissing =
    !!current && !!status?.reachable && !models.some((m) => m.name === current);

  return (
    <>
      <Form.Group className="mb-3">
        <Form.Label as="legend" className="form-label fs-6">
          {t('admin.settings.fields.llm_mode.label')}
        </Form.Label>
        {MODES.map((mode) => (
          <Form.Check
            key={mode}
            type="radio"
            id={`admin-llm_mode-${mode}`}
            name="admin-llm_mode"
            label={t(`admin.settings.fields.llm_mode.options.${mode}`)}
            checked={value.llm_mode === mode}
            onChange={() => chooseMode(mode)}
          />
        ))}
        <Form.Text className="text-muted d-block">
          {external
            ? t('admin.settings.fields.llm_mode.help.external')
            : t('admin.settings.fields.llm_mode.help.local', { url: localUrl })}
        </Form.Text>
      </Form.Group>

      {external && (
        <Form.Group controlId="admin-llm_external_url" className="mb-3">
          <Form.Label>{t('admin.settings.fields.llm_external_url.label')}</Form.Label>
          <Form.Control
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="192.168.1.20:11434"
            value={value.llm_external_url ?? ''}
            onChange={(e) => {
              onChange({ llm_external_url: e.target.value });
              forget();
            }}
            onKeyDown={(e) => {
              // Enter checks the address instead of saving the whole form.
              if (e.key === 'Enter') {
                e.preventDefault();
                if (canCheck) check(value);
              }
            }}
            isInvalid={!!addressError}
            aria-describedby="admin-llm_external_url-help"
          />
          {addressError && <div className="invalid-feedback d-block">{addressError}</div>}
          <Form.Text id="admin-llm_external_url-help" className="text-muted d-block">
            {t('admin.settings.fields.llm_external_url.help')}
          </Form.Text>
        </Form.Group>
      )}

      <div className="mb-3">
        <Button
          type="button"
          variant="outline-primary"
          size="sm"
          onClick={() => check(value)}
          disabled={!canCheck}
        >
          {checking ? (
            <span
              className="spinner-border spinner-border-sm me-2"
              role="status"
              aria-hidden="true"
            ></span>
          ) : (
            <PlugZap size={16} className="me-2" />
          )}
          {checking ? t('admin.settings.llmServer.checking') : t('admin.settings.llmServer.check')}
        </Button>
      </div>

      <div aria-live="polite">
        {requestError && (
          <Alert show variant="danger" className="py-2">
            {requestError}
          </Alert>
        )}
        {status && !status.reachable && (
          <Alert show variant="danger" className="py-2">
            {t('admin.settings.llmServer.unreachable', { url: status.url })} {llmProblem(status, t)}
          </Alert>
        )}
        {status?.reachable && (
          <Alert show variant="success" className="py-2">
            {t('admin.settings.llmServer.reachable', {
              server:
                status.server === 'ollama'
                  ? t('admin.llm.ollama', { version: status.version ?? '' })
                  : t(`admin.llm.${status.server ?? 'openai'}`),
              url: status.url,
              count: models.length,
            })}
          </Alert>
        )}
      </div>

      <Form.Group controlId="admin-llm_model_name" className="mb-3">
        <Form.Label>{t('admin.settings.fields.llm_model_name.label')}</Form.Label>
        <Form.Select
          value={current ?? ''}
          onChange={(e) => onChange({ llm_model_name: e.target.value || null })}
          disabled={!status?.reachable && !current}
          aria-describedby="admin-llm_model_name-help"
        >
          {!current && <option value="">{t('admin.settings.llmServer.chooseModel')}</option>}
          {current && (!status?.reachable || currentMissing) && (
            <option value={current}>
              {currentMissing
                ? t('admin.settings.llmServer.modelMissing', { model: current })
                : current}
            </option>
          )}
          {models.map((model) => (
            <option key={model.name} value={model.name}>
              {[model.name, model.parameter_size, model.quantization].filter(Boolean).join(' · ')}
            </option>
          ))}
        </Form.Select>
        <Form.Text id="admin-llm_model_name-help" className="text-muted d-block">
          {status?.reachable
            ? t('admin.settings.fields.llm_model_name.help')
            : t('admin.settings.llmServer.checkFirst')}
        </Form.Text>
        {!current && (
          <Form.Text className="text-warning d-block">
            {t('admin.settings.llmServer.noModel')}
          </Form.Text>
        )}
        {currentMissing && (
          <Form.Text className="text-warning d-block">
            {t('admin.settings.llmServer.modelMissingHelp')}
          </Form.Text>
        )}
      </Form.Group>
    </>
  );
}
