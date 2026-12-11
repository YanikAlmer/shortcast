# Extraction labels: check sheet

The labels in `cases.jsonl` were written by the author of the eval, not by a pharmacist. Please check these 15.
For each case, read the text at the link (or in `cases.jsonl`) and tick or correct each field.
Corrections are listed as label errors in the next report; the frozen case file is not edited after a scored run.

Reasons: manufacturing_problem, discontinuation, export_ban, foreign_shortage, regulator_rule, demand_surge, recall, other.
Where the text states no cause, `other` and `foreign_shortage` are both accepted.

## 1. `bfarm-LE2026004486` (de)

Source: BfArM Lieferengpassmeldung (copy of 6 Dec 2026). <https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/faces/public/meldungen.xhtml#LE2026004486>

> Lieferengpassmeldung LE2026004486: Quetiapin - 1 A Pharma 50 mg Retardtabletten — Arzneimittelbezeichnung: Quetiapin - 1 A Pharma 50 mg Retardtabletten · Wirkstoffe: Quetiapinfumarat (Ph.Eur.) · ATC-Code: N05AH04 · Darreichungsform: Retardtablette · Zulassungsinhaber: 1 A Pharma GmbH · Meldungsart: Änderungsmeldung · Beginn: 31.10.2024 · Ende: 31.01.2027 · Art des Grundes: Produktionsproblem · Grund: Probleme in der Herstellung · Krankenhausrelevant: nein · Datum der letzten Meldung: 04.12.2026

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | quetiapine | ☐ | |
| Expected end | 2027-01-31 | ☐ | |
| Reason | manufacturing_problem | ☐ | |
| Country | DE | ☐ | |

Checked by: ________  Date: ________

## 2. `bfarm-LE2026002896` (de)

Source: BfArM Lieferengpassmeldung (copy of 6 Dec 2026). <https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/faces/public/meldungen.xhtml#LE2026002896>

> Lieferengpassmeldung LE2026002896: Hydromorphon PAINBREAK 24 mg Retardtabletten — Arzneimittelbezeichnung: Hydromorphon PAINBREAK 24 mg Retardtabletten · Wirkstoffe: Hydromorphonhydrochlorid · ATC-Code: N02AA03 · Darreichungsform: Retardtablette · Zulassungsinhaber: PB Pharma GmbH · Meldungsart: Änderungsmeldung · Beginn: 02.09.2024 · Ende: 31.03.2027 · Art des Grundes: Sonstige · Grund: Erhöhte Nachfrage · Alternativpräparat: Palladone retard 24 mg - Einreichungsnummer: 2182664 · Krankenhausrel

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | hydromorphone | ☐ | |
| Expected end | 2027-03-31 | ☐ | |
| Reason | demand_surge | ☐ | |
| Country | DE | ☐ | |

Checked by: ________  Date: ________

## 3. `bfarm-LE2026004174` (de)

Source: BfArM Lieferengpassmeldung (copy of 6 Dec 2026). <https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/faces/public/meldungen.xhtml#LE2026004174>

> Lieferengpassmeldung LE2026004174: Tacpan 5 mg Hartkapseln — Arzneimittelbezeichnung: Tacpan 5 mg Hartkapseln · Wirkstoffe: Tacrolimus-Monohydrat · ATC-Code: L04AD02 · Darreichungsform: Hartkapsel · Zulassungsinhaber: Panacea Biotec Germany GmbH · Meldungsart: Änderungsmeldung · Beginn: 01.02.2026 · Ende: 31.12.2026 · Art des Grundes: Produktionsproblem · Grund: Sonstige · Alternativpräparat: Prograf 5mg Hartkapseln - Einreichungsnummer: 2138355 · Krankenhausrelevant: nein · Datum der letzten Me

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | tacrolimus | ☐ | |
| Expected end | 2026-12-31 | ☐ | |
| Reason | other or foreign_shortage | ☐ | |
| Country | DE | ☐ | |

Checked by: ________  Date: ________

## 4. `bfarm-LE2026000473` (de)

Source: BfArM Lieferengpassmeldung (copy of 6 Dec 2026). <https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/faces/public/meldungen.xhtml#LE2026000473>

