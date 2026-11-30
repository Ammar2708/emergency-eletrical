// Pure shared code: used in both the Edge Function and the client. No queries,
// labels or coordinates are logged here, and no provider is called by this file.
export type SearchPoint = { lat: number; lng: number };
export type AddressQuery = {
  text: string;
  country: string | null;
  detectedCountry: string | null;
  bias: SearchPoint | null;
  city: { name: string; country: string; point: SearchPoint } | null;
  locality: string | null;
  words: string[];
  streetWords: string[];
  streetPhrase: string;
};

export const COUNTRY_ALIASES: Record<string, string[]> = {
  GB: [
    'UK',
    'U.K.',
    'U.K',
    'U K',
    'GBR',
    'United Kingdom',
    'Great Britain',
    'Britain',
    'England',
    'Scotland',
    'Wales',
    'Northern Ireland',
  ],
  AE: ['UAE', 'U.A.E.', 'U.A.E', 'U A E', 'ARE', 'United Arab Emirates', 'Emirates'],
  US: ['USA', 'U.S.A.', 'U.S.A', 'U.S.', 'U.S', 'United States', 'United States of America', 'America'],
  PK: ['PAK', 'Pakistan'],
  IN: ['IND', 'India'],
  AU: ['AUS', 'Australia'],
  NZ: ['NZL', 'New Zealand'],
  CA: ['CAN', 'Canada'],
  IE: ['IRL', 'Ireland'],
  DE: ['DEU', 'Germany', 'Deutschland'],
  FR: ['FRA', 'France'],
  ES: ['ESP', 'Spain'],
  IT: ['ITA', 'Italy'],
  PT: ['PRT', 'Portugal'],
  NL: ['NLD', 'Netherlands', 'Holland'],
  BE: ['BEL', 'Belgium'],
  CH: ['CHE', 'Switzerland'],
  AT: ['AUT', 'Austria'],
  SE: ['SWE', 'Sweden'],
  NO: ['NOR', 'Norway'],
  DK: ['DNK', 'Denmark'],
  FI: ['FIN', 'Finland'],
  IS: ['ISL', 'Iceland'],
  PL: ['POL', 'Poland'],
  CZ: ['CZE', 'Czechia', 'Czech Republic'],
  SK: ['SVK', 'Slovakia'],
  HU: ['HUN', 'Hungary'],
  RO: ['ROU', 'Romania'],
  BG: ['BGR', 'Bulgaria'],
  GR: ['GRC', 'Greece'],
  CY: ['CYP', 'Cyprus'],
  MT: ['MLT', 'Malta'],
  TR: ['TUR', 'Turkey', 'Türkiye'],
  RU: ['RUS', 'Russia', 'Russian Federation'],
  UA: ['UKR', 'Ukraine'],
  BY: ['BLR', 'Belarus'],
  EE: ['EST', 'Estonia'],
  LV: ['LVA', 'Latvia'],
  LT: ['LTU', 'Lithuania'],
  RS: ['SRB', 'Serbia'],
  HR: ['HRV', 'Croatia'],
  SI: ['SVN', 'Slovenia'],
  BA: ['BIH', 'Bosnia and Herzegovina'],
  AL: ['ALB', 'Albania'],
  ME: ['MNE', 'Montenegro'],
  MK: ['MKD', 'North Macedonia'],
  SA: ['SAU', 'Saudi Arabia'],
  OM: ['OMN', 'Oman'],
  QA: ['QAT', 'Qatar'],
  BH: ['BHR', 'Bahrain'],
  KW: ['KWT', 'Kuwait'],
  YE: ['YEM', 'Yemen'],
  JO: ['JOR', 'Jordan'],
  LB: ['LBN', 'Lebanon'],
  IQ: ['IRQ', 'Iraq'],
  IR: ['IRN', 'Iran'],
  SY: ['SYR', 'Syria'],
  IL: ['ISR', 'Israel'],
  PS: ['PSE', 'Palestine'],
  AF: ['AFG', 'Afghanistan'],
  BD: ['BGD', 'Bangladesh'],
  LK: ['LKA', 'Sri Lanka'],
  NP: ['NPL', 'Nepal'],
  BT: ['BTN', 'Bhutan'],
  MV: ['MDV', 'Maldives'],
  CN: ['CHN', 'China', 'People’s Republic of China'],
  HK: ['HKG', 'Hong Kong'],
  TW: ['TWN', 'Taiwan'],
  MO: ['MAC', 'Macao', 'Macau'],
  JP: ['JPN', 'Japan'],
  KR: ['KOR', 'South Korea', 'Republic of Korea'],
  KP: ['PRK', 'North Korea'],
  SG: ['SGP', 'Singapore'],
  MY: ['MYS', 'Malaysia'],
  ID: ['IDN', 'Indonesia'],
  PH: ['PHL', 'Philippines'],
  TH: ['THA', 'Thailand'],
  VN: ['VNM', 'Vietnam', 'Viet Nam'],
  KH: ['KHM', 'Cambodia'],
  LA: ['LAO', 'Laos'],
  MM: ['MMR', 'Myanmar', 'Burma'],
  MN: ['MNG', 'Mongolia'],
  KZ: ['KAZ', 'Kazakhstan'],
  UZ: ['UZB', 'Uzbekistan'],
  GE: ['GEO', 'Georgia'],
  AM: ['ARM', 'Armenia'],
  AZ: ['AZE', 'Azerbaijan'],
  EG: ['EGY', 'Egypt'],
  MA: ['MAR', 'Morocco'],
  DZ: ['DZA', 'Algeria'],
  TN: ['TUN', 'Tunisia'],
  LY: ['LBY', 'Libya'],
  SD: ['SDN', 'Sudan'],
  SS: ['SSD', 'South Sudan'],
  ET: ['ETH', 'Ethiopia'],
  KE: ['KEN', 'Kenya'],
  UG: ['UGA', 'Uganda'],
  TZ: ['TZA', 'Tanzania'],
  RW: ['RWA', 'Rwanda'],
  GH: ['GHA', 'Ghana'],
  NG: ['NGA', 'Nigeria'],
  ZA: ['ZAF', 'South Africa'],
  ZM: ['ZMB', 'Zambia'],
  ZW: ['ZWE', 'Zimbabwe'],
  BW: ['BWA', 'Botswana'],
  NA: ['NAM', 'Namibia'],
  MU: ['MUS', 'Mauritius'],
  SC: ['SYC', 'Seychelles'],
  BR: ['BRA', 'Brazil'],
  AR: ['ARG', 'Argentina'],
  CL: ['CHL', 'Chile'],
  CO: ['COL', 'Colombia'],
  PE: ['PER', 'Peru'],
  VE: ['VEN', 'Venezuela'],
  UY: ['URY', 'Uruguay'],
  PY: ['PRY', 'Paraguay'],
  BO: ['BOL', 'Bolivia'],
  EC: ['ECU', 'Ecuador'],
  MX: ['MEX', 'Mexico'],
  CR: ['CRI', 'Costa Rica'],
  PA: ['PAN', 'Panama'],
  GT: ['GTM', 'Guatemala'],
  HN: ['HND', 'Honduras'],
  NI: ['NIC', 'Nicaragua'],
  SV: ['SLV', 'El Salvador'],
  CU: ['CUB', 'Cuba'],
  DO: ['DOM', 'Dominican Republic'],
  HT: ['HTI', 'Haiti'],
  JM: ['JAM', 'Jamaica'],
  TT: ['TTO', 'Trinidad and Tobago'],
  BS: ['BHS', 'Bahamas'],
};

