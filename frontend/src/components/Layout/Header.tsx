import { Badge, Button, Container } from '@govtechsg/sgds-react';
import {
  FileText,
  FolderOpen,
  KeyRound,
  LogOut,
  PackageOpen,
  Shield,
  UserRound,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ActivityButton from './ActivityButton';
import ThemeToggle from '../ThemeToggle';
import type { Me } from '../../types/auth';
import { availableTokens, dailyRemaining, hasDailyQuota } from '../../utils/tokens';

interface HeaderProps {
  onStartNewMeeting: () => void;
  /** Open the projects page; the button is hidden without it. */
  onOpenProjects?: () => void;
  /** Whether the projects pages are showing (marks the button as current). */
  projectsActive?: boolean;
  /** Open the list of transcriptions; the button is hidden without it. */
  onOpenTranscriptions?: () => void;
  transcriptionsActive?: boolean;
  /** Open the import page; the button is hidden without it. */
  onOpenImport?: () => void;
  importActive?: boolean;
  /** The signed-in user or administrator; no account controls without it. */
  me?: Me | null;
  onChangePassword?: () => void;
  onLogout?: () => void;
}

export default function Header({
  onStartNewMeeting,
  onOpenProjects,
  projectsActive,
  onOpenTranscriptions,
  transcriptionsActive,
  onOpenImport,
  importActive,
  me = null,
  onChangePassword,
  onLogout,
}: HeaderProps) {
  const { t } = useTranslation();

  return (
    <div className="app-header">
      <Container>
        <div className="d-flex align-items-center justify-content-between header-bar">
          <div className="brand" style={{ cursor: 'pointer' }} onClick={onStartNewMeeting}>
            <span className="brand-mark" aria-hidden="true" />
            {t('app.name')}
            <span className="brand-tagline">{t('app.tagline')}</span>
          </div>
          <div className="d-flex align-items-center gap-2 gap-sm-3">
            {onOpenTranscriptions && (
              <Button
                variant={transcriptionsActive ? 'primary' : 'outline-primary'}
                size="sm"
                onClick={onOpenTranscriptions}
                aria-current={transcriptionsActive ? 'page' : undefined}
                aria-label={t('recentJobs.all')}
                className="header-projects-button"
              >
                <FileText size={16} className="me-1" />
                <span>{t('recentJobs.all')}</span>
              </Button>
            )}
            {onOpenProjects && (
              <Button
                variant={projectsActive ? 'primary' : 'outline-primary'}
                size="sm"
                onClick={onOpenProjects}
                aria-current={projectsActive ? 'page' : undefined}
                aria-label={t('projects.nav')}
                className="header-projects-button"
              >
                <FolderOpen size={16} className="me-1" />
                <span>{t('projects.nav')}</span>
              </Button>
            )}
            {onOpenImport && (
              <Button
                variant={importActive ? 'primary' : 'outline-primary'}
                size="sm"
                onClick={onOpenImport}
                aria-current={importActive ? 'page' : undefined}
                aria-label={t('importPage.nav')}
                className="header-projects-button"
              >
                <PackageOpen size={16} className="me-1" />
                <span>{t('importPage.nav')}</span>
              </Button>
            )}
            {me && <ActivityButton />}
            <ThemeToggle />
            {me && !me.is_admin && (
              <div className="header-account d-flex align-items-center gap-2">
                <span className="header-account-name" title={me.username}>
                  <UserRound size={16} className="me-1" aria-hidden="true" />
                  {me.display_name || me.username}
                </span>
                {me.token_balance !== null && (
                  <Badge
                    bg={(availableTokens(me) ?? 0) > 0 ? 'secondary' : 'danger'}
                    className="header-tokens"
                    title={
                      me.unlimited_tokens
                        ? t('auth.tokensUnlimitedHint')
                        : !hasDailyQuota(me)
                          ? t('auth.tokensHint')
                          : me.token_balance > 0
                            ? t('auth.tokensDailyHint')
                            : t('auth.tokensDailyOnlyHint')
                    }
                  >
                    {me.unlimited_tokens ? (
                      <span aria-label={t('auth.tokensUnlimited')}>∞</span>
                    ) : !hasDailyQuota(me) ? (
                      t('auth.tokens', { count: me.token_balance })
                    ) : (
                      // The extra balance only when there is one ("+0" says nothing).
                      t(me.token_balance > 0 ? 'auth.tokensDaily' : 'auth.tokensDailyOnly', {
                        remaining: dailyRemaining(me),
                        quota: me.daily_quota,
                        extra: me.token_balance,
                      })
                    )}
                  </Badge>
                )}
                {onChangePassword && (
                  <Button
                    variant="outline-secondary"
                    size="sm"
                    onClick={onChangePassword}
                    aria-label={t('auth.menu.changePassword')}
                    title={t('auth.menu.changePassword')}
                  >
                    <KeyRound size={16} />
                  </Button>
                )}
                {onLogout && (
                  <Button
                    variant="outline-secondary"
                    size="sm"
                    onClick={onLogout}
                    aria-label={t('auth.menu.logout')}
                    title={t('auth.menu.logout')}
                  >
                    <LogOut size={16} />
                  </Button>
                )}
              </div>
            )}
            {me?.is_admin && (
              <a className="btn btn-sm btn-outline-secondary" href="#/admin">
                <Shield size={16} className="me-1" aria-hidden="true" />
                <span>{t('auth.menu.adminPanel')}</span>
              </a>
            )}
          </div>
        </div>
      </Container>
    </div>
  );
}
