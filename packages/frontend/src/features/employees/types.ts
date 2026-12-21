export type Employee = {
    _id?: string;
    employee_code?: string;
    full_name: string;
    // Flat fields (mapped từ contact object của backend)
    email?: string;
    phone?: string;
    // Nested contact object từ backend
    contact?: {
        phone?: string;
        email?: string;
        permanent_address?: string;
        current_address?: string;
    };
    department?: string;
    position?: string;
    status?: 'Active' | 'Inactive' | 'Terminated';
    hire_date?: string;
    gender?: string;
    avatar?: string;
    date_of_birth?: string;
    place_of_birth?: string;
    identity?: { number?: string; issue_date?: string; issue_place?: string };
    insurance?: { tax_code?: string; social_insurance?: string; health_insurance?: string };
    bank_accounts?: { bank_name: string; account_number: string; is_primary?: boolean }[];
    face_data?: unknown[];
    account?: { username?: string; password?: string; roles?: string[]; role?: string };
};
