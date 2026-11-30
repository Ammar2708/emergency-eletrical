import assert from 'node:assert/strict';
import {
  cleanAddressQuery,
  countryFromText,
  prepareAddressQuery,
  rankAddressCandidates,
} from '../_shared/addressQuery.ts';
import { fetchAddressProvider } from '../_shared/searchAddress.ts';
import type { Runtime } from '../_shared/auth.ts';

const company = { lat: 25.2048, lng: 55.2708 };
const samples = [
  {
    input: 'Church LnLondon, Uk',
    text: 'Church Lane London',
    country: 'GB',
    label: 'Church Lane, London, England, United Kingdom',
    lat: 51.5,
    lng: -0.13,
  },
  {
    input: 'church lane london uk',
    text: 'church lane london',
    country: 'GB',
    label: 'Church Lane, London, England, United Kingdom',
    lat: 51.5,
    lng: -0.13,
  },
  {
    input: 'chruch lane, london, uk',
    text: 'Church lane, london',
    country: 'GB',
    label: 'Church Lane, London, England, United Kingdom',
    lat: 51.5,
    lng: -0.13,
  },
  {
    input: 'church lane, london',
    text: 'church lane, london',
    country: 'GB',
    label: 'Church Lane, London, England, United Kingdom',
    lat: 51.5,
    lng: -0.13,
  },
  {
    input: 'Sheikh Zayed Road Dubai',
    text: 'Sheikh Zayed Road Dubai',
    country: 'AE',
    label: 'Sheikh Zayed Road, Dubai, United Arab Emirates',
    lat: 25.2,
    lng: 55.27,
  },
  {
    input: 'Al Majaz Sharjah',
    text: 'Al Majaz Sharjah',
    country: 'AE',
    label: 'Al Majaz, Sharjah, United Arab Emirates',
    lat: 25.32,
    lng: 55.38,
  },
];
const unrelated = [
  { label: 'Uki, New South Wales, Australia', lat: -28.42, lng: 153.33 },
  { label: 'Ukatjupu, Northern Territory, Australia', lat: -25.2, lng: 130.7 },
  { label: 'Ukaka, Northern Territory, Australia', lat: -24.7, lng: 131.2 },
  { label: 'Church Lane, Sydney, Australia', lat: -33.86, lng: 151.2 },
  { label: 'London, Ontario, Canada', lat: 42.98, lng: -81.24 },
  { label: 'Sheikh Zayed Road, Abu Dhabi, United Arab Emirates', lat: 24.45, lng: 54.38 },
];

Deno.test('query cleaning splits joined words, spaces commas and expands all supported street abbreviations', () => {
  assert.equal(cleanAddressQuery('  Church   LnLondon,Uk  '), 'Church Lane London, Uk');
  assert.equal(cleanAddressQuery('Church Ln.London, U.K.'), 'Church Lane London, U.K.');
  assert.equal(
    cleanAddressQuery('Oak St,Elm Rd,Pine Ave,Park Blvd,River Dr'),
    'Oak Street, Elm Road, Pine Avenue, Park Boulevard, River Drive',
  );
});