> Lieferengpassmeldung LE2026000473: Erwinase 10 000 E./Durchstechflasche Pulver zur Herstellung einer Injektions-/Infusionslösung — Arzneimittelbezeichnung: Erwinase 10 000 E./Durchstechflasche Pulver zur Herstellung einer Injektions-/Infusionslösung · Wirkstoffe: Crisantaspase · ATC-Code: L01XX02 · Darreichungsform: Pulver zur Herstellung einer Injektions-/Infusionslösung · Zulassungsinhaber: Porton Biopharma Limited · Meldungsart: Änderungsmeldung · Beginn: 04.02.2026 · Ende: 31.12.2026 · Art d

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | crisantaspase or asparaginase erwinia chrysanthemi or erwinia asparaginase | ☐ | |
| Expected end | 2026-12-31 | ☐ | |
| Reason | manufacturing_problem or discontinuation | ☐ | |
| Country | DE | ☐ | |

Checked by: ________  Date: ________

## 5. `bfarm-LE2026003881` (de)

Source: BfArM Lieferengpassmeldung (copy of 6 Dec 2026). <https://anwendungen.pharmnet-bund.de/lieferengpassmeldungen/faces/public/meldungen.xhtml#LE2026003881>

> Lieferengpassmeldung LE2026003881: Gabapentin Holsten 800 mg Filmtabletten — Arzneimittelbezeichnung: Gabapentin Holsten 800 mg Filmtabletten · Wirkstoffe: Gabapentin · ATC-Code: N03AX12 · Darreichungsform: Filmtablette · Zulassungsinhaber: Holsten Pharma GmbH - Geschäftsanschrift - · Meldungsart: Änderungsmeldung · Beginn: 17.07.2025 · Ende: 31.12.2026 · Art des Grundes: Produktionsproblem · Grund: Herstellerwechsel · Krankenhausrelevant: nein · Datum der letzten Meldung: 22.10.2026

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | gabapentin | ☐ | |
| Expected end | 2026-12-31 | ☐ | |
| Reason | manufacturing_problem or other | ☐ | |
| Country | DE | ☐ | |

Checked by: ________  Date: ________

## 6. `bwl-40310980` (de)

Source: BWL supply disruption, open data (observation 2026-12-06). <https://health.ld.admin.ch/fones/supply-disruptions/observation/2026-12-06/4031098067bd4222a0b1574f5a49f0fe>

> Versorgungsstörung Humanarzneimittel (BWL, Meldestelle Heilmittel) — Produkt: AZITHROMYCIN Spirig HC Filmtabl 500 mg 3 Stk · ATC-Code: J01FA10 · GTIN: 7680676540036 · Status: offen · Beginn der Störung: 21.08.2026 · Voraussichtliches Ende: 02.04.2027 · Publikation: 28.08.2026 · Letzte Aktualisierung: 29.10.2026 · Bemerkung: Ware mit kurzem Verfall erhältlich

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | azithromycin | ☐ | |
| Expected end | 2027-04-02 | ☐ | |
| Reason | other or foreign_shortage | ☐ | |
| Country | CH | ☐ | |

Checked by: ________  Date: ________

## 7. `bwl-5097f89e` (de)

Source: BWL supply disruption, open data (observation 2026-12-06). <https://health.ld.admin.ch/fones/supply-disruptions/observation/2026-12-06/5097f89e6ea549e287a00ab4b5a70a29>

> Versorgungsstörung Humanarzneimittel (BWL, Meldestelle Heilmittel) — Produkt: PARACETAMOL Sintetica 500 mg/50ml 10 Btl 50 ml · ATC-Code: N02BE01 · GTIN: 7680587160040 · Status: offen · Beginn der Störung: 02.06.2025 · Voraussichtliches Ende: 09.08.2027 · Publikation: 30.06.2025 · Letzte Aktualisierung: 16.07.2025 · Bemerkung: Vertriebsunterbruch Andere Dosierungsstärken verwenden

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | paracetamol or acetaminophen | ☐ | |
| Expected end | 2027-08-09 | ☐ | |
| Reason | other or foreign_shortage | ☐ | |
| Country | CH | ☐ | |

Checked by: ________  Date: ________

## 8. `bwl-3851b860` (fr)

Source: BWL supply disruption, open data (observation 2026-10-28). <https://health.ld.admin.ch/fones/supply-disruptions/observation/2026-10-28/3851b860469e441bb4f352f2b12faed9>

