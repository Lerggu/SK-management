# SK Management — roadmap

- Päivitetty: 2026-12-18
- Lähteet: versioraportit [`V1_REPORT.md`](V1_REPORT.md) … [`V8_REPORT.md`](V8_REPORT.md) ja päätöskirjaukset [`adr/`](adr/)

Tämä on yhteenveto siitä, missä ollaan ja mihin ollaan menossa. Yksityiskohdat ja perustelut ovat linkitetyissä raporteissa ja ADR:issä. Päivitä tämä tiedosto aina, kun jokin vaihe valmistuu tai omistaja tekee uuden päätöksen.

Merkinnät: ✅ valmis · 🟡 osittain tai jatkotyötä · ⏸️ odottaa omistajan päätöstä · 💡 ehdotus

## 1. Missä ollaan

Build Masterin kaikki kahdeksan julkaisua (V1–V8) ovat valmiita, ja niiden jälkeen on tehty omistajan pyytämiä lisäosia. Järjestelmä julkaistaan Azureen automaattisesti `main`-haarasta. Uusimmat muutokset ovat porttiajan varaus jokaiselle varastotilauksen erälle (2026-12-18) sekä osatoimitukset ja vastaanoton kuvat (2026-12-14).

### Build Masterin julkaisut

| Vaihe | Sisältö | Valmis | Raportti |
|---|---|---|---|
| ✅ V1 Perusta | Monen yrityksen alusta, käyttäjät ja roolit, projektit ja työmaat, henkilöstö, kalusto, dokumentit versioineen, audit-loki | 2026-10-04 | [V1](V1_REPORT.md) |
| ✅ V2 Työmaan toteutus ja talouden perusta | Tuntikirjaukset ja hyväksyntä, työmaapäiväkirja lukituksineen, budjetti versioineen ja budjetti vs. toteuma | 2026-10-04 | [V2](V2_REPORT.md) |
| ✅ V3 Tahtiohjaus | Tahtisuunnitelma baseline-versioineen, tehtävien valmius- ja estotilat, look-ahead resurssitarpeineen, aikataulun tuonti | 2026-10-05 | [V3](V3_REPORT.md) |
| ✅ V4 Logistiikka | Resurssivaraukset ristiriitojen tunnistuksella, toimitukset ja logistiikkataulu, linkitys tahtitehtäviin, konsernin yhteiset resurssit varauksina | 2026-10-05 | [V4](V4_REPORT.md) |
| ✅ V5 Nostot ja materiaalivirta | Nostosuunnitelmat ja hyväksyntä, nostoapuvälineiden tarkastukset, materiaalierät ja kaapelikelat metreittäin, QR-skannaus ja -tarrat | 2026-10-05 | [V5](V5_REPORT.md) |
| ✅ V6 Kaupallinen | Tarjoukset lukittuine versioineen, lisätöiden elinkaari, laskutusaihiot ja -vienti, ennuste ja EAC, konsernin sisäinen laskutus | 2026-10-05 | [V6](V6_REPORT.md) |
| ✅ V7 HSE ja portaalit | Havainnot ja tapaturmat puhelimella, tutkinta ja toimenpiteet, työluvat ja riskiarviot, LTIF/MVR, asiakas- ja aliurakoitsijaportaalit | 2026-10-05 | [V7](V7_REPORT.md) |
| ✅ V8 Tekoäly ja tietoturva | Rivitason tietoturva (RLS), tekoälyprojektiohjaaja, 10 €/kk/yritys -katto. Live-ajo todennettu 2026-10-05 | 2026-10-05 | [V8](V8_REPORT.md) |

### Lisäosat V8:n jälkeen

