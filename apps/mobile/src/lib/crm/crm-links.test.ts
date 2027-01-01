import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PHONE_APPS } from '@/lib/apps/manifest';
import { chatPage, crmRouteFor, dealPage, isCrmLink, leadCallPage, leadPage } from './crm-links';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const PAGES = path.resolve(__dirname, '..', '..', '..', 'app', '(app)', 'crm');
/** Whether a route of the CRM has a file: one of the tabs, or a page over them. */
const hasFile = (route: string) => {
  const name = route.split('?')[0].replace(/^\/crm\/?/, '') || 'index';
  return existsSync(path.join(PAGES, '(tabs)', `${name}.tsx`)) || existsSync(path.join(PAGES, `${name}.tsx`));
};

describe('CRM addresses of the website', () => {
  it.each([
    [`/crm/leads/${ID}`, `/crm/lead?id=${ID}`],
    ['/crm/leads?view=mine', '/crm/leads?view=mine'],
    ['/crm/leads?status=new', '/crm/leads'],
    ['/crm/leads/new', '/crm/lead-new'],
    [`/crm/deals/${ID}`, `/crm/deal?id=${ID}`],
    ['/crm/deals/', '/crm/deals'],
    [`/crm/inbox/${ID}`, `/crm/chat?id=${ID}`],
    ['/crm/inbox', '/crm/inbox'],
    ['/crm/my-day', '/crm'],
    ['/crm/my-day?view=tasks', '/crm/tasks'],
  ])('%s opens here', (link, route) => {
    expect(isCrmLink(link)).toBe(true);
    expect(crmRouteFor(link)).toBe(route);
    expect(hasFile(route)).toBe(true);
  });

  it('leaves what the phone has no page for to the website, and takes no strange address', () => {
    for (const link of ['/crm', '/crm/settings', `/crm/people/${ID}`, '/crm/leads/../settings', '/crm/leads/a b', `/crm/leads/${ID}/more`]) expect(crmRouteFor(link)).toBeNull();
    for (const link of ['/customers', '/crm-groups', 'https://evil.example/crm/leads', null]) expect(isCrmLink(link)).toBe(false);
  });

  it('every page of the menu and every address used here has a file', () => {
    const menu = PHONE_APPS.find((app) => app.id === 'crm')!.sections.filter((section) => section.id !== 'workspace').flatMap((section) => section.links.flatMap((link) => [String(link.route), ...(link.createRoute ? [String(link.createRoute)] : [])]));
    for (const route of [...menu, leadPage(ID), leadCallPage(ID), dealPage(ID), chatPage(ID)]) expect([route, hasFile(route)]).toEqual([route, true]);
  });
});
