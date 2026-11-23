export const DEMO_AGENCY_HOSTING_MODES = Object.freeze([
  Object.freeze({ value: 'ocs_managed_dedicated', label: 'Gestionado por OCS · entorno dedicado por agencia' }),
  Object.freeze({ value: 'agency_managed_dedicated', label: 'Infraestructura propia · entorno dedicado por agencia' }),
]);

export const DEFAULT_DEMO_AGENCY_HOSTING_MODE = DEMO_AGENCY_HOSTING_MODES[0].value;

const LEGACY_MODES = new Map([
  ['SaaS hospedado por OCS', DEMO_AGENCY_HOSTING_MODES[0].value],
  ['Full Suite · infraestructura propia', DEMO_AGENCY_HOSTING_MODES[1].value],
  ...DEMO_AGENCY_HOSTING_MODES.map(({ value, label }) => [label, value]),
]);

export function normalizeDemoAgencyHostingMode(value) {
  if (DEMO_AGENCY_HOSTING_MODES.some(mode => mode.value === value)) return value;
  return LEGACY_MODES.get(value) || DEFAULT_DEMO_AGENCY_HOSTING_MODE;
}