> Perturbation de l'approvisionnement en médicaments à usage humain (OFAE, bureau de notification pour les produits thérapeutiques) — Produit: CLINDAMYCIN PHOSPHAT Pfizer 600 mg/4ml amp 4 ml CLINDAMYCIN PHOSPHAT Pfizer 600 mg/4ml 10 amp 4 ml · Code ATC: J01FF01 · GTIN: 7680618980036, 7680618980043 · Statut: ouvert · Début de la perturbation: 27.07.2026 · Fin prévue: 30.10.2026 · Publication: 07.07.2026 · Dernière mise à jour: 12.10.2026 · Remarque: marché alimenté grâce aux stocks obligatoires

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | clindamycin | ☐ | |
| Expected end | 2026-10-30 | ☐ | |
| Reason | other or foreign_shortage | ☐ | |
| Country | CH | ☐ | |

Checked by: ________  Date: ________

## 9. `bwl-061168f9` (fr)

Source: BWL supply disruption, open data (observation 2026-12-06). <https://health.ld.admin.ch/fones/supply-disruptions/observation/2026-12-06/061168f9aaa043dd8443f504a52d0e7d>

> Perturbation de l'approvisionnement en médicaments à usage humain (OFAE, bureau de notification pour les produits thérapeutiques) — Produit: ENDOXAN subst sèche 500 mg flac · Code ATC: L01AA01 · GTIN: 7680254420910 · Statut: ouvert · Début de la perturbation: 04.02.2026 · Fin prévue: 31.12.2026 · Publication: 05.02.2026 · Dernière mise à jour: 28.08.2026 · Remarque: Une éventuelle substitution doit être décidée individuellement

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | cyclophosphamide | ☐ | |
| Expected end | 2026-12-31 | ☐ | |
| Reason | other or foreign_shortage | ☐ | |
| Country | CH | ☐ | |

Checked by: ________  Date: ________

## 10. `bwl-01a1d022` (it)

Source: BWL supply disruption, open data (observation 2026-12-06). <https://health.ld.admin.ch/fones/supply-disruptions/observation/2026-12-06/01a1d02245c9784993a6cdd90314c2fb>

> Perturbazione dell'approvvigionamento di medicamenti per uso umano (UFAE, ufficio di notifica per gli agenti terapeutici) — Prodotto: PREDNISON Spirig HC Tabl 5 mg 20 Stk PREDNISON Spirig HC Tabl 5 mg 100 Stk · Codice ATC: H02AB07 · GTIN: 7680688990034, 7680688990041 · Stato: aperto · Inizio della perturbazione: 12.11.2026 · Fine prevista: 29.12.2026 · Pubblicazione: 12.11.2026 · Ultimo aggiornamento: 12.11.2026 · Osservazione: In fase di chiarimento

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | prednisone | ☐ | |
| Expected end | 2026-12-29 | ☐ | |
| Reason | other or foreign_shortage | ☐ | |
| Country | CH | ☐ | |

Checked by: ________  Date: ________

## 11. `page-ansm-diprostene` (fr)

Source: official page stored by the scout runs on 2026-10-17. <https://ansm.sante.fr/disponibilites-des-produits-de-sante/medicaments/impression/1491>

>  — Diprostene, suspension injectable en seringue pré- · remplie – [bétaméthasone (dipropionate de), · bétaméthasone (phosphate sodique de)] · TENSION D'APPROVISIONNEMENT 22/04/2026 · DCI · Bétaméthasone (dipropionate de), bétaméthasone (phosphate sodique de) · Indications · Usage systémique · Rhinite allergique saisonnière après échec des autres thérapeutiques (antihistaminique par voie générale, corticoïde · intra-nasal, ou corticoïde per os en cure courte). · Usage local · Ce sont celles de la

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | betamethasone | ☐ | |
| Expected end | 2026-10 | ☐ | |
| Reason | other or foreign_shortage or export_ban | ☐ | |
| Country | FR | ☐ | |

Checked by: ________  Date: ________

## 12. `page-ansm-benzathine` (fr)

Source: official page stored by the scout runs on 2026-05-17. <https://ansm.sante.fr/actualites/arret-de-fabrication-de-la-benzathine-benzylpenicilline-du-laboratoire-sandoz-securisation-de-lapprovisionnement-en-extencilline>

