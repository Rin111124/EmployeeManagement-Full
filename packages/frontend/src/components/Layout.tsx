import { Outlet, Link } from 'react-router-dom';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import { useAuth } from '../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import { ShieldAlert, ArrowRight } from 'lucide-react';

export default function Layout() {
  const { user } = useAuth();
  const { t } = useTranslation();

  return (
    <div className="flex h-dvh overflow-hidden bg-surface">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 pl-[var(--rail-width)]">
        <Topbar />
        {user?.require_2fa_setup && (
          <div className="bg-amber-50 border-b border-amber-200 px-5 py-3 flex items-center justify-between gap-4 text-sm">
            <div className="flex items-center gap-2.5 text-amber-900 font-medium">
              <ShieldAlert className="w-5 h-5 text-amber-500 flex-shrink-0 animate-pulse" />
              <span>
                <strong>{t('common:security_alert_2fa_title')}</strong> {t('common:security_alert_2fa_desc')}
              </span>
            </div>
            <Link
              to="/settings"
              className="inline-flex items-center gap-1.5 shrink-0 px-3 py-2 bg-amber-800 hover:bg-amber-900 text-white font-semibold text-xs rounded-lg transition-colors shadow-sm"
            >
              {t('common:setup_now')} <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        )}
        <main className="portal-main min-w-0 min-h-0 flex-1 overflow-auto p-4 md:p-5 lg:p-6 2xl:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
