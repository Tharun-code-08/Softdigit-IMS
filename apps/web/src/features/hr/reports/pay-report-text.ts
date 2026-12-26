import type { PayReport } from '@/hooks/use-pay-reports';

export const PAY_REPORTS: Record<PayReport, { title: string; subtitle: string; to: string }> = {
  'salary-register': { title: 'Salary register', subtitle: 'Every payslip of the approved payroll runs, line by line.', to: '/hr/reports/salary-register' },
  'cost-by-shop': { title: 'Cost by shop', subtitle: 'What the pay of each shop costs, with what the company pays on top.', to: '/hr/reports/cost-by-shop' },
};
