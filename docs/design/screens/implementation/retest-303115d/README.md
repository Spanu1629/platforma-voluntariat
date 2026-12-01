# Dovezi de retestare VolunTrack

Capturile locale folosesc fixture-uri sintetice în Chromium. Fișierele mobile
au viewportul 320 × 720, iar cele desktop 1440 × 900. Am inspectat
compozițiile în ambele teme și le-am comparat cu ecranele de referință.
Suita Playwright verifică lățimea paginii și regulile Axe WCAG A și AA.

| Ecran | Scenariu | Mobil Light | Desktop Dark |
| --- | --- | --- | --- |
| DS-002 | Disponibilitate în format 24 h, inclusiv sfârșitul zilei | [Captură](DS-002.light.mobile.ore.png) | [Captură](DS-002.dark.ore.png) |
| DS-003 | Datele de început și sfârșit în catalog | [Captură](DS-003.light.mobile.png) | [Captură](DS-003.dark.png) |
| DS-004 | Interval și capacitate pe tură și rol | [Captură](DS-004.light.mobile.png) | [Captură](DS-004.dark.png) |
| DS-005 | Solicitarea verificării lângă oferta care necesită identitate | [Captură](DS-005.light.mobile.identitate.png) | [Captură](DS-005.dark.identitate.png) |
| DS-007 | Indicatorul necitit din antet | [Captură](DS-007.light.mobile.fir.png) | [Captură](DS-007.dark.fir.png) |
| DS-008 | Tura, rolurile, capacitățile și coordonatorii | [Captură](DS-008.light.mobile.configurare.png) | [Captură](DS-008.dark.configurare.png) |
| DS-009 | Istoric de repartizare cu interval complet | [Captură](DS-009.light.mobile.png) | [Captură](DS-009.dark.png) |