| Osa | Sisältö | Päätös | ADR / ohje |
|---|---|---|---|
| ✅ HR ja osaaminen | Henkilökortti, osaamismatriisi, arvioinnit, kortit sähköpostimuistutuksin, perehdytykset, luvat, työvaatteet ja yrityksen tavarat | 2026-10-06 | [0025](adr/0025-hr-competence.md), [HR_GUIDE](HR_GUIDE.md) |
| ✅ Tuotannonohjaus (4 vaihetta) | Tehtävätyypit ja sääntöpohjainen miehitys, tuotantokalenteri, poikkeamat puhelimella, tekoälyn miehitysehdotukset ja §27-riskit | 2026-11-17 | [0026](adr/0026-production-control.md) |
| ✅ Rotaatio | Rotaatiokalenteri, työ-/vapaarytmi, sairauslomat vain `rotation.manage`-oikeudella | 2026-11-18 | [0027](adr/0027-workforce-rotation.md) |
| ✅ Henkilötunnus | Sovellustason salaus, oma oikeus, jokainen katselu auditoidaan, ei listoissa, viennissä eikä tekoälyllä | 2026-11-18 | [0028](adr/0028-personal-identity-code.md) |
| ✅ Tiimit | Tiimit ja vetäjät, rotaatio koko tiimille kerralla | 2026-11-18 | [0029](adr/0029-teams.md) |
| ✅ Jäsenten oikeudet ja rekisteröinti | Henkilökohtaiset lisäoikeudet, rekisteröitymislomake ensimmäisellä kirjautumisella, Oma profiili -sivu (2026-12-06) | 2026-11-18 | [0030](adr/0030-member-access-and-registration.md) |
| ✅ Avustaja, vaiheet 1–2 | Ääni- ja tekstiavustaja ehdottaa toimintoja, ihminen vahvistaa; vaihe 2 (2026-12-11): projektin ohjattu perustaminen vaihe vaiheelta; puhe Azure AI Speechillä | 2026-11-18 | [0031](adr/0031-assistant.md) |
| 🟡 Markkinointiautomaatio | Hankintojen etsintä (TED, verkkohaku, kantaverkkoyhtiöt, Hilma), kirjeluonnokset, soittolistat, ihminen hyväksyy lähetykset; hienosäätö käynnissä | 2026-11-17 | [0032](adr/0032-marketing-automation.md), [MARKETING_GUIDE](MARKETING_GUIDE.md) |
| ✅ Myyntiasiakirjat | Tilausvahvistukset, laskut ja hyvityslaskut PDF:nä SK Infran asettelulla, lähetys sähköpostilla, vuokra- ja myyntiehdot | 2026-11-24 | [0033](adr/0033-sales-documents.md) |
| ✅ Työmaakartta | Työmaan pohjakuva, kohteiden raahaus kartalle, tehtävät ja poikkeamat kohteisiin | 2026-11-24 | [0034](adr/0034-site-map.md) |
| ✅ Tekoälyn kuukausikaton sarjallistus | Budjettivaraukset estävät katon ylityksen yhtäaikaisissa ajoissa | 2026-11-25 | [0035](adr/0035-ai-budget-holds.md) |
| ✅ Nosto- ja resurssitilausten tiedot | Tarkemmat tiedot logistiikkapyynnöissä | 2026-11-25 | [0036](adr/0036-lift-order-details.md) |
| ✅ Roolikohtaiset käyttäjäpolut | Jokainen rooli kävi demoprojektin läpi puhelimella ja työpöydällä; löydökset korjattu (mm. "Odottaa päätöstäsi", aliurakoitsijan dokumenttitoimitus, roolikohtainen alapalkki) | 2026-11-26 | [0037](adr/0037-role-journeys.md) |
| ✅ Varastotilaukset | Tilaus asiakkaan varastosta: työmaa tilaa, logistiikkapäällikkö hyväksyy, varasto vahvistaa ja toimittaa, työmaa kuittaa vastaanoton riveittäin; nimikkeet ja saldot, ei hintoja; uusi ulkoinen rooli Asiakkaan varasto. Jatkossa lisätty porttiajan varaus, osatoimitukset ja vastaanoton kuvat. | 2026-12-11 | [0038](adr/0038-warehouse-orders.md), [WAREHOUSE_GUIDE](WAREHOUSE_GUIDE.md) |
| ✅ Aliurakoitsijan tehtävälista | Aliurakoitsijarekisteri, käyttäjä liitetään edustamaansa aliurakoitsijaan, tahtitehtävälle tekijä; portaalissa omat tehtävät, kuittaus vastaanotetuksi ja valmiiksi-ilmoitus. | 2026-12-11 | [0039](adr/0039-subcontractor-tasks.md) |
| 🟡 Azure-tuotanto | Julkaisuputki käytössä: `main`-haara julkaistaan Azureen (viimeisin julkaisu 2026-12-13) | — | [0024](adr/0024-azure-hosting.md), [DEPLOY_AZURE](DEPLOY_AZURE.md) |

