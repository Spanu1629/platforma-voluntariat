const params = new URLSearchParams(location.search);
const page = document.documentElement.dataset.ui;
const originalLabels = new Map([...document.querySelectorAll('[data-en]')]
  .map((element) => [element, element.textContent]));

function preference(key, value) {
  if (value !== undefined) localStorage.setItem('voluntrack-review-' + key, value);
  return localStorage.getItem('voluntrack-review-' + key);
}

function language(value) {
  document.documentElement.lang = value;
  for (const [element, label] of originalLabels) {
    element.textContent = value === 'en' ? element.dataset.en : label;
  }
  const control = document.querySelector('#language');
  if (control) {
    control.textContent = value === 'en' ? 'RO' : 'EN';
    control.setAttribute('aria-label', value === 'en' ? 'Română' : 'English');
  }
}

function theme(value) {
  document.documentElement.dataset.theme = value;
  const dark = value === 'dark';
  const english = document.documentElement.lang === 'en';
  const label = english ? (dark ? 'Light theme' : 'Dark theme') : (dark ? 'Temă luminoasă' : 'Temă întunecată');
  const control = document.querySelector('#theme');
  control.setAttribute('aria-label', label);
  control.querySelector('.control-label').textContent = label;
  control.querySelector('use').setAttribute('href', dark ? 'icons.svg#sun' : 'icons.svg#moon');
}

language((params.get('lang') ?? preference('locale')) === 'en' ? 'en' : 'ro');
theme((params.get('theme') ?? preference('theme')) === 'dark' ? 'dark' : 'light');
document.querySelector('#theme').addEventListener('click', () => {
  theme(preference('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
});
document.querySelector('#language')?.addEventListener('click', () => {
  language(preference('locale', document.documentElement.lang === 'en' ? 'ro' : 'en'));
  theme(document.documentElement.dataset.theme);
});

function select(root, active) {
  document.querySelectorAll('[data-' + root + '-view]').forEach((item) => {
    item.hidden = item.getAttribute('data-' + root + '-view') !== active;
  });
  for (const link of document.querySelectorAll('[data-' + root + '-tab]')) {
    if (link.getAttribute('data-' + root + '-tab') === active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}

if (page === 'DS-001') {
  const view = ['login', 'reset', 'policy'].includes(params.get('view')) ? params.get('view') : 'register';
  select('access', view);
  if (view === 'login') document.querySelector('.access-intro').dataset.fade = 'section';
}
if (page === 'DS-010') select('ops', params.get('view') === 'documents' ? 'documents' : 'attendance');
if (page === 'DS-007') {
  const view = params.get('view');
  const closed = view === 'detail' && params.get('thread') === 'atelier';
  const inbox = view === 'inbox' || view === 'notice';
  const layout = document.querySelector('.mail-layout');
  layout.dataset.pane = ['detail', 'notice', 'publish'].includes(view) ? 'detail' : 'list';
  document.querySelector('[data-inbox]').hidden = !inbox;
  document.querySelector('[data-mail-list]').hidden = inbox;
  document.querySelector('#inbox-heading').textContent = inbox ? 'Notificări' : 'Conversații';
  if (inbox) {
    document.querySelector('[data-messages-tab="inbox"]').setAttribute('aria-current', 'page');
    document.querySelector('[data-messages-tab="list"]').removeAttribute('aria-current');
  }
  if (view === 'notice') {
    document.querySelector('#thread-heading').textContent = 'Program actualizat';
    document.querySelector('[data-thread-subtitle]').textContent = 'Trenulețul de iarnă · Astăzi, 09:15';
    document.querySelector('[data-example-log]').textContent = 'Deschiderea ușilor s-a mutat la 15:30. Întâlnirea voluntarilor rămâne la intrarea principală.';
    document.querySelector('[data-compose]').hidden = true;
  }
  if (closed) {
    document.querySelector('#thread-heading').textContent = 'Atelier de povești';
    document.querySelector('[data-example-log]').textContent = 'Mulțumim pentru sprijinul oferit la atelier.';
    document.querySelector('[data-compose]').hidden = true;
    document.querySelector('[data-closed-thread]').hidden = false;
  }
  if (view === 'publish') {
    document.querySelector('.conversation').hidden = true;
    document.querySelector('[data-staff-publishing]').hidden = false;
  }
}
if (page === 'DS-013') {
  const states = params.get('view') === 'states';
  document.querySelector('[data-composition="workspace"]').hidden = states;
  document.querySelector('[data-composition="states"]').hidden = !states;
  if (states) {
    document.querySelector('#page-title').textContent = 'Stări comune';
    document.querySelector('.headline p').hidden = true;
    document.querySelector('[data-composition-tab="workspace"]').removeAttribute('aria-current');
    document.querySelector('[data-composition-tab="states"]').setAttribute('aria-current', 'page');
  }
}

for (const form of document.querySelectorAll('form[data-feedback]')) {
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const feedback = form.querySelector('[data-form-status]');
    feedback.textContent = document.documentElement.lang === 'en' ? 'The form was submitted.' : form.dataset.feedback;
    feedback.hidden = false;
  });
}
for (const trigger of document.querySelectorAll('button[data-dialog]')) {
  trigger.addEventListener('click', () => document.getElementById(trigger.dataset.dialog).showModal());
}
const filter = document.querySelector('[data-filter-form]');
if (filter) {
  filter.addEventListener('submit', (event) => event.preventDefault());
  filter.addEventListener('input', (event) => {
    const query = event.target.value.trim().toLocaleLowerCase('ro');
    const records = [...document.querySelectorAll('[data-records] .row')];
    for (const record of records) record.hidden = !record.textContent.toLocaleLowerCase('ro').includes(query);
    document.querySelector('[data-empty-records]').hidden = records.some((record) => !record.hidden);
  });
}
