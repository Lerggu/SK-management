# Varastotilaukset – käyttöohje

Varastotilauksilla työmaa tilaa nimikkeitä asiakkaan varastosta. Järjestelmä seuraa tilauksen jokaista vaihetta ja pitää varaston saldot ajan tasalla. Hintoja ei käsitellä. Valikossa: **Tuotannonohjaus → Varastotilaukset**.

## Kulku
1. **Työmaa tilaa** (työnjohtaja, työmaapäällikkö): *Uusi tilaus* → työmaa, varasto, nimikkeet ja määrät, tarvittaessa "tarvitaan viimeistään" -päivä. Tilaus tallentuu luonnokseksi, jota voi muokata. *Lähetä hyväksyttäväksi*.
2. **Logistiikkapäällikkö hyväksyy** (logistiikkakoordinaattori, projektijohtaja): tilaus näkyy etusivun *Odottaa päätöstäsi* -laatikossa. *Hyväksy*, tai *Hylkää* perustelun kanssa.
3. **Varasto vahvistaa**: varasto merkitsee, kuinka paljon kustakin nimikkeestä toimitetaan (0 = ei toimiteta) ja toimituspäivän. Jos mitään ei voida toimittaa: *Ei voida toimittaa* ja syy.
   Kun toimituspäivä on vahvistettu, logistiikkapäällikkö voi varata tilauksen sivulla **porttiajan**. Toimitus näkyy silloin porttinäkymässä ja logistiikkataululla.
4. **Varasto toimittaa**: *Merkitse toimitetuksi*. Toimitetut määrät vähennetään varaston saldosta. Jos saldo ei riitä, järjestelmä ei hyväksy toimitusta.
5. **Työmaa kuittaa vastaanoton**: kirjaa saapuneet määrät. Jos jotain puuttuu tai on vaurioitunut, kirjoita rivin huomautus. Vajaus näkyy tilauksessa. Liitä tarvittaessa **kuvia** (vauriot, rahtikirja) suoraan puhelimen kameralla. Kuvia voi lisätä myöhemminkin toimituserän kohdalta, enintään 10 kuvaa erää kohden.

### Osatoimitukset
Varasto voi toimittaa tilauksen useassa **erässä**. Toimittaessaan varasto kirjoittaa kenttiin vain sen määrän, joka lähtee nyt. Kun työmaa on kuitannut erän ja osa on vielä toimittamatta, tilauksen tila on **Osatoimitettu, loput tulossa**, ja riveillä näkyy *Toimittamatta*-määrä.

- Varasto lähettää seuraavan erän samalta sivulta. Työmaa kuittaa jokaisen erän erikseen.
- Jos loput eivät tule, varasto merkitsee viimeisen erän kohdalle *Viimeinen toimitus – loput eivät tule*. Tilauksen voi myös sulkea jälkikäteen kohdasta *Sulje toimittamatta jäänyt osa* (varasto tai logistiikkapäällikkö, perustelun kanssa).
- Kaikki erät ja niiden kuvat näkyvät tilauksen sivulla kohdassa *Toimituserät*.

Jokaisesta vaiheesta lähtee sähköposti seuraavalle osapuolelle (logistiikkapäällikölle, varastolle tai tilaajalle). Vastaanoton yhteydessä saapuneet rivit voi kirjata myös työmaan materiaalieriksi, jolloin niitä voi seurata *Materiaalit*-sivulla.

Tilauksen voi perua ennen ensimmäistä toimitusta: työmaa itse niin kauan kuin tilaus odottaa hyväksyntää, logistiikkapäällikkö siihen asti, kun tavara lähtee varastosta.

## Varaston henkilöt
Asiakkaan varaston henkilöt kutsutaan järjestelmään roolilla **Asiakkaan varasto** ja liitetään projektiin (*Asetukset → Käyttäjät → Kutsu*, valitse projekti). He näkevät vain varastotilaukset ja oman varastonsa saldot.

- **Saldot**: varaston sivulla jokaisen nimikkeen kohdalla *Kirjaa saldomuutos*. Valitse *Saapuminen varastoon (+)* tai *Inventaariokorjaus (±)*. Korjaukseen kirjoitetaan aina syy, ja se voi olla negatiivinen (esim. −3).
- **Uusi nimike**: koodi, nimi ja yksikkö (kpl, m …). Saldo alkaa nollasta.

Jos varasto ei käytä järjestelmää, logistiikkapäällikkö tai projektipäällikkö voi kirjata vahvistuksen, toimituksen ja saldot varaston puolesta (esim. sähköpostilla tulleen vahvistuksen perusteella).

## Varaston perustaminen
Logistiikkakoordinaattori, projektipäällikkö tai projektijohtaja: *Varastotilaukset → Uusi varasto* → projekti, nimi, omistaja (asiakas) ja osoite.

Kaikki vaiheet ja saldomuutokset tallentuvat muutoslokiin.
