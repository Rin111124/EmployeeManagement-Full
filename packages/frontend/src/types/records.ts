import type { Employee } from '@/features/employees/types';

export interface Allowance {
    name: string;
    amount: number;
}

export interface Department {
    _id: string;
    department_name: string;
    department_code?: string;
    description?: string;
    level: number;
    parent_id?: Department | string;
    manager_id?: Employee | string;
    default_allowances?: Allowance[];
    employee_count?: number;
    children?: Department[];
    forceOpen?: boolean;
}

export interface AttendanceRecord {
    _id: string;
    employee_id: Employee;
    employee_code?: string;
    work_date: string;
    check_in?: string;
    check_out?: string;
    status: string;
    worked_hours?: number;
    ot_hours?: number;
    late_minutes?: number;
    method?: string;
    device_id?: string;
    review_reason?: string;
    review_status?: string;
    is_offline?: boolean;
}

export interface Contract {
    _id: string;
    type: string;
    employee_id: Employee | string;
    template_id?: { _id: string; name?: string } | string;
    start_date: string;
    end_date?: string;
    base_salary: number;
    allowances?: Allowance[];
    status: string;
    createdAt?: string;
}

export interface Asset {
    _id: string;
    asset_name: string;
    name?: string;
    category: string;
    serial_number?: string;
    status: string;
    assigned_to?: Employee | string;
    assigned_date?: string;
    purchase_date?: string;
    purchase_cost?: number;
    warranty_until?: string;
    location?: string;
    notes?: string;
}

export interface EmployeeRequest {
    _id: string;
    employee_id: Employee;
    status: string;
    type: string;
    reason?: string;
    createdAt?: string;
    start_date?: string;
    end_date?: string;
    work_date?: string;
    date?: string;
    hours?: number;
    total_days?: number;
    leave_period?: string;
}

export interface PayrollRecord {
    _id: string;
    employee_id: Employee;
    month: number;
    year: number;
    total_work_hours: number;
    total_overtime_hours: number;
    basic_salary: number;
    overtime_salary: number;
    night_allowance?: number;
    allowance: number;
    gross_salary: number;
    insurance_deduction?: number;
    tax_deduction?: number;
    deduction: number;
    net_salary: number;
    status: string;
    generated_at?: string;
    calculation_details?: {
        paid_leave_hours?: number;
        statutory_insurance?: {
            social_insurance: number;
            health_insurance: number;
            unemployment_insurance: number;
            total_insurance: number;
        };
        pit_tax?: object;
        bank_payout?: {
            bank_name: string;
            account_number_masked: string;
            account_holder_name: string;
            encryption_algorithm?: string;
        };
        engine_breakdown?: { description: string; hours: number; multiplier: number; amount: number }[];
    };
}
