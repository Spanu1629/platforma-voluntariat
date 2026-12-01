import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';

const stubDate = new Date('2026-12-19T10:35:00Z');
const startsAt = '2026-12-19T10:00:00Z';
const endsAt = '2026-12-19T14:30:00Z';
const eventId = '10000000-0000-4000-8000-000000000001';
const shiftId = '20000000-0000-4000-8000-000000000001';
const placementId = '30000000-0000-4000-8000-000000000001';
const volunteerId = '40000000-0000-4000-8000-000000000001';
const coordinatorId = '40000000-0000-4000-8000-000000000002';
const threadId = '50000000-0000-4000-8000-000000000001';
const requestId = '60000000-0000-4000-8000-000000000001';
const site = {id:'70000000-0000-4000-8000-000000000001', name:'Sala comunitară Nord', address:'Sibiu'};
const role = {id:'creative-workshops', name:'Pregătirea atelierelor', available:true, availableSeats:2, tasks:'Pregătește materialele și întâmpină familiile.', capacity:4, minimumAge:16};
const shift = {id:shiftId, startsAt, endsAt, location:site, available:true, capacity:4, availableSeats:2, roles:[role]};
const event = {id:eventId, title:'Trenulețul de iarnă', description:'Pregătește atelierele de iarnă și întâmpină familiile înaintea călătoriei festive.',
  shifts:[shift], available:true, demonstration:true};
const events = [event, {
  ...event, id:'10000000-0000-4000-8000-000000000002', title:'Pachete pentru comunitate',
  description:'Sortează donațiile și pregătește pachete pentru comunitate.', available:false,
  shifts:[{...shift, location:{...site,name:'Atelierul Stejarului',address:'Mediaș'}, available:false}],
}, {
  ...event, id:'10000000-0000-4000-8000-000000000003', title:'Atelier de povești',
  description:'Pregătește colțul de lectură și materialele pentru atelier.', available:true,
  shifts:[{...shift, location:{...site,name:'Casa cu povești',address:'Dumbrăveni'}}],
}];
const examples = [
  { day:'2026-12-20', name:'Primirea participanților', state:'QUEUED' },
  { day:'2026-12-21', name:'Pregătirea pachetelor', state:'PROPOSED' },
  { day:'2026-12-22', name:'Sprijin la lectură', state:'CONFIRMED' },
];
const additionalShifts = examples.map(({day,name},i) => ({
  ...shift, id:'shift-' + i, startsAt:day + 'T08:00:00Z', endsAt:day + 'T11:00:00Z',
  roles:[{...role,id:'role-' + i,name,available:i !== 1}],
}));
const plan = { ...event, publishedAt:'2026-11-30T12:00:00Z', locations:[site], coordinators:[{accountId:coordinatorId, revokedAt:null,profile:{firstName:'Coordonator',lastName:'Sintetic'}}],
  shifts:[{ id:shift.id, locationId:site.id, startsAt, endsAt, breaks:[], positions:[{id:'80000000-0000-4000-8000-000000000001',roleId:role.id,roleName:role.name,capacity:4,confirmed:1,reserved:1,availableSeats:2,tasks:role.tasks}] }] };
const person = { firstName:'Voluntar', lastName:'A' };
const placement = { id:placementId, positionId:plan.shifts[0].positions[0].id, state:'CONFIRMED', expiresAt:null, shift, role, reviewIssues:[], actions:[] };
const participation = { id:requestId, eventId, accountId:volunteerId, createdAt:'2026-11-30T12:00:00Z', closedAt:null,
  event:{title:event.title}, volunteer:person, placements:[placement] };
const scheduleRows = [participation, ...examples.map(({state},i)=>({
  ...participation, id:'request-' + i, eventId:events[i].id, event:{title:events[i].title},
  placements:[{...placement,id:'placement-' + i, state, shift:additionalShifts[i],
    role:additionalShifts[i].roles[0],actions:state === 'PROPOSED' ? ['respond'] : state === 'CONFIRMED' ? ['withdraw'] : []}],
}))];
const roster = {
  placementId, eventId, shiftId, accountId:volunteerId, placementState:'CONFIRMED', state:'OPEN', issues:[],
  validatedMilliseconds:null, repeatedNoShow:false, shift, roleName:role.name, eventTitle:event.title, volunteer:person, actions:['CHECK_IN'],
};
const publicAsset = (id: string) => ({ id, altText:null, url:'/media/assets/' + id, width: 960, height: 600 });
const thread = {id:threadId, updatedAt:'2026-12-19T09:15:00Z', eventId, volunteerId, writable:true};
const design = fileURLToPath(new URL('../../docs/design/', import.meta.url));
const assetPaths: Record<string, string> = {
  platform:'mocks/DS-003-assets/community-hero.webp',
  train:'mocks/DS-004-assets/winter-train.webp',
  packs:'mocks/DS-003-assets/community-packs.webp',
  stories:'mocks/DS-003-assets/story-workshop.webp',
};

