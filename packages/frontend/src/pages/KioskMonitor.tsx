import type { Device } from '@/services/device.service';
import { asApiError } from '@/lib/apiError';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { io, Socket } from 'socket.io-client';
import { ArrowLeft, Camera, CircleDot, Monitor, RefreshCw, WifiOff, Play, Square, Sparkles } from 'lucide-react';
import { API_BASE } from '../lib/api';
import { useDevices } from '../hooks/useDevices';
import deviceService from '../services/device.service';

type KioskFrame = {
  device_id: string;
  device_name: string;
  terminal_id?: string | null;
  location?: string;
  ip_address?: string;
  image: string;
  captured_at: string;
  received_at: string;
};

function getSocketUrl() {
  if (typeof window !== 'undefined' && window.location.port !== '5173') {
    return window.location.origin;
  }
  return API_BASE.replace(/\/api\/v1\/?$/, '');
}

function formatTime(value?: string) {
  if (!value) return '--';
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(value));
}

export default function KioskMonitor() {
  const { t } = useTranslation();
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data: devices } = useDevices();
  const [socketState, setSocketState] = useState<'connecting' | 'connected' | 'offline'>('connecting');
  const [frame, setFrame] = useState<KioskFrame | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [isTriggering, setIsTriggering] = useState(false);
  const [activeStreamingDevice, setActiveStreamingDevice] = useState<{ id: string; name: string } | null>(null);

  const deviceList = useMemo<Device[]>(
    () => Array.isArray(devices) ? devices : (Array.isArray(devices?.data) ? devices.data : []),
    [devices],
  );
  const device = useMemo(
    () => deviceList.find((item) => (item._id || item.id) === id || item.device_id === id),
    [deviceList, id],
  );

  const deviceRef = useRef(device);
  deviceRef.current = device;

  useEffect(() => {
    if (!id) return;

    const socket: Socket = io(getSocketUrl(), {
      transports: ['polling', 'websocket'],
      withCredentials: true,
    });

    socket.on('connect', () => {
      setSocketState('connected');
      setLastError(null);
      socket.emit('kiosk:join', { deviceId: id });
    });

    socket.on('disconnect', () => {
      setSocketState('offline');
    });

    socket.on('connect_error', (error) => {
      setSocketState('offline');
      setLastError(error.message || t('kiosk:socket_error'));
    });

    socket.on('kiosk:error', (error: { message?: string }) => {
      setLastError(error?.message || t('kiosk:kiosk_permission_error'));
    });

    socket.on('kiosk:frame', (payload: KioskFrame) => {
      if (!payload) return;

      const currentDev = deviceRef.current;
      const currentDeviceId = currentDev?._id || currentDev?.id || id;
      const currentTerminalId = currentDev?.device_id || '';
      const currentDeviceName = currentDev?.device_name || '';

      const isCurrent =
        payload.device_id === currentDeviceId ||
        payload.device_id === id ||
        (payload.terminal_id && (payload.terminal_id === currentTerminalId || payload.terminal_id === id)) ||
        (payload.device_name && currentDeviceName && payload.device_name === currentDeviceName);

      if (isCurrent) {
        setFrame(payload);
      } else {
        setActiveStreamingDevice({
          id: payload.device_id || payload.terminal_id || '',
          name: payload.device_name || payload.terminal_id || 'Kiosk',
        });
      }
    });

    return () => {
      socket.emit('kiosk:leave', { deviceId: id });
      socket.disconnect();
    };
  }, [id, t]);

  useEffect(() => {
    if (!id) return;

    let cancelled = false;
    const loadLatestFrame = async () => {
      try {
        const response = await deviceService.getLatestFrame(id);
        const latestFrame = response?.data;
        if (!cancelled && latestFrame) {
          setFrame(latestFrame);
        }
      } catch {
        // Socket remains the primary path; polling is a quiet fallback.
      }
    };

    loadLatestFrame();
    const interval = window.setInterval(loadLatestFrame, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [id]);

  const handleSimulateSingleFrame = useCallback(async () => {
    setIsTriggering(true);
    try {
      const res = await deviceService.simulateFrame(id);
      if (res?.data) {
        setFrame(res.data);
      }
    } catch (cause) {
        const err = asApiError(cause);
      setLastError(t('kiosk:failed_generate_frame') + (err.message || 'Lỗi'));
    } finally {
      setIsTriggering(false);
    }
  }, [id, t]);

  useEffect(() => {
    if (!isSimulating || !id) return;
    handleSimulateSingleFrame();
    const timer = setInterval(() => {
      deviceService.simulateFrame(id).catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, [isSimulating, id, handleSimulateSingleFrame]);

  const isLive = frame && Date.now() - new Date(frame.received_at).getTime() < 8000;

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <div className="border-b border-white/10 bg-slate-950/95 px-6 py-4">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-4">
            <Link to="/devices" className="rounded-xl border border-white/10 p-3 text-slate-300 hover:bg-white/10 hover:text-white">
              <ArrowLeft size={20} />
            </Link>
            <div className="rounded-2xl bg-cyan-400 p-3 text-slate-950">
              <Monitor size={28} />
            </div>
            <div>
              <h1 className="text-2xl font-black uppercase tracking-tight">{device?.device_name || frame?.device_name || 'Kiosk Monitor'}</h1>
              <p className="text-sm font-medium text-slate-400">{device?.location || frame?.location || t('kiosk:waiting_device_info')}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400 font-bold uppercase tracking-wider hidden sm:inline">{t('kiosk:terminal_label')}</span>
              <select
                value={device?._id || device?.id || id}
                onChange={(e) => navigate(`/devices/${e.target.value}/kiosk`)}
                className="bg-slate-900 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white focus:outline-none focus:border-cyan-400"
              >
                {deviceList.map((d) => {
                  const dId = d._id || d.id;
                  const isOnline = activeStreamingDevice?.id === dId || activeStreamingDevice?.name === d.device_name;
                  return (
                    <option key={dId} value={dId}>
                      {isOnline ? '🟢 ' : ''}{d.device_name} ({d.location || 'N/A'})
                    </option>
                  );
                })}
              </select>
            </div>

            <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-black uppercase tracking-widest ${
              socketState === 'connected' ? 'bg-emerald-400/10 text-emerald-300' : 'bg-rose-400/10 text-rose-300'
            }`}>
              {socketState === 'connected' ? <CircleDot size={16} /> : <WifiOff size={16} />}
              {socketState === 'connected' ? t('kiosk:socket_online') : t('kiosk:socket_offline')}
            </div>
            <div className={`flex items-center gap-2 rounded-full px-4 py-2 text-xs font-black uppercase tracking-widest ${
              isLive ? 'bg-red-500 text-white' : 'bg-slate-800 text-slate-300'
            }`}>
              <CircleDot size={16} />
              {isLive ? t('kiosk:live') : t('kiosk:waiting')}
            </div>
          </div>
        </div>
      </div>

      {activeStreamingDevice && activeStreamingDevice.id !== id && activeStreamingDevice.name !== device?.device_name && (
        <div className="mx-6 mt-4 p-3 bg-emerald-950/70 border border-emerald-500/50 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs shadow-lg animate-in slide-in-from-top-2">
          <div className="flex items-center gap-2 text-emerald-300">
            <span className="relative flex h-3 w-3">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
            </span>
            <span className="font-bold">
              {t('kiosk:detected_stream')} <strong className="text-white underline">{activeStreamingDevice.name}</strong>
            </span>
          </div>
          <button
            onClick={() => navigate(`/devices/${activeStreamingDevice.id}/kiosk`)}
            className="bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black px-4 py-2 rounded-xl uppercase tracking-wider text-[11px] transition-all shadow-md active:scale-95"
          >
            {t('kiosk:switch_stream_now')}
          </button>
        </div>
      )}

      <main className="grid gap-6 p-6 xl:grid-cols-[1fr_360px]">
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-black shadow-2xl">
          <div className="relative aspect-video w-full">
            {frame?.image ? (
              <img src={frame.image} alt="Kiosk live stream" className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-slate-900 text-slate-500 p-6">
                <Camera size={64} className="text-slate-600 animate-pulse" />
                <div className="text-center space-y-1">
                  <p className="text-lg font-black uppercase text-slate-300">{t('kiosk:no_camera_stream')}</p>
                  <p className="text-xs text-slate-400 max-w-md">
                    {t('kiosk:no_stream_hint')}
                  </p>
                  {activeStreamingDevice && activeStreamingDevice.id !== id && activeStreamingDevice.name !== device?.device_name && (
                    <div className="pt-3">
                      <button
                        onClick={() => navigate(`/devices/${activeStreamingDevice.id}/kiosk`)}
                        className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-xl font-black text-xs uppercase tracking-wider transition-all shadow-lg active:scale-95"
                      >
                        {t('kiosk:switch_stream_to', { name: activeStreamingDevice.name })}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="absolute left-4 top-4 rounded-xl bg-black/60 px-4 py-3 font-mono text-xs backdrop-blur">
              <div>{device?.ip_address || frame?.ip_address || 'No IP'}</div>
              <div className="text-cyan-300">{frame?.terminal_id || id}</div>
            </div>

            <div className="absolute bottom-4 right-4 rounded-xl bg-black/60 px-4 py-3 font-mono text-xs backdrop-blur">
              {formatTime(frame?.received_at)}
            </div>
          </div>
        </section>

        <aside className="space-y-4">
          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
            <h2 className="mb-4 text-sm font-black uppercase tracking-widest text-slate-400">{t('kiosk:kiosk_info')}</h2>
            <dl className="space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">{t('kiosk:device')}</dt>
                <dd className="font-bold text-right">{device?.device_name || frame?.device_name || '--'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">{t('kiosk:location')}</dt>
                <dd className="font-bold text-right">{device?.location || frame?.location || '--'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">{t('kiosk:status')}</dt>
                <dd className="font-bold text-right">{device?.status || '--'}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-slate-500">{t('kiosk:last_frame')}</dt>
                <dd className="font-bold text-right">{formatTime(frame?.captured_at)}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
            <h2 className="mb-3 text-sm font-black uppercase tracking-widest text-slate-400">{t('kiosk:stream_testing')}</h2>
            <p className="text-xs leading-5 text-slate-400 mb-4">
              {t('kiosk:stream_testing_desc')}
            </p>
            <div className="space-y-2">
              <button
                disabled={isTriggering}
                onClick={handleSimulateSingleFrame}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500/10 border border-cyan-500/30 px-4 py-2.5 text-xs font-bold text-cyan-300 hover:bg-cyan-500/20 transition-all active:scale-95 disabled:opacity-50"
              >
                <Sparkles size={16} />
                {isTriggering ? t('kiosk:sending') : t('kiosk:simulate_single_frame')}
              </button>
              <button
                onClick={() => setIsSimulating(!isSimulating)}
                className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-all active:scale-95 ${
                  isSimulating
                    ? 'bg-rose-500/20 border border-rose-500/40 text-rose-300 hover:bg-rose-500/30'
                    : 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30'
                }`}
              >
                {isSimulating ? <Square size={16} /> : <Play size={16} />}
                {isSimulating ? t('kiosk:stop_stream_simulation') : t('kiosk:start_stream_simulation')}
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
            <h2 className="mb-3 text-sm font-black uppercase tracking-widest text-slate-400">{t('kiosk:connection')}</h2>
            <p className="text-sm leading-6 text-slate-300">
              {t('kiosk:connection_desc')}
            </p>
            {lastError && <p className="mt-3 rounded-xl bg-rose-500/10 p-3 text-sm font-bold text-rose-300">{lastError}</p>}
            <button
              onClick={() => window.location.reload()}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-black uppercase tracking-widest text-slate-950 hover:bg-cyan-200"
            >
              <RefreshCw size={16} />
              {t('kiosk:reload_stream')}
            </button>
          </div>
        </aside>
      </main>
    </div>
  );
}
