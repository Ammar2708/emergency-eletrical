import { expect,test } from '@playwright/test';
import { reportFixtures } from '../helpers/reportFixtures';
import { COMPANY_NAME } from '../../src/config/company';
import { isPublicSupabaseKey } from '../../src/lib/publicConfig';
import { validPassword } from '../../src/lib/passwordPolicy';

test('only publishable/anon client keys and supported passwords are accepted',()=>{
  const token=(role:string)=>`e30.${Buffer.from(JSON.stringify({role})).toString('base64url')}.test`;
  expect(isPublicSupabaseKey('sb_publishable_00000000000000000000000000000000')).toBe(true);
  expect(isPublicSupabaseKey(token('anon'))).toBe(true);
  for(const key of [token('service_role'),token('authenticated'),'sb_secret_test','unknown']) expect(isPublicSupabaseKey(key)).toBe(false);
  expect(validPassword('short')).toBe(false);expect(validPassword('a'.repeat(73))).toBe(false);
  expect(validPassword('safe-long-password')).toBe(true);
});

test('exported app works with CSP, blocks injected scripts and prints private reports',async({page})=>{
  const fixture=await reportFixtures(page);
  const failures:string[]=[];
  page.on('pageerror',(error)=>failures.push(error.message));
  const response=await page.goto('/sign-in');
  const headers=response!.headers();
  expect(headers['x-frame-options']).toBe('DENY');expect(headers['referrer-policy']).toBe('no-referrer');expect(headers['x-content-type-options']).toBe('nosniff');
  expect(headers['permissions-policy']).toContain('geolocation=(self)');
  expect(headers['content-security-policy']).toContain("script-src 'self'");
  expect(headers['content-security-policy']).not.toContain('unsafe-eval');
  expect(headers['content-security-policy']).toContain('connect-src \'self\' https://workforce-test.supabase.co wss://workforce-test.supabase.co');
  expect(headers['content-security-policy'].split('; ').find((rule) => rule.startsWith('img-src ')))
    .toBe("img-src 'self' data: blob: https://workforce-test.supabase.co https://tile.openstreetmap.org");
  await page.evaluate(()=>{
    const result={inlineRan:false,violations:[] as string[]};Object.assign(window,{securityProbe:result});
    document.addEventListener('securitypolicyviolation',(event)=>result.violations.push(event.effectiveDirective));
    const inline=document.createElement('script');inline.textContent='window.securityProbe.inlineRan=true';document.head.appendChild(inline);
    const external=document.createElement('script');external.src='https://blocked.example.com/injection.js';document.head.appendChild(external);
  });
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {securityProbe:{violations:string[]}}).securityProbe.violations.length)).toBe(2);
  expect(await page.evaluate(()=>(window as unknown as {securityProbe:{inlineRan:boolean}}).securityProbe.inlineRan)).toBe(false);
  await fixture.signIn();await page.goto('/reports');
  await expect(page.getByRole('table',{name:'All employees summary'})).toBeVisible();
  await page.getByRole('button',{name:'Choose employee',exact:true}).click();
  await page.getByRole('dialog').getByRole('radio',{name:'Report Alex Electrician',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'View report',exact:true}).click();
  let release!:()=>void;fixture.state.gate=new Promise<void>((resolve)=>{release=resolve;});
  const popupEvent=page.waitForEvent('popup');await page.getByRole('button',{name:'Export PDF',exact:true}).click();
  const popup=await popupEvent;await popup.evaluate(()=>{window.print=()=>{};});release();fixture.state.gate=null;
  await expect(popup.getByRole('heading',{name:COMPANY_NAME,exact:true})).toBeVisible();
  await expect(popup.getByRole('button',{name:'Print / Save as PDF',exact:true})).toBeVisible();
  await expect(popup.getByText('Test emergency lighting',{exact:true})).toBeVisible();await popup.close();
  expect(new URL(page.url()).search).toBe('');expect(page.url()).not.toContain('alex');expect(failures).toEqual([]);
});