> Actualité - Arrêt de fabrication de la Benzathine benzylpénicilline du laboratoire Sandoz - Sécurisation de l'approvisionnement en Extencilline — L’ANSM a été informée, par le laboratoire Sandoz, de l’arrêt de fabrication au niveau mondial de ses spécialités à base de benzathine benzylpénicilline, antibiotique de référence, en particulier pour le traitement de la syphilis. Cette décision fait suite à des problèmes industriels majeurs récurrents rencontrés à certaines étapes de fabrication de ces

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | benzathine benzylpenicillin or benzathine penicillin or benzylpenicillin benzathine or benzathine penicillin g | ☐ | |
| Expected end | no date / not stated | ☐ | |
| Reason | discontinuation or manufacturing_problem | ☐ | |
| Country | FR or EU or no date / not stated | ☐ | |

Checked by: ________  Date: ________

## 13. `page-aifa-carboplatino` (it)

Source: official page stored by the scout runs on 2026-06-23. <https://aifa.gov.it/en/-/carenza-carboplatino-teva-carboplatino-modalita-di-richiesta-d-importazione-dall-estero>

> Carenza CARBOPLATINO TEVA (carboplatino) - modalità di richiesta d — Follow us on Aifa toggle bar Search Asset Publisher Carenza CARBOPLATINO TEVA (carboplatino) - modalità di richiesta d’importazione dall’estero L’Agenzia Italiana del Farmaco rende disponibili aggiornamenti relativi al medicinale “CARBOPLATINO TEVA (carboplatino) 1 flacone 600 mg/60 ml (A.I.C. 034347068)”, non reperibile sul territorio nazionale per il quale è stata autorizzata l’importazione dall’estero del medicinale “CARBOSI

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | carboplatin | ☐ | |
| Expected end | no date / not stated | ☐ | |
| Reason | other or foreign_shortage or regulator_rule | ☐ | |
| Country | IT | ☐ | |

Checked by: ________  Date: ________

## 14. `page-basg-imurek` (de)

Source: official page stored by the scout runs on 2026-05-10. <https://basg.gv.at/marktbeobachtung/amtliche-nachrichten/detail/lieferengpass-imurek>

> Lieferengpass Imurek — Lieferengpass Imurek Kurzmeldungen | 26.07.2019 Situation in Österreich Imurek-50 mg Filmtabletten sind aufgrund erhöhter Nachfrage über die Landesgrenzen hinaus, und damit einhergehenden Kapazitätsengpässen beim Hersteller, derzeit vorübergehend nicht lieferbar. Diese Information ist auf der Webseite des Bundesamtes für Sicherheit im Gesundheitswesen (BASG) unter www.basg.gv.at im sogenannten Vertriebseinschränkungsregister öffentlich abrufbar: https://medicineshortage.ba

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | azathioprine | ☐ | |
| Expected end | 2019-09-17 | ☐ | |
| Reason | demand_surge or manufacturing_problem | ☐ | |
| Country | AT | ☐ | |

Checked by: ________  Date: ________

## 15. `page-bfarm-depotpenicillin` (de)

Source: official page stored by the scout runs on 2026-05-21. <https://bfarm.de/DE/Arzneimittel/Arzneimittelinformationen/Lieferengpaesse/depotpenicillin.html>

> Lieferengpässe - Informationen zur Verfügbarkeit von benzathin-benzylpenicillinhaltigen Arzneimitteln in parenteraler Darreichungsform und Empfehlung zur Abmilderung möglicher Engpässe — Informationen zur Verfügbarkeit von benzathin-benzylpenicillinhaltigen Arzneimitteln in parenteraler Darreichungsform und Empfehlung zur Abmilderung möglicher Engpässe 17.04.2026 Am 23. Januar 2026 wurde der Versorgungsmangel gemäß § 79 Absatz 5 AMG für benzathin-benzylpenicillinhaltigen Arzneimitteln in parente

| Field | Label | OK? | Correction |
|---|---|---|---|
| Substance (INN, English) | benzathine benzylpenicillin or benzathine penicillin or benzylpenicillin benzathine or benzathine penicillin g | ☐ | |
| Expected end | no date / not stated or 2026-12 | ☐ | |
| Reason | manufacturing_problem | ☐ | |
| Country | DE | ☐ | |

Checked by: ________  Date: ________
