import { useState, useEffect } from 'react';
import { Clock, Calendar } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export default function HeaderLiveClock() {
  const { i18n } = useTranslation();
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const isVi = i18n.language === 'vi';

  // Format date
  const dateFormatted = new Intl.DateTimeFormat(isVi ? 'vi-VN' : 'en-US', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(now);

  // Format time with 2-digit seconds
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  const seconds = String(now.getSeconds()).padStart(2, '0');

  // Determine shift
  const currentHour = now.getHours();
  let shiftLabel = isVi ? 'Ca hành chính' : 'Standard Shift';
  let shiftColor = 'text-emerald-700 bg-emerald-500/10 border-emerald-500/20';

  if (currentHour >= 6 && currentHour < 12) {
    shiftLabel = isVi ? 'Ca sáng' : 'Morning Shift';
  } else if (currentHour >= 12 && currentHour < 13.5) {
    shiftLabel = isVi ? 'Nghỉ trưa' : 'Lunch Break';
    shiftColor = 'text-amber-700 bg-amber-500/10 border-amber-500/20';
  } else if (currentHour >= 13.5 && currentHour < 17.5) {
    shiftLabel = isVi ? 'Ca chiều' : 'Afternoon Shift';
  } else {
    shiftLabel = isVi ? 'Tăng ca / Ngoài giờ' : 'Overtime / Off-hours';
    shiftColor = 'text-indigo-700 bg-indigo-500/10 border-indigo-500/20';
  }

  return (
    <div className="hidden lg:flex items-center gap-2.5 whitespace-nowrap text-xs text-outline select-none">
      <div className="flex items-center gap-1.5 font-medium text-primary-container">
        <Calendar size={13} className="text-secondary" />
        <span className="capitalize">{dateFormatted}</span>
      </div>

      <div className="w-[1px] h-3.5 bg-outline-variant/40" />

      <div className="flex items-center gap-1.5 font-bold font-mono text-primary tracking-wider">
        <Clock size={13} className="text-secondary shrink-0" />
        <span>
          {hours}:{minutes}
          <span className="text-outline/70 text-[10px]">:{seconds}</span>
        </span>
      </div>

      <div className="hidden xl:inline-flex items-center">
        <span className={`px-2 py-1 rounded-md text-[11px] font-bold border ${shiftColor}`}>
          {shiftLabel}
        </span>
      </div>
    </div>
  );
}
