'use strict';

/**
 * Tax & Statutory Insurance Calculation Service (Vietnam Labor & Tax Law Compliant)
 * - Luat Bao hiem Xa hoi, Luat Bao hiem Y te, Luat Viec lam
 * - Thong tu 111/2013/TT-BTC (Bieu thue luy tien tung phan 7 bac)
 * - Nghi quyet 954/2020/UBTVQH14 (Giam tru gia canh 11M ban than, 4.4M nguoi phu thuoc)
 */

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

    const shCeiling = overrides.social_health_ceiling ?? STATUTORY_CONFIG.SOCIAL_HEALTH_CEILING;
    const unCeiling = overrides.unemployment_ceiling ?? STATUTORY_CONFIG.UNEMPLOYMENT_CEILING;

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
 * Tinh thue Thu nhap Ca nhan (TNCN) theo bieu thue luy tien tung phan 7 bac
 * @param {number} grossSalary Tong thu nhap gop
 * @param {Object} params Tham so giam tru va mien thue
 * @returns {Object} Chi tiet tinh thue TNCN
 */
function calculatePersonalIncomeTax(grossSalary, params = {}) {
    const gross = Number(grossSalary) || 0;
    const nonTaxableAllowance = Number(params.non_taxable_allowance) || 0;
    const insuranceDeduction = Number(params.insurance_deduction) || 0;
    const dependentsCount = Number(params.dependents_count) || 0;
    const personalRelief = params.personal_relief ?? STATUTORY_CONFIG.RELIEF.PERSONAL;
    const dependentRelief = dependentsCount * (params.dependent_relief ?? STATUTORY_CONFIG.RELIEF.DEPENDENT);

    // Thu nhap chiu thue = Gross - Khoan phu cap mien thue
    const taxableIncome = Math.max(0, gross - nonTaxableAllowance);

    // Tong cac khoan giam tru = Bao hiem bat buoc + Giam tru ban than + Giam tru nguoi phu thuoc
    const totalRelief = insuranceDeduction + personalRelief + dependentRelief;

    // Thu nhap tinh thue (Assessable income)
    const assessableIncome = Math.max(0, taxableIncome - totalRelief);

    if (assessableIncome <= 0) {
        return {
            gross_salary: gross,
            non_taxable_allowance: nonTaxableAllowance,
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

    for (let i = 0; i < STATUTORY_CONFIG.PIT_BRACKETS.length; i++) {
        const bracket = STATUTORY_CONFIG.PIT_BRACKETS[i];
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

