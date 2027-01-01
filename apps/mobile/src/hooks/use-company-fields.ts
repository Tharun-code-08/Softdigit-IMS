import { useMemo } from 'react';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { companyRules, type CompanyFieldsModule, type CompanyRules } from '@/lib/company-fields';

/**
 * What the company has decided about the forms of a module (rules in lib/company-fields): fields of its own, and standard ones
 * that it asks for or hides. While the settings have not loaded there are no rules: the form still saves, and the server names
 * what is missing. Given to the form as its `company`, a refusal is said in the words of the form, and the settings are read
 * again then: a field that was added a minute ago appears, and what was typed stays.
 */
export function useCompanyFields(module: CompanyFieldsModule): CompanyRules {
  const { data } = useMobileConfig({ passive: true });
  return useMemo(() => companyRules(data, module), [data, module]);
}
