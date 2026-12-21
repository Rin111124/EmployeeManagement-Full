import { useTranslation } from 'react-i18next';

export default function LeavePeriod({ value, onChange }: { value: string; onChange: (period: string) => void }) {
    const { i18n } = useTranslation();
    const vi = i18n.language === 'vi';
    return (
        <label className="block text-xs font-semibold">
            {vi ? 'Buổi nghỉ' : 'Half day'}
            <select className="mt-1 w-full rounded-lg border border-slate-200 p-2" value={value}
                onChange={e => onChange(e.target.value)}>
                <option value="morning">{vi ? 'Buổi sáng' : 'Morning'}</option>
                <option value="afternoon">{vi ? 'Buổi chiều' : 'Afternoon'}</option>
            </select>
        </label>
    );
}