const pages = [
  { id:'DS-001', role:null, url:'/login?view=register', heading:'Contul tău VolunTrack' },
  { id:'DS-002', role:'VOLUNTEER', url:'/profil', heading:'Profilul meu' },
  { id:'DS-003', role:null, url:'/', heading:'Găsește un loc unde poți ajuta.' },
  { id:'DS-004', role:'VOLUNTEER', url:'/evenimente/' + eventId, heading:event.title },
  { id:'DS-005', role:'VOLUNTEER', url:'/program', heading:'Programul meu' },
  { id:'DS-006', role:'VOLUNTEER', url:'/ore', heading:'Orele și adeverințele mele' },
  { id:'DS-007', role:'VOLUNTEER', url:'/mesaje', heading:'Mesaje' },
  { id:'DS-008', role:'COORDINATOR', url:'/gestionare', heading:'Evenimente gestionate' },
  { id:'DS-009', role:'COORDINATOR', url:'/gestionare/' + eventId + '/solicitari', heading:'Solicitări și repartizări' },
  { id:'DS-010', role:'COORDINATOR', url:'/prezenta', heading:'Prezență în timp real' },
  { id:'DS-011', role:'ADMIN', url:'/utilizatori', heading:'Utilizatori' },
  { id:'DS-012', role:'ADMIN', url:'/administrare', heading:'Administrarea organizației' },
] as const;
type Role = typeof pages[number]['role'];

