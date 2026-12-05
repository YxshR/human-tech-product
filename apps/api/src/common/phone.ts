/**
 * One stored form per phone number, so a number typed as "98765 43210", "098765 43210" or "+91 98765 43210" is the same
 * candidate (the duplicate check compares this form). Separators go; an Indian mobile number gets its +91. Anything else
 * (another country, a landline with an area code) keeps its digits and its leading + as typed.
 */
export const normalisePhone = (p: string): string => {
  const s = p.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
  if (/^[6-9]\d{9}$/.test(s)) return `+91${s}`;
  if (/^0[6-9]\d{9}$/.test(s)) return `+91${s.slice(1)}`;
  if (/^91[6-9]\d{9}$/.test(s)) return `+${s}`;
  return s;
};
