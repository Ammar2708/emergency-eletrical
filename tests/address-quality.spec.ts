import { expect, test } from '@playwright/test';
import { taskFixtures } from './helpers/taskFixtures';

const cases = [
  { query: 'Church LnLondon, Uk', sent: 'Church Lane London, Uk', label: 'Church Lane, London, England, United Kingdom', lat: 51.5, lng: -0.13 },
  { query: 'church lane london uk', sent: 'church lane london uk', label: 'Church Lane, London, England, United Kingdom', lat: 51.5, lng: -0.13 },
  { query: 'chruch lane, london, uk', sent: 'Church lane, london, uk', label: 'Church Lane, London, England, United Kingdom', lat: 51.5, lng: -0.13 },
  { query: 'church lane, london', sent: 'church lane, london', label: 'Church Lane, London, England, United Kingdom', lat: 51.5, lng: -0.13 },
  { query: 'Sheikh Zayed Road Dubai', sent: 'Sheikh Zayed Road Dubai', label: 'Sheikh Zayed Road, Dubai, United Arab Emirates', lat: 25.2, lng: 55.27 },
  { query: 'Al Majaz Sharjah', sent: 'Al Majaz Sharjah', label: 'Al Majaz, Sharjah, United Arab Emirates', lat: 25.32, lng: 55.38 },
];

for (const item of cases) {
  test(`client quality without showing the answering provider: ${item.query}`, async ({ page }) => {
    const fixture = await taskFixtures(page);
    fixture.state.addressProvider = 'mygeocode';
    fixture.state.addressSuggestions = [
      { label: 'Uki, NSW, Australia', lat: -28.42, lng: 153.33 },
      { label: 'Ukatjupu, NT, Australia', lat: -25.2, lng: 130.7 },
      { label: 'Ukaka, NT, Australia', lat: -24.7, lng: 131.2 },
      { label: 'Church Lane, Sydney, Australia', lat: -33.86, lng: 151.2 },
      { label: item.label, lat: item.lat, lng: item.lng },
    ];
    await fixture.signIn();
    await page.goto('/tasks/new');
    const input = page.getByRole('textbox', { name: 'Site address', exact: true });
    await input.fill(item.query);
    const suggestion = page.getByRole('button', { name: `Use address ${item.label}`, exact: true });
    await expect(suggestion).toBeVisible();
    await expect(page.getByRole('button', { name: /^Use address / })).toHaveCount(1);
    await expect(page.getByRole('link', { name: 'OpenStreetMap contributors', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'My Geocode', exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Photon', exact: true })).toHaveCount(0);
    expect(fixture.calls('address')[0].body.query).toBe(item.sent);
    await expect(input).toHaveValue(item.query);
    await suggestion.click();
    await expect(input).toHaveValue(item.label);
    await expect(page.getByText('Location selected', { exact: true })).toBeVisible();
  });
}