export async function seedView(page: Page, access: Role, theme: 'light' | 'dark') {
  await page.clock.setFixedTime(stubDate);
  await page.addInitScript((mode) => {
    localStorage.setItem('voluntrack-theme', mode);
    class ScreenshotStream extends EventTarget {
      constructor() { super(); queueMicrotask(() => this.dispatchEvent(new Event('ready'))); }
      close() { /* visual fixtures have no background connection */ }
    }
    Object.defineProperty(window,'EventSource',{value:ScreenshotStream});
  }, theme);
  await page.route('**/api/**', async (route: Route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(4);
    const api: Record<string, unknown> = {
      '/identity/profile': {id:access === 'VOLUNTEER' ? volunteerId : coordinatorId, role:access, approved:true, email:'qa@example.invalid',
        firstName:'Voluntar',lastName:'A',locality:'Sibiu',birthDate:'1990-01-01',phone:null},
      '/identity/profile/skills': {skills:['Sprijin la ateliere']},
      '/identity/permissions': {canApprove:true, canManageTraining:false},
      '/identity/accounts/pending': [],
      '/identity/csrf': {token:'visual-test-proof'},
      '/identity/link/status': {status:'valid'},
      '/eligibility/availability': {weekly:[{weekday:1,intervals:[{startMinute:1090,endMinute:1440}]}], exceptions:[]},
      '/eligibility/trainings/me': [{id:'training',type:'GENERAL',domain:'Orientare voluntari',completedOn:'2026-11-25'}],
      '/documents/identity/me': page.url().includes('identityCheck') ? {
        result:null, verifiedAt:null, pending:null, canRequest:true, eligibleEvents:events.map(({id,title}) => ({id,title})),
      } : {result:'VERIFIED',verifiedAt:'2026-11-29T12:00:00Z',pending:null,eligibleEvents:[],canRequest:false},
      '/messaging/unread': {unread:page.url().includes('fir=')},
      '/documents/certificates/me': [{id:'demo',documentNumber:'VT-0001',status:'ISSUED',issuedAt:'2026-11-30T12:00:00Z'}],
      '/privacy/policy': {version:'visual',notice:'Asociația gestionează conturile voluntarilor, prezența și evidențele activității.',
        minors:'Asociația verifică fizic identitatea și actele necesare înaintea participării.'},
      '/media/platform': {image:publicAsset('platform')},
      '/media/catalog': {covers:events.map((row,index) => ({eventId:row.id, image:publicAsset(['train','packs','stories'][index])}))},
      ['/media/events/' + eventId]: {cover:publicAsset('train'),gallery:[]},
      '/events/catalog': events,
      ['/events/catalog/' + eventId]: {...event, shifts:[shift, ...additionalShifts.slice(0,2)]},
      '/participation/me': [],
      '/participation/program': new URL(page.url()).pathname === '/program' ? scheduleRows : [participation],
      ['/participation/events/' + eventId + '/roster']: [participation],
      '/attendance/schedule': [{...roster,shiftStatus:'ACTIVE',presenceStatus:'PRESENT',presenceConfirmed:true}],
      ['/attendance/events/' + eventId + '/live']: {policy:{onsiteRequired:true,checkInBeforeMinutes:15,checkOutAfterMinutes:30},
        placements:[{...roster,shiftStatus:'ACTIVE',presenceStatus:'PENDING',presenceConfirmed:false,presenceAwaitingConfirmation:true,pendingInterval:{id:'interval',startsAt:'2026-12-19T10:02:00Z'}}]},
      ['/attendance/events/' + eventId + '/shifts/' + shiftId + '/qr']: {code:'VOLUNTRACK-VISUAL-REFERENCE',expiresAt:'2026-12-19T10:35:24Z'},
      '/planning/events': [plan, {...plan, id:'draft', publishedAt:null, title:'Planificare activități de iarnă'}],
      '/planning/roles': [role],
      ['/planning/events/' + eventId]: plan,
      '/messaging/threads': {items:[thread,{...thread,id:'second-thread',eventId:events[2].id}],nextAfter:null},
      '/messaging/inbox': {items:[],nextAfter:null},
      ['/messaging/threads/' + threadId + '/messages']: {thread,items:[
        {id:'1',senderId:coordinatorId,sender:'STAFF',text:'Bună! Ne întâlnim la intrarea principală a sălii, cu 15 minute înainte de începerea turei.',createdAt:'2026-12-19T09:00:00Z',seen:true},
        {id:'2',senderId:volunteerId,sender:'VOLUNTEER',text:'Mulțumesc! Ajung înainte de începerea turei.',createdAt:'2026-12-19T09:14:00Z',seen:true},
      ],nextBefore:null},
      ['/messaging/threads/' + threadId + '/read']: thread,
      '/administration/policy': {breakThresholdMinutes:240,minimumBreakMinutes:30,offerDurationMinutes:720,noShowThreshold:3,noShowLookbackDays:90},
      '/administration/volunteers': {items:[{id:volunteerId,...person,status:'APPROVED',skills:[]},
        {id:'other',firstName:'Voluntar',lastName:'B',status:'PENDING',skills:[]}],next:null},
      ['/administration/volunteers/' + volunteerId]: {id:volunteerId,...person,status:'APPROVED',skills:['Sprijin la ateliere']},
      ['/administration/volunteers/' + volunteerId + '/trainings']: {items:[],next:null},
    };
    if (path === '/identity/profile' && !access) return route.fulfill({status:401});
    if (path.endsWith('/updates')) {
      return route.fulfill({contentType:'text/event-stream',body:'event: ready\ndata: {}\n\n'});
    }
    if (path.startsWith('/media/assets/')) {
      const name = assetPaths[path.split('/').at(-1)!];
      if (name) return route.fulfill({path:resolve(design,name),contentType:'image/webp'});
    }
    if (Object.hasOwn(api,path)) return route.fulfill({json:api[path]});
    return route.fulfill({status:404,json:{statusCode:404}});
  });
}

