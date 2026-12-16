/** ISO 3166-1 alpha-2 codes of current countries and territories. */
export const COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR ' +
  'BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ ' +
  'EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW ' +
  'GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY ' +
  'KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV ' +
  'MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY ' +
  'QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG ' +
  'TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

const KNOWN_CODES = new Set(COUNTRY_CODES);

// Legacy free-text values were typed in Spanish or English before the picker existed.
const LEGACY_NAME_LOCALES = ['es', 'en'];

export type CountryOption = { code: string; name: string };

/** Whether a stored country value is a known ISO code rather than legacy free text. */
export function isCountryCode(value: string): boolean {
  return KNOWN_CODES.has(value);
}

/** Countries with names in the given locale, sorted alphabetically for that locale. */
export function countryOptions(locale: string): CountryOption[] {
  const names = new Intl.DisplayNames([locale], { type: 'region' });
  return COUNTRY_CODES.map((code) => ({ code, name: names.of(code) ?? code })).sort((a, b) =>
    a.name.localeCompare(b.name, locale),
  );
}

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/** Filters options by name or code, ignoring case and accents. */
export function filterCountries(options: CountryOption[], query: string): CountryOption[] {
  const needle = fold(query.trim());
  if (!needle) return options;
  return options.filter(
    (option) => fold(option.name).includes(needle) || option.code.toLowerCase() === needle,
  );
}

/**
 * Resolves a stored country to its ISO code, matching legacy free text by name.
 *
 * @returns the ISO code, or `null` when the value names no known country
 */
export function resolveCountryCode(value: string, locale: string): string | null {
  if (isCountryCode(value)) return value;
  const needle = fold(value.trim());
  if (!needle) return null;
  for (const nameLocale of new Set([locale, ...LEGACY_NAME_LOCALES])) {
    const match = countryOptions(nameLocale).find((option) => fold(option.name) === needle);
    if (match) return match.code;
  }
  return null;
}
