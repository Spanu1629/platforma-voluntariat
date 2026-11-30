/* Runs on the approved sources during the review capture. Keeps their styling,
   layouts and interactions while showing only the API-related changes. */
function copy(selector, value) {
  const element = document.querySelector(selector);
  if (element) element.textContent = value;
}

function hideMockControls() {
  document.querySelectorAll('details.preview').forEach((element) => { element.hidden = true; });
}

function catalog() {
  copy('label[for="locality"]', 'Locație');
  copy('label[for="search"]', 'Caută după nume sau locație');
  copy('#locality option[value=""]', 'Toate locațiile');
  copy('#availability option[value="available"]', 'Cu locuri disponibile');
  copy('#availability option[value="waiting"]', 'Fără locuri disponibile');
  const list = document.querySelector('#catalog-content') ?? document.querySelector('.event-grid')?.parentElement;
  const updateLabels = () => {
    for (const status of document.querySelectorAll('.status.waiting span')) {
      status.textContent = 'Fără locuri disponibile';
    }
    copy('#locality option[value=""]', 'Toate locațiile');
  };
  if (list) new MutationObserver(updateLabels).observe(list, { childList: true });
  updateLabels();
  document.querySelector('#filter-toggle')?.click();
}

function eventDetails() {
  copy('#shifts-title', 'Ture și roluri');
  copy('.section-heading .hint', 'Locurile disponibile sunt afișate pe rol și tură. Orele sunt locale (Europe/Bucharest).');
  const hero = document.querySelector('.hero-link');
  for (const card of document.querySelectorAll('.shift-card')) {
    const action = card.querySelector('button');
    if (action) action.hidden = true;
    const status = card.dataset.status;
    if (status === 'ineligible') {
      card.dataset.status = 'full';
      const label = card.querySelector('.state-label');
      label.textContent = 'Fără locuri disponibile';
      label.closest('.state').className = 'state full';
      label.closest('.state').querySelector('use').setAttribute('href', '#icon-clock');
    }
    const reason = card.querySelector('[data-reason]');
    if (reason) {
      reason.textContent = status === 'available' ? 'Coordonatorul poate propune acest rol după solicitare.' :
        'Lista de așteptare se aplică după ce accepți repartizarea propusă.';
    }
  }
  if (hero) {
    const button = document.createElement('button');
    button.className = 'button primary hero-link';
    button.textContent = 'Solicită participarea';
    button.type = 'button';
    const status = document.createElement('p');
    status.className = 'hint';
    status.setAttribute('role', 'status');
    status.textContent = 'Coordonatorul îți va propune o tură și un rol.';
    hero.classList.remove('primary');
    hero.before(button);
    hero.after(status);
    button.addEventListener('click', () => {
      button.disabled = true;
      button.textContent = 'Solicitare trimisă';
      status.textContent = 'Vei vedea propunerea coordonatorului în Programul meu.';
    });
  }
  const steps = [
    ['Verifică ce îți trebuie', 'Ai nevoie de un cont aprobat. Instruirile și confirmările necesare sunt verificate la repartizare.'],
    ['Solicită participarea', 'Trimite o solicitare pentru eveniment. Coordonatorul îți propune rolul și tura potrivite.'],
    ['Răspunde la repartizare', 'După acceptare, serverul verifică eligibilitatea și locurile. Repartizarea se confirmă sau intră în lista de așteptare.'],
  ];
  document.querySelectorAll('.step').forEach((step, index) => {
    step.querySelector('h3').textContent = steps[index][0];
    step.querySelector('p').textContent = steps[index][1];
  });
  document.querySelectorAll('.rules details p').forEach((item) => {
    item.textContent = item.textContent.replace('20 de minute', '30 de minute');
  });
}

function schedule() {
  const dialog = document.querySelector('#action-dialog');
  const fields = document.querySelector('#qr-fields');
  document.querySelector('#qr-result').closest('.field').hidden = true;
  const preview = document.createElement('div');
  preview.className = 'camera-preview';
  preview.textContent = 'Încadrează codul QR al turei';
  preview.style.cssText = 'display:grid;place-items:center;text-align:center;min-height:calc(5 * var(--space-24));border-radius:var(--radius-control);border:1px dashed var(--border);background:var(--surface-subtle);padding:var(--space-12);color:var(--text-muted)';
  fields.prepend(preview);
  const update = () => {
    document.querySelectorAll('#current-list .shift-card button').forEach((button) => {
      if (button.textContent.includes('Retrage înscrierea')) button.hidden = true;
    });
    if (!dialog.open || fields.hidden) return;
    copy('#dialog-copy', 'Permite accesul la cameră și scanează codul afișat la locație.');
    const action = document.querySelector('#dialog-action');
    action.textContent = 'Pornește camera';
  };
  // The preview does not activate a device camera or send a scan.
  document.querySelector('#dialog-action').addEventListener('click', (event) => {
    if (fields.hidden || !dialog.open) return;
    event.stopImmediatePropagation();
    copy('#dialog-status', 'Camera se activează în aplicație după ce îi permiți accesul.');
  }, true);
  new MutationObserver(update).observe(document.querySelector('#current-list'), { childList: true });
  document.addEventListener('click', () => requestAnimationFrame(update));
  update();
}

if (document.title.startsWith('Evenimente disponibile')) catalog();
if (document.querySelector('#shifts-title')) eventDetails();
if (document.querySelector('#schedule-title')) schedule();
hideMockControls();
