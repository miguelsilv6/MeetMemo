import { useCallback, useEffect, useState } from 'react';
import { Alert, Button, Col, Row } from '@govtechsg/sgds-react';
import { ArrowLeft, LogOut, Shield } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import AdminSettingsForm from './AdminSettingsForm';
import AdminLlmStatus from './AdminLlmStatus';
import AdminDocxTemplate from './AdminDocxTemplate';
import type { SettingsTabStatus } from './AdminSettingsForm';
import AdminTabs from './AdminTabs';
import { ADMIN_PANEL_ID, adminTabId, isAdminTab } from '../../constants/adminTabs';
import type { AdminTab } from '../../constants/adminTabs';
import AdminPasswordForm from './AdminPasswordForm';
import AdminAuditLog from './AdminAuditLog';
import AdminErrorLog from './AdminErrorLog';
import AdminUsers from './AdminUsers';
import {
  AdminApiError,
  getAdminAudit,
  getAdminSettings,
  getAuditActors,
} from '../../services/adminApi';
import type { AdminSettingsResponse, AuditEntry, RuntimeSettings } from '../../types/admin';

type Phase = 'loading' | 'ready' | 'error';

interface AdminViewProps {
  /** The signed-in administrator (they sign in on the app's login page). */
  username: string;
  onExit: () => void;
  onLogout: () => void;
  /** The administrator's session ended (expired or signed out elsewhere). */
  onSessionExpired: () => void;
}

const isUnauthorized = (err: unknown) => err instanceof AdminApiError && err.status === 401;

const TAB_STORAGE_KEY = 'meetmemo.adminTab';
const NO_STATUS: SettingsTabStatus = { unsaved: [], withErrors: [] };

function readStoredTab(): AdminTab {
  try {
    const stored = window.sessionStorage.getItem(TAB_STORAGE_KEY);
    if (isAdminTab(stored)) return stored;
  } catch {
    // Storage unavailable (private mode, blocked): start on the first tab.
  }
  return 'transcription';
}

function storeTab(tab: AdminTab) {
  try {
    window.sessionStorage.setItem(TAB_STORAGE_KEY, tab);
  } catch {
    // Not remembering the tab is harmless.
  }
}

export default function AdminView({
  username,
  onExit,
  onLogout,
  onSessionExpired,
}: AdminViewProps) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>('loading');
  const [data, setData] = useState<AdminSettingsResponse | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  // The audit trail of one user (or the administrator) alone; '' for everyone's.
  const [auditActor, setAuditActor] = useState('');
  const [auditActors, setAuditActors] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>(readStoredTab);
  const [tabStatus, setTabStatus] = useState<SettingsTabStatus>(NO_STATUS);

  const showLogin = onSessionExpired;

  const fail = useCallback(
    (err: unknown) => {
      if (isUnauthorized(err)) {
        showLogin();
        return;
      }
      setError(err instanceof Error ? err.message : t('errors.unknown'));
      setPhase('error');
    },
    [showLogin, t]
  );

  const loadDashboard = useCallback(async () => {
    const [settings, entries] = await Promise.all([getAdminSettings(), getAdminAudit()]);
    setData(settings);
    setAudit(entries);
    setPhase('ready');
  }, []);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch on mount
    loadDashboard().catch((err) => {
      if (!cancelled) fail(err);
    });
    return () => {
      cancelled = true;
    };
  }, [fail, loadDashboard]);

  const refreshAudit = useCallback(
    (actor: string = auditActor) => {
      setAuditLoading(true);
      Promise.all([getAdminAudit(100, actor || undefined), getAuditActors()])
        .then(([entries, actors]) => {
          setAudit(entries);
          setAuditActors(actors);
        })
        .catch(fail)
        .finally(() => setAuditLoading(false));
    },
    [fail, auditActor]
  );

  const changeAuditActor = (actor: string) => {
    setAuditActor(actor);
    refreshAudit(actor);
  };

  const selectTab = useCallback(
    (tab: AdminTab) => {
      if (tab === 'audit' && activeTab !== 'audit') refreshAudit();
      setActiveTab(tab);
      storeTab(tab);
    },
    [activeTab, refreshAudit]
  );

  const handleSaved = (settings: RuntimeSettings) => {
    setData((prev) => (prev ? { ...prev, settings } : prev));
    refreshAudit();
  };

  return (
    <div className="admin-view">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-4">
        <h2 className="mb-0 d-flex align-items-center gap-2">
          <Shield size={28} className="text-primary" />
          {t('admin.title')}
        </h2>
        <div className="d-flex flex-wrap align-items-center gap-2">
          <span className="text-muted small">{t('admin.signedInAs', { username })}</span>
          {phase !== 'loading' && (
            <Button variant="outline-secondary" size="sm" onClick={onLogout}>
              <LogOut size={14} className="me-1" />
              {t('admin.logout')}
            </Button>
          )}
          <Button variant="outline-primary" size="sm" onClick={onExit}>
            <ArrowLeft size={14} className="me-1" />
            {t('admin.backToApp')}
          </Button>
        </div>
      </div>

      {phase === 'loading' && (
        <div className="text-center text-muted py-5">
          <span
            className="spinner-border spinner-border-sm me-2"
            role="status"
            aria-hidden="true"
          />
          {t('common.loading')}
        </div>
      )}

      {phase === 'error' && (
        <Alert show variant="danger">
          {error}
        </Alert>
      )}

      {phase === 'ready' && data && (
        <>
          <AdminTabs
            active={activeTab}
            onSelect={selectTab}
            unsaved={tabStatus.unsaved}
            withErrors={tabStatus.withErrors}
          />
          <div role="tabpanel" id={ADMIN_PANEL_ID} aria-labelledby={adminTabId(activeTab)}>
            {/* Every panel stays mounted so drafts and loaded lists survive tab changes. */}
            <AdminSettingsForm
              data={data}
              onSaved={handleSaved}
              onUnauthorized={showLogin}
              tab={activeTab}
              onStatusChange={setTabStatus}
              onRequestTab={selectTab}
            />
            <div hidden={activeTab !== 'system'}>
              <AdminLlmStatus active={activeTab === 'system'} onUnauthorized={showLogin} />
            </div>
            <div hidden={activeTab !== 'template'}>
              <AdminDocxTemplate
                active={activeTab === 'template'}
                onUnauthorized={showLogin}
                onChanged={() => refreshAudit()}
              />
            </div>
            <div hidden={activeTab !== 'users'}>
              <AdminUsers
                onChanged={() => refreshAudit()}
                onUnauthorized={showLogin}
                active={activeTab === 'users'}
              />
            </div>
            <Row hidden={activeTab !== 'security'}>
              <Col lg={6}>
                <AdminPasswordForm onChanged={() => refreshAudit()} onUnauthorized={showLogin} />
              </Col>
            </Row>
            <div hidden={activeTab !== 'errors'}>
              <AdminErrorLog active={activeTab === 'errors'} onUnauthorized={showLogin} />
            </div>
            <div hidden={activeTab !== 'audit'}>
              <AdminAuditLog
                entries={audit}
                loading={auditLoading}
                onRefresh={() => refreshAudit()}
                actors={auditActors}
                actor={auditActor}
                onActorChange={changeAuditActor}
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
