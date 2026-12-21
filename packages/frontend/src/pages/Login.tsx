import React, { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Lock,
  User,
  ArrowRight,
  ShieldCheck,
  Loader2,
  AlertCircle
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from '../components/LanguageSwitcher';

export default function Login() {
  const navigate = useNavigate();
  const { login, verify2FA, isLoading, error, isAuthenticated } = useAuth();
  const { t } = useTranslation();

  const [step, setStep] = React.useState<'credentials' | '2fa'>('credentials');
  const [tempToken, setTempToken] = React.useState<string>('');
  const [otpCode, setOtpCode] = React.useState<string>('');
  const [isRecoveryMode, setIsRecoveryMode] = React.useState<boolean>(false);

  // Redirect if already authenticated
  useEffect(() => {
    if (isAuthenticated) {
      navigate('/dashboard', { replace: true });
    }
  }, [isAuthenticated, navigate]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const username = (form.querySelector('#username') as HTMLInputElement).value.trim().toLowerCase();
    const password = (form.querySelector('#password') as HTMLInputElement).value;

    try {
      const res = await login(username, password);
      if (res?.require_2fa) {
        setTempToken(res.temp_token);
        setStep('2fa');
        return;
      }
      navigate('/dashboard');
    } catch {
      // Error is already set in auth context
    }
  };

  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otpCode.trim()) return;

    try {
      await verify2FA(tempToken, otpCode);
      navigate('/dashboard');
    } catch {
      // Error handled by AuthContext
    }
  };

  return (
    <div className="min-h-screen bg-surface flex flex-col md:flex-row overflow-hidden font-sans">
      {/* Left Decoration - Industrial Aesthetic */}
      <div className="hidden md:flex md:w-[46%] lg:w-1/2 bg-primary-container relative overflow-hidden">
        <div className="absolute inset-0 opacity-10">
          <div className="absolute top-0 left-0 w-full h-full" style={{ backgroundImage: 'radial-gradient(circle at 2px 2px, white 1px, transparent 0)', backgroundSize: '32px 32px' }} />
        </div>
        <div className="absolute -right-20 bottom-10 w-96 h-96 bg-secondary/30 rounded-full blur-3xl" />
        <svg aria-hidden="true" viewBox="0 0 640 300" fill="none" className="absolute inset-x-0 bottom-0 w-full text-blue-300/30">
          <g stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round">
            <path d="M-20 198 164 106l98 49 120-60 138 69 140-70M-20 220l184-92 98 49 120-60 138 69 140-70" />
            <path d="M-20 160 128 86l78 39v43l144-72 108 54v12l136-68 72 36v180H-20ZM594 94v216" fill="#215fe0" fillOpacity=".14" />
            <path d="M128 86v223M206 168v142M350 96v215M458 162v148M594 94v216M-5 194 104 140v40L-5 234M153 136l29 15v40l-29-15zM229 188l98-49v40l-98 49zM373 142l62 31v40l-62-31zM482 185l90-45v40l-90 45z" />
            <path d="M263 139V65l32-16 20 10v55M263 65l20 10 32-16M283 75v53M480 129V50l36-18 24 12v76M480 50l24 12 36-18M504 62v77" />
          </g>
        </svg>

        <div className="relative z-10 w-full p-8 lg:p-12 xl:p-16 flex flex-col justify-between gap-24">
          <div>
            <div className="flex items-center gap-3 mb-12 animate-in slide-in-from-left duration-700">
              <div className="size-11 bg-secondary rounded-xl flex items-center justify-center">
                <ShieldCheck className="text-white" size={28} strokeWidth={2.5} />
              </div>
              <span className="text-2xl font-extrabold text-white tracking-tight">Industrial<span className="text-blue-300">HR</span></span>
            </div>

            <div className="max-w-lg space-y-6 animate-in slide-in-from-left duration-1000 delay-150">
              <h2 className="text-3xl lg:text-4xl xl:text-5xl font-extrabold text-white leading-tight tracking-tight text-balance">{t('auth:marketing_headline')}</h2>
              <p className="text-blue-100 text-base lg:text-lg font-medium leading-relaxed">{t('auth:marketing_desc')}</p>
            </div>
          </div>

          <div className="flex items-center gap-4 lg:gap-7 text-blue-100 font-semibold text-[11px] uppercase tracking-wide animate-in slide-in-from-bottom duration-700 delay-300">
            <span>{t('auth:iso_certified')}</span>
            <span>{t('auth:gdpr_compliant')}</span>
            <span>{t('auth:encrypted')}</span>
          </div>
        </div>
      </div>

      {/* Right Content - Login Form */}
      <div className="flex-1 flex flex-col justify-between px-8 py-6 lg:px-16 bg-white relative">
        <div className="flex justify-end">
          <LanguageSwitcher />
        </div>
        <div className="w-full max-w-sm mx-auto space-y-7 py-6 animate-in fade-in slide-in-from-right duration-700 my-auto">
          <div className="space-y-2">
            <h1 className="text-3xl font-black text-primary-container tracking-tight">
              {step === '2fa' ? t('auth:two_factor_title') : t('auth:system_login')}
            </h1>
            <p className="text-sm text-outline font-medium">
              {step === '2fa'
                ? isRecoveryMode
                  ? t('auth:recovery_desc')
                  : t('auth:two_factor_desc')
                : t('auth:credentials_hint')}
            </p>
          </div>

          {step === '2fa' ? (
            <form onSubmit={handleVerify2FA} className="space-y-6">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-outline uppercase tracking-widest ml-1" htmlFor="otp">
                    {isRecoveryMode ? t('auth:recovery_code') : t('auth:otp_code')}
                  </label>
                  <div className="relative group">
                    <ShieldCheck className="absolute left-3.5 top-1/2 -translate-y-1/2 text-outline group-focus-within:text-secondary transition-colors" size={18} />
                    <input
                      id="otp"
                      type="text"
                      required
                      autoFocus
                      maxLength={isRecoveryMode ? 9 : 6}
                      placeholder={isRecoveryMode ? 'A1B2-C3D4' : '123456'}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value)}
                      className="w-full h-12 pl-12 pr-4 bg-surface/50 border border-outline-variant/30 rounded-xl text-center text-lg font-black tracking-widest text-primary-container focus:outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/5 transition-all outline-none uppercase"
                    />
                  </div>
                </div>

                <div className="flex justify-between items-center px-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsRecoveryMode(!isRecoveryMode);
                      setOtpCode('');
                    }}
                    className="text-xs font-bold text-secondary hover:underline cursor-pointer"
                  >
                    {isRecoveryMode ? t('auth:use_otp') : t('auth:use_recovery')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('credentials');
                      setTempToken('');
                      setOtpCode('');
                    }}
                    className="text-xs font-bold text-outline hover:underline cursor-pointer"
                  >
                    {t('common:back')}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading || !otpCode.trim()}
                className="w-full h-12 bg-secondary text-white rounded-lg font-bold hover:bg-secondary-container transition-colors shadow-sm flex items-center justify-center gap-2 group relative overflow-hidden disabled:opacity-70 disabled:cursor-wait"
              >
                {isLoading ? (
                  <Loader2 className="animate-spin" size={20} />
                ) : (
                  <>
                    {t('auth:verify_button')}
                    <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
                  </>
                )}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-6">
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-[10px] font-black text-outline uppercase tracking-widest ml-1" htmlFor="username">{t('auth:username')}</label>
                  <div className="relative group">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 text-outline group-focus-within:text-secondary transition-colors" size={18} />
                    <input
                      id="username"
                      type="text"
                      required
                      placeholder={t('auth:username')}
                      className="w-full h-12 pl-12 pr-4 bg-surface/50 border border-outline-variant/30 rounded-xl text-sm font-bold text-primary-container focus:outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/5 transition-all outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between items-end mb-0.5 px-1">
                    <label className="text-[10px] font-black text-outline uppercase tracking-widest" htmlFor="password">{t('auth:password')}</label>
                    <Link to="#" className="text-xs font-bold text-secondary hover:underline">{t('auth:lost_access')}</Link>
                  </div>
                  <div className="relative group">
                    <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-outline group-focus-within:text-secondary transition-colors" size={18} />
                    <input
                      id="password"
                      type="password"
                      required
                      placeholder="••••••••"
                      className="w-full h-12 pl-12 pr-4 bg-surface/50 border border-outline-variant/30 rounded-xl text-sm font-bold text-primary-container focus:outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/5 transition-all outline-none"
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 px-1">
                <input type="checkbox" id="remember" className="w-4 h-4 rounded border-outline-variant/30 text-secondary focus:ring-secondary cursor-pointer" />
                <label htmlFor="remember" className="text-xs font-bold text-outline cursor-pointer select-none">{t('auth:remember_me')}</label>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full h-12 bg-secondary text-white rounded-lg font-bold hover:bg-secondary-container transition-colors shadow-sm flex items-center justify-center gap-2 group relative overflow-hidden disabled:opacity-70 disabled:cursor-wait"
              >
                {isLoading ? (
                  <Loader2 className="animate-spin" size={20} />
                ) : (
                  <>
                    {t('auth:login_button')}
                    <ArrowRight size={18} className="group-hover:translate-x-1 transition-transform" />
                  </>
                )}
              </button>
            </form>
          )}

          {error && (
            <div role="alert" data-testid="error" className="p-3 bg-rose-50 rounded-lg border border-rose-200 text-sm text-rose-800 font-semibold text-center flex items-center justify-center gap-1.5">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <p className="text-center text-xs font-bold text-outline">
            {t('auth:unauthorized')} <Link to="/register" className="text-secondary hover:underline ml-1">{t('auth:create_account')}</Link>
          </p>

          <div className="pt-5 border-t border-outline-variant/20">
            <div className="flex items-start gap-3 p-4 bg-surface rounded-xl border border-outline-variant/20">
              <AlertCircle size={18} className="text-outline shrink-0 mt-0.5" />
              <p className="text-xs leading-relaxed text-outline">
                {t('auth:protocol_notice')}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
