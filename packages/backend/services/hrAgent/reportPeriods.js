'use strict';

const { startOfDay, monthRange } = require('../../utils/date');

function prior({ year, month }) {
    return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

function same(a, b) {
    return a.year === b.year && a.month === b.month;
}

function resolveMonth(value, current) {
    if (value === 'nay') return current;
    if (value === 'truoc' || value === 'vua roi') return prior(current);
    const match = value.match(/^(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?$/);
    if (!match) return null;
    const month = Number(match[1]);
    const year = Number(match[2] || current.year);
    return month >= 1 && month <= 12 && year >= 1900 ? { year, month } : null;
}

// Only compare calendar months. When one is in progress, compare equal numbers
// of calendar days, even if the other month is shorter.
function comparisonPeriods(text, anchor, today = startOfDay()) {
    const current = { year: today.getUTCFullYear(), month: today.getUTCMonth() + 1 };
    const normalized = text.replace(/\s+/g, ' ')
        .replace(/(?<!thang )\b(\d{1,2}\s*[/\-]\s*\d{4})\b/g, 'thang $1')
        .replace(/\bthang lien truoc\b/g, 'thang truoc');
    const months = [...normalized.matchAll(/\bthang (nay|truoc|vua roi|sau|\d+(?:\s*(?:nam|\/|-)\s*\d+)?)\b/g)];
    const invalid = { error: 'Vui lòng chọn hai tháng khác nhau đã bắt đầu, ví dụ “So sánh công của tôi tháng 3/2025 với tháng 2/2025”.' };
    if (months.length > 2 || months.length !== (normalized.match(/\bthang\b/g) || []).length ||
        /\b(tuan|quy|hom nay|hom qua|ngay mai|nam ngoai)\b/.test(text) ||
        /\d+[/\-]\d+[/\-]\d+/.test(text) || /\b(?:voi|va) \d+/.test(normalized)) return invalid;
    const given = months.map(m => resolveMonth(m[1], current));
    if (given.some(period => !period)) return invalid;
    let period = given[0] || anchor || current;
    let reference = given[1];
    if (months.length === 1 && /\bvoi $/.test(normalized.slice(0, months[0].index))) {
        period = anchor || current;
        reference = months[0][1] === 'truoc' ? prior(period) : given[0];
    }
    if (!reference || months[1]?.[1] === 'truoc') reference = prior(period);
    const range = monthRange(period.year, period.month);
    const baseline = monthRange(reference.year, reference.month);
    if (same(period, reference) || range.start > today || baseline.start > today || reference.year < 1900) return invalid;
    let throughDay = null;
    if (same(current, period) || same(current, reference)) {
        throughDay = Math.min(today.getUTCDate(), range.end.getUTCDate(), baseline.end.getUTCDate());
        range.end.setUTCDate(throughDay);
        baseline.end.setUTCDate(throughDay);
    }
    return { period, range, reference, baseline, throughDay };
}

module.exports = { comparisonPeriods };