const ABBREVIATIONS: Record<string, string> = {
  ln: 'Lane',
  st: 'Street',
  rd: 'Road',
  ave: 'Avenue',
  blvd: 'Boulevard',
  dr: 'Drive',
};
const STREET_TYPES = new Set(Object.values(ABBREVIATIONS).map((word) => word.toLowerCase()));
const STOP_WORDS = new Set([
  'a',
  'an',
  'the',
  'of',
  'and',
  'at',
  'in',
  'on',
  'near',
  'al',
  'el',
  'de',
  'la',
  'le',
  'del',
  'bin',
  'ibn',
  ...STREET_TYPES,
]);

export function cleanAddressQuery(query: string): string {
  return query.normalize('NFKC').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/\b(ln|st|rd|ave|blvd|dr)\b\.?/gi, (word) => ABBREVIATIONS[word.replace('.', '').toLowerCase()])
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/\bchruch(?=\s+(?:lane|street|road|avenue|boulevard|drive)\b)/gi, 'Church')
    .replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').replace(/(?:,\s*){2,}/g, ', ').trim();
}

function normalized(text: string): string {
  return cleanAddressQuery(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
}

export function meaningfulWords(text: string): string[] {
  return [...new Set(normalized(text).split(' ').filter((word) => word && !STOP_WORDS.has(word)))];
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
const countries = Object.entries(COUNTRY_ALIASES).flatMap(([code, aliases]) =>
  [code, ...aliases].map((alias) => ({ code, alias }))
)
  .sort((a, b) => b.alias.length - a.alias.length);
const countrySuffixes = countries.map(({ code, alias }) => ({
  code,
  pattern: new RegExp(`(?:^|[\\s,])${escapeRegex(alias)}[\\s.,]*$`, 'iu'),
}));

export function countryFromText(text: string): string | null {
  const compact = text.toUpperCase().replace(/[.\s]/g, '');
  if (COUNTRY_ALIASES[compact]) return compact;
  for (const { code, pattern } of countrySuffixes) if (pattern.test(text.trim())) return code;
  return null;
}

// Common, unambiguous locality defaults. Explicit country tokens take priority.
// Other comma-qualified cities disable the company bias rather than inventing
// a city location. Extend this table for the company's additional service areas.
const CITIES: [string, string, number, number][] = [
  ['Abu Dhabi', 'AE', 24.4539, 54.3773],
  ['Dubai', 'AE', 25.2048, 55.2708],
  ['Sharjah', 'AE', 25.3463, 55.4209],
  ['Ajman', 'AE', 25.4052, 55.5136],
  ['Al Ain', 'AE', 24.2075, 55.7447],
  ['Fujairah', 'AE', 25.1288, 56.3265],
  ['Ras Al Khaimah', 'AE', 25.7895, 55.9432],
  ['Umm Al Quwain', 'AE', 25.5647, 55.5552],
  ['London', 'GB', 51.5074, -0.1278],
  ['Manchester', 'GB', 53.4808, -2.2426],
  ['Birmingham', 'GB', 52.4862, -1.8904],
  ['Edinburgh', 'GB', 55.9533, -3.1883],
  ['Glasgow', 'GB', 55.8642, -4.2518],
  ['Bristol', 'GB', 51.4545, -2.5879],
  ['New York', 'US', 40.7128, -74.006],
  ['Los Angeles', 'US', 34.0522, -118.2437],
  ['Chicago', 'US', 41.8781, -87.6298],
  ['Washington', 'US', 38.9072, -77.0369],
  ['San Francisco', 'US', 37.7749, -122.4194],
  ['Karachi', 'PK', 24.8607, 67.0011],
  ['Lahore', 'PK', 31.5204, 74.3587],
  ['Islamabad', 'PK', 33.6844, 73.0479],
  ['Mumbai', 'IN', 19.076, 72.8777],
  ['Delhi', 'IN', 28.6139, 77.209],
  ['Bengaluru', 'IN', 12.9716, 77.5946],
  ['Bangalore', 'IN', 12.9716, 77.5946],
  ['Chennai', 'IN', 13.0827, 80.2707],
  ['Hyderabad', 'IN', 17.385, 78.4867],
  ['Sydney', 'AU', -33.8688, 151.2093],
  ['Melbourne', 'AU', -37.8136, 144.9631],
  ['Brisbane', 'AU', -27.4698, 153.0251],
  ['Auckland', 'NZ', -36.8509, 174.7645],
  ['Wellington', 'NZ', -41.2866, 174.7756],
  ['Toronto', 'CA', 43.6532, -79.3832],
  ['Vancouver', 'CA', 49.2827, -123.1207],
  ['London', 'CA', 42.9849, -81.2453],
  ['Paris', 'FR', 48.8566, 2.3522],
  ['Berlin', 'DE', 52.52, 13.405],
  ['Dublin', 'IE', 53.3498, -6.2603],
  ['Madrid', 'ES', 40.4168, -3.7038],
  ['Rome', 'IT', 41.9028, 12.4964],
  ['Amsterdam', 'NL', 52.3676, 4.9041],
  ['Singapore', 'SG', 1.3521, 103.8198],
  ['Tokyo', 'JP', 35.6762, 139.6503],
  ['Bangkok', 'TH', 13.7563, 100.5018],
  ['Riyadh', 'SA', 24.7136, 46.6753],
  ['Jeddah', 'SA', 21.4858, 39.1925],
  ['Doha', 'QA', 25.2854, 51.531],
  ['Muscat', 'OM', 23.588, 58.3829],
  ['Manama', 'BH', 26.2285, 50.586],
  ['Kuwait City', 'KW', 29.3759, 47.9774],
  ['Cairo', 'EG', 30.0444, 31.2357],
  ['Istanbul', 'TR', 41.0082, 28.9784],
  ['Cape Town', 'ZA', -33.9249, 18.4241],
].sort((a, b) => String(b[0]).length - String(a[0]).length) as [string, string, number, number][];

export function prepareAddressQuery(
  raw: string,
  defaultBias: SearchPoint | null = null,
  defaultCountry: string | null = null,
): AddressQuery {
  let text = cleanAddressQuery(raw);
  let detectedCountry: string | null = null;
  for (const { code, pattern } of countrySuffixes) {
    const match = pattern.exec(text);
    if (match) {
      detectedCountry = code;
      text = text.slice(0, match.index).replace(/[\s,]+$/g, '');
      break;
    }
  }
  const padded = ` ${normalized(text)} `;
  const segments = text.split(',').map((part) => part.trim()).filter(Boolean);
  const foundCity = CITIES.map((entry) => ({
    entry,
    position: padded.lastIndexOf(` ${normalized(entry[0])} `),
  }))
    .filter(({ entry, position }) =>
      position >= 0 && (!detectedCountry || detectedCountry === entry[1]) &&
      (segments.length < 2 || ` ${normalized(segments.at(-1)!)} `.includes(` ${normalized(entry[0])} `)) &&
      !STREET_TYPES.has(padded.slice(position + normalized(entry[0]).length + 2).split(' ')[0])
    )
    .sort((a, b) => b.position - a.position)[0]?.entry;
  const city = foundCity
    ? { name: foundCity[0], country: foundCity[1], point: { lat: foundCity[2], lng: foundCity[3] } }
    : null;
  const locality = city?.name ?? (segments.length > 1 ? segments.at(-1)! : null);
  const words = meaningfulWords(text);
  const localityWords = new Set(locality ? meaningfulWords(locality) : []);
  const streetWords = words.filter((word) => !localityWords.has(word));
  const tokens = normalized(text).split(' ');
  const streetTypeIndex = tokens.findIndex((word) => STREET_TYPES.has(word));
  const hasUnresolvedCity = segments.length > 1 ||
    (streetTypeIndex >= 0 && streetTypeIndex < tokens.length - 1);
  const streetPhrase = streetTypeIndex >= 0
    ? tokens.slice(0, streetTypeIndex + 1).join(' ')
    : streetWords.join(' ');
  return {
    text,
    detectedCountry,
    country: detectedCountry ?? (city?.country === 'AE' ? null : city?.country) ??
      (defaultCountry ? countryFromText(defaultCountry) ?? defaultCountry : null),
    bias: city?.point ?? (detectedCountry || hasUnresolvedCity ? null : defaultBias),
    city,
    locality,
    words,
    streetWords,
    streetPhrase,
  };
}

export type AddressCandidate = {
  label: string;
  lat: number;
  lng: number;
  countryCode?: string | null;
  street?: string;
  city?: string;
};
function distanceKm(a: SearchPoint, b: SearchPoint): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(a.lat - b.lat);
  const dLng = radians(a.lng - b.lng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function rankAddressCandidates<T extends AddressCandidate>(candidates: T[], query: AddressQuery): T[] {
  if (!query.words.length) return [];
  const localityWords = query.locality ? meaningfulWords(query.locality) : [];
  const seen = new Set<string>();
  return candidates.map((candidate, index) => {
    const label = normalized(candidate.label);
    const labelWords = new Set(label.split(' '));
    // Whole words only: UK must never match Uki/Ukatjupu/Ukaka. Permit a prefix
    // only for the final, unfinished word of at least four letters.
    const matches = (word: string) =>
      labelWords.has(word) ||
      (word === query.words.at(-1) && word.length >= 4 && !query.locality &&
        [...labelWords].some((part) => part.startsWith(word)));
    const count = query.words.filter(matches).length;
    const country = candidate.countryCode
      ? countryFromText(candidate.countryCode)
      : countryFromText(candidate.label);
    const nearCity = query.city ? distanceKm(candidate, query.city.point) <= 200 : false;
    if (query.country && ((country && country !== query.country) || (!country && !nearCity))) return null;
    if (query.city && !nearCity) return null;
    if (count < Math.ceil(query.words.length / 2)) return null;
    if (localityWords.length && !localityWords.every((word) => labelWords.has(word))) return null;
    if (query.streetWords.length && !query.streetWords.some(matches)) return null;
    const identity = JSON.stringify([label, candidate.lat, candidate.lng]);
    if (seen.has(identity)) return null;
    seen.add(identity);
    const exactStreet = Boolean(
      query.streetPhrase &&
        ` ${normalized(candidate.street ?? candidate.label)} `.includes(` ${query.streetPhrase} `),
    );
    const exactCity = localityWords.length > 0 && localityWords.every((word) => labelWords.has(word));
    return {
      candidate,
      count,
      countryMatch: country === query.country ? 1 : 0,
      exact: Number(exactStreet && exactCity),
      index,
      distance: query.bias ? distanceKm(candidate, query.bias) : 0,
    };
  }).filter((row) => row !== null).sort((a, b) =>
    b.countryMatch - a.countryMatch || b.exact - a.exact || b.count - a.count || a.distance - b.distance ||
    a.index - b.index
  )
    .map((row) => row.candidate);
}
