'use strict';

// Historical defaults for callers without a period. Payroll always supplies a period.
// For 2026, use the resident salary schedule in Law 109/2025/QH15 and
// Resolution 110/2025/UBTVQH15. Region I is the default workplace region.
function rulesForPeriod({ year, month, region = 1 }) {
    if (!(year >= 2026)) return STATUTORY_CONFIG;
    const minimum = [5_310_000, 4_730_000, 4_140_000, 3_700_000][Number(region) - 1];
    if (!minimum) throw new Error('Insurance region must be 1, 2, 3 or 4');
    return {
        SOCIAL_HEALTH_CEILING: year > 2026 || month >= 7 ? 50_600_000 : 46_800_000,
        UNEMPLOYMENT_CEILING: 20 * minimum,
        RELIEF: { PERSONAL: 15_500_000, DEPENDENT: 6_200_000 },
        PIT_BRACKETS: [
            { max: 10_000_000, rate: 0.05 },
            { max: 30_000_000, rate: 0.10 },
            { max: 60_000_000, rate: 0.20 },
            { max: 100_000_000, rate: 0.30 },
            { max: Infinity, rate: 0.35 },
        ],
    };
}

const STATUTORY_CONFIG = {
    // Tran dong BHXH, BHYT (20 lan muc luong co so, mac dinh 36.000.000 VND)
    SOCIAL_HEALTH_CEILING: 36_000_000,
    // Tran dong BHTN (20 lan luong toi thieu vung 1)
    UNEMPLOYMENT_CEILING: 99_200_000,

    // Ty le trich nop nguoi lao dong
    RATES: {
        SOCIAL: 0.08,        // BHXH 8.0%
        HEALTH: 0.015,       // BHYT 1.5%
        UNEMPLOYMENT: 0.01,  // BHTN 1.0%
    },

    // Muc giam tru gia canh theo NQ 954/2020/UBTVQH14
    RELIEF: {
        PERSONAL: 11_000_000, // 11M / thang cho ban than
        DEPENDENT: 4_400_000,  // 4.4M / thang cho moi nguoi phu thuoc
    },

    // Bieu thue luy tien 7 bac TT 111/2013/TT-BTC
    PIT_BRACKETS: [
        { max: 5_000_000, rate: 0.05 },
        { max: 10_000_000, rate: 0.10 },
        { max: 18_000_000, rate: 0.15 },
        { max: 32_000_000, rate: 0.20 },
        { max: 52_000_000, rate: 0.25 },
        { max: 80_000_000, rate: 0.30 },
        { max: Infinity, rate: 0.35 },
    ],
};

/**
 * Tinh cac khoan bao hiem bat buoc theo luat dinh (nguoi lao dong dong)
 * @param {number} insurableSalary Muc luong can cu dong bao hiem (thuong la luong co ban hop dong)
 * @param {Object} [overrides] Tuy chon cau hinh override
 * @returns {Object} Chi tiet trich nop BHXH, BHYT, BHTN va tong cong
 */
function calculateStatutoryInsurance(insurableSalary, overrides = {}) {
    const base = Number(insurableSalary) || 0;
    if (base <= 0) {
        return {
            insurable_salary: 0,
            social_insurance: 0,
            health_insurance: 0,
            unemployment_insurance: 0,
            total_insurance: 0,
        };
    }

    const rules = rulesForPeriod(overrides);
    const shCeiling = overrides.social_health_ceiling ?? rules.SOCIAL_HEALTH_CEILING;
    const unCeiling = overrides.unemployment_ceiling ?? rules.UNEMPLOYMENT_CEILING;

    const shSalary = Math.min(base, shCeiling);
    const unSalary = Math.min(base, unCeiling);

    const social_insurance = Math.round(shSalary * STATUTORY_CONFIG.RATES.SOCIAL);
    const health_insurance = Math.round(shSalary * STATUTORY_CONFIG.RATES.HEALTH);
    const unemployment_insurance = Math.round(unSalary * STATUTORY_CONFIG.RATES.UNEMPLOYMENT);
    const total_insurance = social_insurance + health_insurance + unemployment_insurance;

    return {
        insurable_salary: base,
        social_insurance,
        health_insurance,
        unemployment_insurance,
        total_insurance,
    };
}