const options = [{width:320,height:720,mode:'mobile'}, {width:1440,height:900,mode:'desktop'}] as const;
const themes = ['light','dark'] as const;
const cases: Array<{ id: string; role: Role; url: string; heading: string; prepare?: (page: Page) => Promise<void>; suffix?:string }> = [
  ...pages,
  {id:'DS-001',role:null,url:'/login',heading:'Contul tău VolunTrack',suffix:'login'},
  {id:'DS-001',role:null,url:'/identity/staff/activate#token=visual-only',heading:'Contul tău VolunTrack',suffix:'activare',prepare:async(page) => {
    await expect(page.getByLabel('Confirmă parola', {exact:true})).toBeVisible();
    const image = page.locator('.access-intro img');
    if (page.viewportSize()?.width === 320) await expect(image).toBeHidden();
    else await expect(image).toBeVisible();
  }},
  {id:'DS-007',role:'VOLUNTEER',url:'/mesaje?fir=' + threadId,heading:'Mesaje',suffix:'fir'},
  {id:'DS-007',role:'COORDINATOR',url:'/mesaje?view=publica',heading:'Mesaje',suffix:'anunt',prepare:async(page) => {
    await expect(page.getByRole('heading',{name:'Publică un anunț'})).toBeVisible();
    await page.getByRole('combobox',{name:'Eveniment',exact:true}).selectOption(eventId);
    await page.getByRole('textbox',{name:'Titlu',exact:true}).fill('Program actualizat');
  }},
  {id:'DS-002',role:'VOLUNTEER',url:'/profil',heading:'Profilul meu',suffix:'ore',prepare:async(page) => {
    await page.getByText('Luni · 1').click();
    await expect(page.getByRole('group',{name:'Până la',exact:true})).toBeVisible();
  }},
  {id:'DS-005',role:'VOLUNTEER',url:'/program?identityCheck=1',heading:'Programul meu',suffix:'identitate',prepare:async(page) => {
    await expect(page.getByRole('button',{name:'Solicită verificarea identității'})).toBeVisible();
  }},
  {id:'DS-008',role:'COORDINATOR',url:'/gestionare/' + eventId,heading:event.title,suffix:'configurare',prepare:async(page) => {
    await page.getByText(/^Tura 1/).click();
    await expect(page.getByRole('heading',{name:'Roluri și capacitate'})).toBeVisible();
  }},
  {id:'DS-005',role:'VOLUNTEER',url:'/program',heading:'Programul meu',suffix:'camera',prepare:async(page) => {
    await page.getByRole('button',{name:'Scanează codul QR'}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  }},
  {id:'DS-010',role:'COORDINATOR',url:'/prezenta',heading:'Prezență în timp real',suffix:'confirmare',prepare:async(page) => {
    await page.getByRole('button',{name:'Verifică prezența', exact:true}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
  }},
];

for (const item of cases) for (const theme of themes) for (const viewport of options) {
  test(item.id + (item.suffix ? ' ' + item.suffix : '') + ' ' + viewport.mode + ' ' + theme, async ({page}, testInfo) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({reducedMotion:'reduce'});
    await seedView(page, item.role, theme);
    await page.goto(item.url);
    await expect(page.getByRole('heading',{name:item.heading,level:1})).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    if (item.id === 'DS-003') {
      await page.getByRole('button',{name:'Filtre',exact:true}).click();
      await expect(page.getByRole('heading',{name:event.title,exact:true})).toBeVisible();
    } else if (item.id === 'DS-005') {
      await expect(page.getByRole('heading',{name:'Tura curentă'})).toBeVisible();
    } else if (item.id === 'DS-007') {
      if (item.suffix === 'fir' || (!item.suffix && viewport.mode === 'desktop')) {
        if (!item.suffix) await page.getByRole('link',{name:new RegExp(event.title)}).click();
        await expect(page.getByText('Mulțumesc! Ajung înainte de începerea turei.')).toBeVisible();
      } else if (!item.suffix) await expect(page.getByRole('heading',{name:'Conversații'})).toBeVisible();
    } else if (item.id === 'DS-009' || item.id === 'DS-011') {
      await page.getByRole('button',{name:item.id === 'DS-009' ? 'Vezi detalii' : 'Vezi profilul',exact:true}).first().click();
    } else if (item.id === 'DS-010') {
      await expect(page.getByRole('img',{name:'Cod QR pentru scanarea prezenței'})).toBeVisible();
    }
    await item.prepare?.(page);
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    const results = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    expect(results.violations.map((finding) => ({id:finding.id,nodes:finding.nodes.map((node) => node.target)}))).toEqual([]);
    const file = item.id + '.' + theme + (viewport.mode === 'mobile' ? '.mobile' : '') + (item.suffix ? '.' + item.suffix : '') + '.png';
    const output = process.env.VOLUNTRACK_SCREEN_DIR ? resolve(process.env.VOLUNTRACK_SCREEN_DIR,file) : testInfo.outputPath(file);
    await mkdir(dirname(output),{recursive:true});
    await page.screenshot({path:output, fullPage:true, animations:'disabled'});
  });
}


for (const width of [390,767,768,1024]) {
  test('catalog carousel and viewport at ' + width, async ({page}) => {
    await page.setViewportSize({width,height:900});
    await page.emulateMedia({reducedMotion:'reduce'});
    await seedView(page,null,'light');
    await page.goto('/');
    await expect(page.getByRole('heading',{name:event.title,exact:true})).toBeVisible();
    const next = page.getByRole('button',{name:'Cardul următor'});
    if (width < 768) {
      await next.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByText('2 din 3',{exact:true})).toBeVisible();
      await page.locator('.card-carousel-list').focus();
      await page.keyboard.press('ArrowLeft');
      await expect(page.getByText('1 din 3',{exact:true})).toBeVisible();
    } else {
      await expect(next).toBeHidden();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    await expect(page.getByRole('button',{name:/Pauză animații/})).toHaveCount(0);
  });
}
