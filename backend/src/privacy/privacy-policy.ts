const awsRegion = process.env.PRIVACY_AWS_REGION ?? 'eu-central-1';
const hostingNotices = {
  'eu-central-1': { city: 'Frankfurt', version: '2026-11-30.1' },
  'eu-north-1': { city: 'Stockholm', version: '2026-12-01.1' },
} as const;
if (awsRegion !== 'eu-central-1' && awsRegion !== 'eu-north-1') {
  throw new Error('Unsupported AWS region in the privacy notice.');
}
const { city: hostingCity, version: privacyVersion } = hostingNotices[awsRegion];
export { privacyVersion };

const notices = {
  ro: {
    notice: `Asociația Mâini Mici Suflete Mari, CIF 47925402, Str. Horea, nr. 88, Dumbrăveni, județul Sibiu, este operatorul de date. Contact și responsabilă din partea asociației: Manu Roxana, mainimici.sufletemari@gmail.com.

Datele de cont, profil, contact, cereri, disponibilitate, instruire, repartizare, prezență și comunicările operaționale servesc demersurilor pe care le soliciți și executării contractului de voluntariat, unde se aplică. Datele necesare contului, eligibilității sau documentelor trebuie furnizate pentru a putea folosi funcțiile respective. Coordonatorii autorizați furnizează rezultatele verificărilor fizice, informațiile despre contract și corecțiile motivate ale pontajului. Asociația îndeplinește obligațiile de evidență și eliberare a documentelor din Legea nr. 78/2014. Contractele și eventualele acorduri ale reprezentanților legali se gestionează la asociație. Aplicația nu primește acte, acorduri sau CNP.

Pentru securitate, verificarea identității și vârstei și prevenirea fraudelor, asociația urmărește interesul legitim de a proteja conturile, voluntarii și activitățile. Coordonatorul consemnează rezultatul, data și persoana care a verificat fizic. Verificarea la locație folosește un cod QR temporar și, unde este configurat, confirmarea coordonatorului. Aplicația nu colectează coordonate GPS. Poți cere revizuirea umană a unei decizii de eligibilitate. Comunicările promoționale eventuale necesită acord separat, care poate fi retras oricând.

Datele sunt accesibile voluntarului și personalului autorizat potrivit rolului. Furnizorii sunt AWS pentru găzduire și PostgreSQL în ${hostingCity}, Cloudflare pentru DNS și CDN și pentru imaginile editoriale în jurisdicția UE, și Resend pentru email tranzacțional. Furnizorul adresei de contact procesează corespondența care îi este trimisă. Datele de email și de livrare Resend sunt stocate în SUA. Pentru transferuri aplicăm mecanismul aplicabil, inclusiv decizii de adecvare în limitele lor ori clauze contractuale standard și garanții suplimentare unde sunt necesare. Poți cere detalii și o copie a garanțiilor. Comunicăm date autorităților când legea o impune.

Păstrăm profilul și contactul cât timp contul este activ și le ștergem în maximum 30 de zile după închidere, sub rezerva excepțiilor legale documentate. Mesajele private se păstrează 12 luni după încheierea evenimentului, notificările 90 de zile și logurile de securitate 12 luni. Pontajele, certificatele, rapoartele și evidența contractelor se păstrează cinci ani de la încetarea contractului, sub rezerva obligațiilor legale de arhivare. Datele personale din pilotul universitar se șterg la 30 de zile după evaluare. Statisticile complet anonimizate pot fi păstrate nelimitat.

Poți cere acces, rectificare, ștergere, restricționare și portabilitate, când se aplică. Ai dreptul să te opui prelucrării bazate pe interes legitim din motive legate de situația ta. Scrie la adresa de contact. Verificăm proporțional identitatea și răspundem în cel mult o lună, cu prelungire și informare dacă GDPR permite. Poți depune plângere la ANSPDCP (dataprotection.ro).`,
    minors: `Folosim datele tale pentru a organiza activitatea și pentru a ne asigura că este potrivită vârstei tale. Asociația vede documentele în persoană și se ocupă de acordul părintelui sau tutorelui unde este necesar. În aplicație rămâne confirmarea verificării. Nu trimite poze ale actelor. Un coordonator te poate ajuta să înțelegi ce date avem și cum să le corectezi. Tu sau reprezentantul tău ne puteți scrie la mainimici.sufletemari@gmail.com.`,
  },
  en: {
    notice: `Asociația Mâini Mici Suflete Mari, tax ID 47925402, Str. Horea, nr. 88, Dumbrăveni, Sibiu County, Romania, is the data controller. Contact and association representative: Manu Roxana, mainimici.sufletemari@gmail.com.

Account, profile, contact, participation requests, availability, training, placement, attendance and operational communications are used for steps you request and to perform the volunteering contract, where applicable. Data needed for an account, eligibility or documents are required to use those features. Authorised coordinators supply the outcomes of in-person checks, contract references and justified timesheet corrections. The association meets the record-keeping and document issuance duties in Romanian Law No. 78/2014. The association handles contracts and any guardian permissions outside the app. The app does not receive identity documents, permissions or Romanian personal identification numbers.

The association has a legitimate interest in protecting accounts, volunteers and activities through security, identity and age checks, and fraud prevention. The coordinator records the result, date and person responsible for the in-person check. On-site attendance uses a temporary QR code and, where configured, a coordinator's confirmation. The app does not collect GPS coordinates. You can ask for a human review of your eligibility. Any future promotional communications require separate consent, which you can withdraw at any time.

Data are accessible to the volunteer and authorised staff according to their roles. Providers are AWS for hosting and PostgreSQL in ${hostingCity}, Cloudflare for DNS and CDN and for editorial images under its EU jurisdiction, and Resend for transactional email. The provider of the contact mailbox processes correspondence sent to it. Resend stores email and delivery data in the United States. We apply the relevant safeguards for transfers, including adequacy decisions within their scope or standard contractual clauses and supplementary safeguards where needed. You can request information and a copy of the safeguards. We disclose data to authorities when required by law.

We retain profile and contact details while your account is active and delete them within 30 days of closure, subject to documented legal exceptions. Private messages are retained for 12 months after the event ends, notifications for 90 days and security logs for 12 months. Timesheets, certificates, reports and contract records are retained for five years from contract termination, subject to applicable archival obligations. Personal data from the university pilot are deleted 30 days after its evaluation. Fully anonymised statistics may be kept indefinitely.

You can request access, correction, erasure, restriction and portability, where applicable. You have the right to object to processing based on legitimate interests on grounds relating to your situation. Contact us by email. We verify your identity proportionately and reply within one month, subject to any extension and notice permitted by the GDPR. You can lodge a complaint with the Romanian supervisory authority (dataprotection.ro).`,
    minors: `We use your information to organise the activity and make sure it is suitable for your age. The association checks documents in person and handles permission from a parent or guardian where needed. The app records that the check happened. Please do not send us pictures of identity documents. A coordinator can help you understand what information we have and how to correct it. You or your representative can write to mainimici.sufletemari@gmail.com.`,
  },
} as const;

export function privacyNotice(locale: keyof typeof notices) {
  return { version: privacyVersion, locale, ...notices[locale] };
}