## 2. Mihin ollaan menossa

### Seuraavaksi (jatkoa jo hyväksytyille osille)
1. 🟡 **Markkinointiautomaation hienosäätö** omistajan palautteen perusteella: suomalaisten kohteiden löytyminen, hakufokukset ja tulosten laatu.
2. 🟡 **Tuotantoon vienti** ([V8-raportti, kohta 8](V8_REPORT.md)):
   - RLS-roolin myöntäminen tuotannon tietokantakäyttäjälle
   - Entra ID -kirjautumisen konfigurointi
   - SMTP-sähköposti
   - avainten hallinta Key Vaultissa (`SK_ANTHROPIC_API_KEY`, `field-key`)

### Odottaa omistajan päätöstä
| Aihe | Mitä se tarkoittaisi | Lähde |
|---|---|---|
| ⏸️ Avustaja, vaihe 3: WhatsApp | Avustaja WhatsAppissa, henkilöt tunnistetaan rekisteröinnin puhelinnumeroista. Vaatii oman hyväksynnän | [0031](adr/0031-assistant.md) |
| ⏸️ Resurssioptimointi | Automaattinen uudelleenaikataulutus ja yritysten yhteinen resurssipooli. Ehdotukset jäisivät aina ihmisen hyväksyttäviksi | [0026](adr/0026-production-control.md), [V8_PLAN](V8_PLAN.md) |
| 💤 Konsernin yhteiset resurssit tuotannonohjaukseen ja rotaatioon | Siirretty sivuun 2026-12-11: Purent ei ole enää mukana, joten yhtiöitä on käytännössä yksi. Nyt miehitysehdokkaina ja rotaatiossa ovat vain yrityksen omat henkilöt; yhteiset resurssit varataan varaussivulta | [0026](adr/0026-production-control.md), [0027](adr/0027-workforce-rotation.md) |
| ⏸️ Tekoälyn automaattiset puhelut | Vaatii erillisen päätöksen ja jokaisen henkilön ennakkosuostumuksen; nyt käytössä soittolista | [0032](adr/0032-marketing-automation.md) |

### Tunnetut rajoitukset ja mahdolliset parannukset
- ✅ **Tekoälyajot taustajonoon** (2026-12-12): katsaus ja kysymys jonoon, sivu päivittyy itsestään, kun tulos on valmis (`ai_jobs`).
- 💡 **Hilma-rajapinta:** nyt Hilman ja kantaverkkoyhtiöiden tiedot haetaan verkkohaulla; virallinen rajapinta voidaan lisätä avaimella ([0032](adr/0032-marketing-automation.md)).
- 💡 **Markkinointivastausten seuranta:** vastaukset menevät myyjien postilaatikkoihin, ja myyjä merkitsee liidin tilan käsin ([0032](adr/0032-marketing-automation.md)).
- ✅ **Varastotilausten jatko** on valmis ([0038](adr/0038-warehouse-orders.md)):
  - sähköposti-ilmoitukset ja vastaanotto materiaalieriksi (2026-12-11);
  - porttiajan varaus (2026-12-13);
  - osatoimitukset ja vastaanoton valokuvat (2026-12-14);
  - porttiajan varaus jokaiselle erälle (2026-12-18).
- 💡 **Tekoälylle REST-rajapinta** (`/api/v1`) ([V8](V8_REPORT.md)).

## 3. Pelisäännöt
- Uutta vaihetta tai ominaisuutta ei aloiteta ilman omistajan hyväksyntää. Hyväksyntä ja laajuus kirjataan ADR:iin ja [`CLAUDE.md`](../CLAUDE.md):hen.
- Jokaisesta valmistuneesta vaiheesta kirjataan raportti tai ADR, ja tämä roadmap päivitetään samassa muutoksessa.
