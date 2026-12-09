# FSB Inkloksysteem

Webapp voor de chauffeurs: foto van de klantenlijst erin, geordende rit eruit met een
Waze-knop per klant, plus in- en uitklokken.

- Vast vertrekpunt: **Q-Food, Moortelstraat 21, 9160 Lokeren**
- Vast eindpunt: **Hollandsemolen 6, 9250 Waasmunster** (wagenpark)
- Volgorde wordt **exact** berekend tot 13 klanten, daarboven benaderd
- Inklokken: groen = automatisch op de parking, oranje = zelf ingevuld, rood = ontbreekt

---

## Wat je eenmalig nodig hebt

Twee gratis accounts, allebei zonder kaart of abonnement:

1. **Supabase** (supabase.com) — de logins en de gegevens
2. **OpenRouteService** (openrouteservice.org/dev) — de rijtijden; maak een gratis sleutel aan

---

## Stap 1 — Database klaarzetten

1. Maak op Supabase een nieuw project. Noteer het wachtwoord van de database.
2. Ga naar **SQL Editor**, plak de volledige inhoud van `supabase/schema.sql` en voer uit.

Dat maakt de tabellen aan plus de rechten: elke chauffeur ziet enkel zijn eigen ritten en
uren, de beheerder ziet alles.

## Stap 2 — De gebruikers aanmaken

De aanmeldgegevens staan in een apart bestand: **FSB-aanmeldgegevens.md**. Dat hoort
bewust niet in GitHub thuis, want die codes zijn wachtwoorden.

Iedereen meldt zich aan met zijn **voornaam** als gebruikersnaam, niet met een
e-mailadres. Niemand heeft dus een mailbox nodig. De app plakt er intern `@fsb.local`
achter; dat adres bestaat niet en dient enkel als sleutel in de database.

Ga naar **Authentication → Users → Add user**, zet **Auto Confirm User** aan, en maak per
persoon een account met het e-mailadres, het wachtwoord en de User metadata uit dat
bestand.

Bij zijn eerste aanmelding komt de chauffeur meteen op een scherm waar hij verplicht zijn
eigen wachtwoord kiest, van minstens acht tekens. Zijn eenmalige code werkt daarna niet
meer. Later kan hij het altijd opnieuw wijzigen via **Wachtwoord** bovenaan in de app.

Enkel een account met rol `beheerder` ziet het tabblad **Beheer** met de uren van iedereen.
Wil je iemand toevoegen of weghalen, dan doe je dat op dezelfde plek — aan de app zelf
verandert er niets.

## Stap 3 — De routeberekening installeren

1. Ga naar **Edge Functions → Deploy a new function**, noem ze exact `route`
   en plak de inhoud van `supabase/functions/route/index.ts`.
2. Ga naar **Edge Functions → Secrets** en voeg toe:
   `ORS_API_KEY` = je sleutel van OpenRouteService.

De functie zet de adressen om in coördinaten via het Vlaamse adressenregister (gratis, en
het nauwkeurigst voor Vlaanderen), valt voor Brussel en Wallonië terug op
OpenRouteService, haalt de rijtijdmatrix op en berekent de kortste volgorde.

## Stap 4 — De app instellen

Open `config.js` en vul de twee waarden in uit **Project settings → API**:

    SUPABASE_URL:      https://....supabase.co
    SUPABASE_ANON_KEY: ey....

Die anon-sleutel mag publiek staan — de rechten liggen in de database, niet in de sleutel.

## Stap 5 — Online zetten

Zelfde werkwijze als je andere sites: alle bestanden in een GitHub-repo, GitHub Pages
aanzetten, en een subdomein laten wijzen naar de repo (bijvoorbeeld
`inklok.jouwdomein.be`).

**Belangrijk:** de app moet via `https://` draaien, anders geeft de browser geen locatie
door en werkt het automatisch inklokken niet. GitHub Pages is standaard https, dus dat
komt vanzelf goed.

## Stap 6 — Op de telefoon zetten

Laat iedereen de link openen, zich aanmelden met zijn voornaam en zijn code, en daarna
via het menu van de browser kiezen voor *Toevoegen aan beginscherm*. Dan opent het als een app, zonder adresbalk.

De eerste keer dat iemand op **Inklokken** tikt, vraagt de telefoon toestemming voor de
locatie. Die moet op *Toestaan* staan, anders lukt enkel handmatig inklokken.

---

## Hoe het dagelijks werkt

1. De chauffeur komt aan op de parking van Q-Food en opent de app.
2. Hij tikt op **Inklokken**. Staat hij binnen 150 m van Q-Food, dan wordt zijn startuur
   automatisch vastgelegd (groen). Lukt dat niet, dan vult hij het zelf in via
   **Vergeten inklokken** (oranje) — dat kan ook onderweg.
3. Hij kiest een foto van de klantenlijst. De app leest de adressen uit, hij kijkt ze na
   en past aan waar nodig.
4. **Route berekenen** geeft de volgorde, de totale afstand en de rijtijd, met per klant
   een **Rijden**-knop die Waze opent met navigatie naar dat adres.
5. Na de laatste klant rijdt hij naar het wagenpark en vult hij zijn einduur in.

Opent hij de app later op de dag opnieuw, dan staat zijn rit van die dag er nog.

## Wat jij ziet onder Beheer

Per dag en per persoon het start- en einduur, met de kleur erbij, de gewerkte uren en
hoeveel dagen nog niet volledig zijn. Met **OK** bevestig je een handmatige of ontbrekende
invoer. **Maandoverzicht downloaden** geeft een bestand dat je in Excel kan openen voor de
loonadministratie.

---

## Goed om te weten

**Privacy.** De app bewaart alleen het tijdstip van inklokken, geen spoor van waar iemand
rijdt. De locatie wordt één keer opgevraagd, vergeleken met de parking van Q-Food, en
daarna weggegooid. Breng je mensen hier wel vooraf schriftelijk van op de hoogte.

**Volautomatisch inklokken.** Een webapp kan niet vanzelf merken dat iemand aankomt
wanneer de app dicht is — geen enkele browser laat dat toe. Daarvoor is een echte
telefoon-app nodig. De huidige opzet kan later in zo'n app gestoken worden zonder dat er
iets herbouwd moet worden.

**Kosten.** Alles draait binnen de gratis limieten: 500 routeberekeningen per dag bij
OpenRouteService — met zeven chauffeurs die elk één rit per dag plannen, zit je daar ver
onder, en het adressenregister is onbeperkt en gratis. Een gratis
Supabase-project gaat in slaap na een week zonder gebruik; bij dagelijks gebruik gebeurt
dat niet.

**Grenzen.** Maximaal 20 klanten per rit. Tot 13 klanten is de volgorde bewijsbaar de
kortste; daarboven wordt ze benaderd, en dat staat dan ook onder de rit vermeld.