/**
 * Tính thuế thu nhập cá nhân theo biểu lũy tiến của kỳ lương.
 * @param {number} grossSalary Tong thu nhap gop
 * @param {Object} params Tham so giam tru va mien thue
 * @returns {Object} Chi tiet tinh thue TNCN
 */
function calculatePersonalIncomeTax(grossSalary, params = {}) {
    const gross = Number(grossSalary) || 0;
    const nonTaxableAllowance = Number(params.non_taxable_allowance) || 0;
    const insuranceDeduction = Number(params.insurance_deduction) || 0;
    const dependentsCount = Number(params.dependents_count) || 0;
    const rules = rulesForPeriod(params);
    const personalRelief = params.personal_relief ?? rules.RELIEF.PERSONAL;
    const dependentRelief = dependentsCount * (params.dependent_relief ?? rules.RELIEF.DEPENDENT);

    // Thu nhap chiu thue = Gross - Khoan phu cap mien thue
    const exemptWages = params.year >= 2026 ? Number(params.exempt_wages || 0) : 0;
    const taxableIncome = Math.max(0, gross - nonTaxableAllowance - exemptWages);

    // Tong cac khoan giam tru = Bao hiem bat buoc + Giam tru ban than + Giam tru nguoi phu thuoc
    const totalRelief = insuranceDeduction + personalRelief + dependentRelief;

    // Thu nhap tinh thue (Assessable income)
    const assessableIncome = Math.max(0, taxableIncome - totalRelief);

    if (assessableIncome <= 0) {
        return {
            gross_salary: gross,
            non_taxable_allowance: nonTaxableAllowance,
            exempt_wages: exemptWages,
            taxable_income: taxableIncome,
            personal_relief: personalRelief,
            dependent_relief: dependentRelief,
            dependents_count: dependentsCount,
            insurance_deduction: insuranceDeduction,
            total_relief: totalRelief,
            assessable_income: 0,
            pit_amount: 0,
            brackets_breakdown: [],
        };
    }

    let remaining = assessableIncome;
    let prevThreshold = 0;
    let pitAmount = 0;
    const bracketsBreakdown = [];

    for (let i = 0; i < rules.PIT_BRACKETS.length; i++) {
        const bracket = rules.PIT_BRACKETS[i];
        const bracketSpan = bracket.max - prevThreshold;
        const taxableInBracket = Math.min(remaining, bracketSpan);

        if (taxableInBracket > 0) {
            const taxForBracket = Math.round(taxableInBracket * bracket.rate);
            pitAmount += taxForBracket;
            bracketsBreakdown.push({
                bracket_level: i + 1,
                rate: bracket.rate,
                taxable_amount: taxableInBracket,
                tax_amount: taxForBracket,
            });
            remaining -= taxableInBracket;
        }

        if (remaining <= 0) break;
        prevThreshold = bracket.max;
    }

    return {
        gross_salary: gross,
        non_taxable_allowance: nonTaxableAllowance,
        exempt_wages: exemptWages,
        taxable_income: taxableIncome,
        personal_relief: personalRelief,
        dependent_relief: dependentRelief,
        dependents_count: dependentsCount,
        insurance_deduction: insuranceDeduction,
        total_relief: totalRelief,
        assessable_income: assessableIncome,
        pit_amount: pitAmount,
        brackets_breakdown: bracketsBreakdown,
    };
}

module.exports = {
    STATUTORY_CONFIG,
    calculateStatutoryInsurance,
    calculatePersonalIncomeTax,
};

