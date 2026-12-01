# Capturi pentru retestarea în Staging

Capturile folosesc date sintetice și aceleași viewporturi și teme ca verificarea inițială. Fișierele cu `.mobile` folosesc 320 × 720, iar celelalte folosesc 1440 × 900. Referințele aprobate rămân în directorul părinte.

- DS-001 păstrează grila, imaginea și trecerea către fundalul temei pe desktop. Pe mobil folosește compoziția compactă aprobată. Capturile de activare arată câmpurile, regulile parolei și focusul disponibil pentru controlul de vizibilitate.
- DS-002 și DS-011 păstrează compoziția comună pentru profiluri, roluri și administrare.
- DS-005 și DS-010 arată statutul turei, prezența individuală și confirmarea în secțiunile existente. Capturile de confirmare păstrează dialogul și restul cadrului.
- DS-007 și DS-009 păstrează compoziția mesajelor și a solicitărilor. Testul funcțional suplimentar verifică apariția notificării între două sesiuni cu PostgreSQL.

Fișierele sunt generate de [suita Playwright și Axe](../../../../../frontend/tests/screens.visual.spec.ts). Designul este în [registrul VolunTrack](../../../registry.yaml).