for (const sample of samples) {
  Deno.test(`quality: ${sample.input} keeps only relevant results in ${sample.country}`, () => {
    const prepared = prepareAddressQuery(sample.input, company);
    assert.equal(prepared.text, sample.text);
    assert.equal(prepared.country, sample.country === 'AE' ? null : sample.country);
    const rows = rankAddressCandidates([...unrelated, sample], prepared);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].label, sample.label);
    assert.equal(countryFromText(rows[0].label), sample.country);
    if (sample.country === 'GB') assert.deepEqual(prepared.bias, { lat: 51.5074, lng: -0.1278 });
  });

  for (const provider of ['photon', 'openrouteservice', 'mygeocode'] as const) {
    Deno.test(`${provider}: ${sample.input} sends cleaned text/country and filters hostile or ignored provider filters`, async () => {
      let request: Request | null = null;
      const runtime: Runtime = {
        now: () => 0,
        env: (name) => name === 'ORS_API_KEY' ? 'private-test-key' : undefined,
        fetch: (input, init) => {
          request = new Request(input, init);
          const rows = [...unrelated, sample];
          const payload = provider === 'mygeocode'
            ? { suggestions: rows.map((row) => ({ text: row.label, lat: row.lat, lon: row.lng })) }
            : {
              features: rows.map((row) => ({
                properties: { label: row.label },
                geometry: { type: 'Point', coordinates: [row.lng, row.lat] },
              })),
            };
          return Promise.resolve(new Response(JSON.stringify(payload), { status: 200 }));
        },
      };
      const result = await fetchAddressProvider(provider, {
        query: sample.input,
        bias: company,
        country: null,
      }, runtime);
      assert.equal(result.length, 1);
      assert.equal(result[0].label, sample.label);
      const url = new URL(request!.url);
      assert.equal(url.searchParams.get(provider === 'openrouteservice' ? 'text' : 'q'), sample.text);
      assert.equal(
        url.searchParams.get(
          provider === 'photon'
            ? 'countrycode'
            : provider === 'openrouteservice'
            ? 'boundary.country'
            : 'countries',
        ),
        sample.country === 'AE' ? null : sample.country,
      );
      if (sample.country === 'GB') assert.ok(!url.search.includes('25.2048'));
    });
  }
}

Deno.test('country suffix aliases are removed in favor of filters and never become place prefixes', () => {
  for (
    const [suffix, code] of [
      ['U.K.', 'GB'],
      ['England', 'GB'],
      ['United Kingdom', 'GB'],
      ['U.A.E.', 'AE'],
      ['United Arab Emirates', 'AE'],
      ['USA', 'US'],
      ['US', 'US'],
      ['Pakistan', 'PK'],
      ['India', 'IN'],
      ['Australia', 'AU'],
      ['Canada', 'CA'],
    ]
  ) {
    const prepared = prepareAddressQuery(`Church Ln, ${suffix}`, company);
    assert.equal(prepared.text, 'Church Lane');
    assert.equal(prepared.country, code);
    assert.equal(prepared.bias, null);
  }
  assert.equal(prepareAddressQuery('Uki', company).country, null);
  assert.equal(prepareAddressQuery('Church LaneLondon, UK', company, 'AE').country, 'GB');
});

Deno.test('named or unresolved cities override the company focus without treating a street name as a city', () => {
  assert.equal(prepareAddressQuery('London Road Dubai', company).city?.name, 'Dubai');
  assert.equal(prepareAddressQuery('London Road, Reading', company).city, null);
  assert.equal(prepareAddressQuery('London Road, Reading', company).bias, null);
  assert.equal(prepareAddressQuery('Church Lane Reading', company).bias, null);
  assert.equal(prepareAddressQuery('Church Lane, Canada', company).bias, null);
  assert.deepEqual(prepareAddressQuery('Unqualified building', company).bias, company);
});

Deno.test('ranking prefers exact street/city, rejects less-than-half matches, and does not accept short fragments', () => {
  const query = prepareAddressQuery('Church Lane London UK', company);
  const exact = { label: 'Church Lane, London, United Kingdom', lat: 51.5, lng: -0.13 };
  const lessExact = { label: 'Church Street, London, United Kingdom', lat: 51.51, lng: -0.12 };
  assert.deepEqual(rankAddressCandidates([lessExact, ...unrelated, exact], query), [exact, lessExact]);
  const general = prepareAddressQuery('redwood riverside industrial park', null);
  assert.equal(
    rankAddressCandidates([{ label: 'Redwood, Australia', lat: -27, lng: 153 }], general).length,
    0,
  );
  assert.equal(
    rankAddressCandidates(unrelated, prepareAddressQuery('Church LnLondon, Uk', company)).length,
    0,
  );
});
