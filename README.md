# Træningslog

Selvstændigt Expo-projekt baseret på det gemte projekt [Training app i Expo Snack](https://snack.expo.dev/@oskar_loft/training-app). Brugerfladen og træningsforløbet ligger i `App.js`.

## Planlægning og øvelsesvideoer

I Kalender kan standardtiden for planen og tiden for et enkelt kommende, planlagt pas vælges mellem 15 og 75 minutter. Et enkelt pas har sin egen tidsvisning med én skyder. Planen tilpasser antal øvelser og sæt efter den valgte tid. Tiderne er omtrentlige og inkluderer plads til opvarmning og pauser. Åbn demonstrationerne ved øvelserne i kalenderen eller under træningen. Alle videolinks åbner på YouTube.

Vælg **Skift øvelse** i kalenderen eller i et aktivt, planlagt pas, før du har registreret sæt for øvelsen. Alternativerne vælges ud fra bevægelsens træningsfokus og planens udstyr. Valget gemmes for det valgte pas. Du kan vælge den oprindelige øvelse igen via samme menu.

**Træn** foreslår dagens planlagte pas eller passet på den dato, du kommer fra i kalenderen. Den første øvelse vælges automatisk. Når dens planlagte sæt er gemt, foreslås den næste øvelse. Tidligere gentagelser og vægt kan bruges direkte eller rettes. For sideplanke registreres sekunder pr. side, og Fremskridt viser længste hold. Du kan også starte et pas uden plan.

Under **Træn** viser **Sidst** det tilsvarende sæt fra seneste pas med øvelsen. Pausetimeren starter efter nye sæt og kan justeres eller slås fra. Under **Historik** kan et pas gemmes som en skabelon med øvelser og antal sæt. **Fremskridt** viser den højeste vægt pr. antal gentagelser. Når du skifter en øvelse i planen, kan du gemme dit valg som standard for kommende pas med den plan.

Slet et fejlagtigt gemt pas under **Historik**. Sættene forsvinder fra fremskridt, og en tilknyttet planlagt dato frigøres. Brug **Fjern pas fra kalenderen** for at fjerne en enkelt planlagt forekomst. Den handling kan fortrydes fra kalenderdatoen.

## Estimater efter alder

`strengthEstimates.js` beregner tal for hvert alderstrin fra 18 til 100 år. Modellen interpolerer mellem alderspunkter og viser en separat modelleret fordeling for hver af grupperne kvinder og mænd. Den viser den valgte gruppes percentil, afrundet til 5 kg for stangløft og hele enheder for øvrige øvelser. Antagelserne er illustrative, især for stangløft, kropsvægtsøvelser og de ældste aldre.

- Bænkpres bruger historiske referencepunkter for utrænede som pejlemærke. Eksempelvis står grænsen omkring 95. percentil for utrænede mænd på 18–29 år ved 92,1 kg. Appens estimater bygger på egne antagelser om både utrænede og trænede, og den øvre hale er derfor en modelantagelse. [Beam & Adams, tabel 4.3](https://studentebookhub.com/wp-content/uploads/2024/preview/9781259913884.pdf#page=52)
- For squat og dødløft fungerer målinger hos personer med meget forskellig træningserfaring samt konkurrencedata som kontrol af størrelsesordenen. Konkurrencedataene beskriver løftere og deres resultater bliver ikke brugt direkte som befolkningens percentiler. [Isenmann m.fl.](https://www.nature.com/articles/s41598-026-60646-z) · [van den Hoek m.fl.](https://research.monash.edu/en/publications/normative-data-for-the-squat-bench-press-and-deadlift-exercises-i/)
- For grebsstyrke og lodret hop er en del af alderspunkterne forankret i publikationernes tabeller. Modellen laver sine egne mellemregninger mellem aldrene og for alderstrin med sparsom dækning. [Tomkinson m.fl., tabel 2](https://pmc.ncbi.nlm.nih.gov/articles/PMC11863340/) · [Statistics Canada, tabel 4](https://www150.statcan.gc.ca/n1/pub/82-003-x/2019010/article/00002/tbl/tbl04-eng.htm)
- For armbøjninger og sit-ups bruges historiske gennemsnit og testserier som pejlemærker, fordi testmåder og deltagere varierer. Appens armbøjninger er på tæerne for alle, så normer for armbøjninger på knæene bruges ikke som percentiler for samme øvelse. [Canada Fitness Survey, tabel 25](https://publications.gc.ca/collections/collection_2016/statcan/CS82-545-1985-eng.pdf#page=52) · [Collegeundersøgelse af standardarmbøjninger](https://pubmed.ncbi.nlm.nih.gov/35992503/)

## Kør lokalt

På Mac kan du dobbeltklikke på `Start-test.command` for at starte webtesten på [127.0.0.1:8092](http://127.0.0.1:8092/). Lad Terminal stå åbent, hvis du starter webtesten ved at dobbeltklikke. Opdatér siden for at se de seneste gemte ændringer.

Brug Node.js 24. Installér afhængighederne, og behold den genererede `package-lock.json` i Git.

```sh
npm install
npx expo install --check
npx expo-doctor
npm run typecheck
npm start
```

`npm run web` åbner webudgaven. Nye filer kan skrives i TypeScript, mens `App.js` fortsat bruger JavaScript.

## Gratis iPhone-test via hjemmeskærmen

Byg webudgaven med `npx expo export --platform web`, og læg indholdet af `dist` på en statisk webhost med HTTPS. På iPhone kan testere åbne linket i Safari, vælge **Føj til hjemmeskærm**, slå **Åbn som webapp** til og trykke **Tilføj**. Hver tester opretter sin egen lokale profil. Profiler og historik fra localhost flytter ikke automatisk til den nye adresse.

## Intern test til iPhone og Android

`eas.json` har en intern profil med en installerbar Android-APK og iOS-distribution til registrerede enheder. Log ind med Expo-kontoen `oskar_loft`, der er angivet som ejer i `app.json`. Kør `init` én gang for at knytte projektmappen til et EAS-projekt, og behold det genererede projekt-id i appens konfiguration.

```sh
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest build --profile preview --platform android
```

Android-testeren kan åbne buildets installationslink på telefonen. Til den interne iPhone-version skal Expo kunne bruge et Apple Developer Program-medlemskab, og testtelefonen skal registreres før buildet.

```sh
npx eas-cli@latest device:create
npx eas-cli@latest build --profile preview --platform ios
```

[Expo-dokumentation om intern distribution](https://docs.expo.dev/build/internal-distribution/)

## iPhone-beta til venner med TestFlight

Træningslog bruger `dk.oskarloft.traeningslog` som iOS-bundle-id. Når Apple Developer Program-medlemskabet er aktivt, bruges samme id til appen i App Store Connect. Knyt først projektet til Expo-kontoen med `eas init`, hvis det endnu ikke har et EAS-projekt-id. Byg iOS med butikssignering via profilen `testflight`.

```sh
npx eas-cli@latest build --profile testflight --platform ios
```

Upload det godkendte build til App Store Connect via EAS Submit. Vælg det konkrete build under upload. For senere uploads af samme appversion skal iOS-buildnummeret stige.

```sh
npx eas-cli@latest submit --platform ios
```

I App Store Connect skal appens TestFlight-oplysninger udfyldes. Opret først en intern gruppe, og opret derefter en gruppe til vennerne som eksterne testere. Føj buildet til gruppen, og send det til TestFlight-godkendelse. Når Apple har godkendt det, kan du dele et invitationslink. En offentlig App Store-udgivelse er et separat trin.

[Expo om TestFlight-builds](https://docs.expo.dev/tutorial/eas/ios-production-build/) · [Apple om eksterne testere](https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers)

## Lokal træningshistorik

`min-traeningslog-v2` gemmer afsluttede pas, det aktive pas og aldersprofilen. Hvis v2 mangler, indlæser appen `min-traeningslog-v1` og grupperer de ældre sæt efter dato. Den installerede app får sit eget lager. Historik fra Snack kræver eksport fra den oprindelige Snack på den enhed, hvor data blev gemt, og import i den selvstændige app. Den funktion skal tilføjes, hvis de eksisterende data skal med.

## Privat GitHub-repo

Initialisér Git i denne mappe. Commit projektfilerne og `package-lock.json`, når installationen er gennemført. Opret et privat repository i GitHub, og brug det som `origin`. `.gitignore` udelader installerede afhængigheder, genererede native mapper og almindelige lokale signeringsfiler.

## Gemmestatus og feedback på webappen

Et pas kan fortsætte på en enhed, hvor brugeren allerede har åbnet sin konto og hentet loggen. Ændringer gemmes først lokalt pr. konto og sendes automatisk, når nettet vender tilbage. Den installerede webapp kan genåbne offline, når den har hentet appens filer, og den gemte session stadig kan åbnes. Log ind med netforbindelse første gang. Øvelsesvideoer kræver fortsat netforbindelse.

Konflikter, hvor den samme del af loggen er redigeret på to enheder, vises under gemmestatus. En bruger kan vælge, hvilken af de overlappende ændringer der skal bevares. Uafhængige ændringer flettes automatisk.

Testfeedback gemmes i medlemmets eksisterende log og er kun tilgængelig for den pågældende bruger og projektets administratorer. Som administrator kan du se feedback i Supabase SQL Editor uden at ændre databasen:

```sql
select feedback ->> 'createdAt' as modtaget,
       feedback ->> 'page' as side,
       feedback ->> 'message' as besked
from public.training_journals
cross join lateral jsonb_array_elements(coalesce(journal -> 'feedback', '[]'::jsonb)) as feedback
order by modtaget desc;
```

## Aldersestimater, favoritter og fællesskab

Sammenligningen bruger de separate kurver for kvinder og mænd i `strengthEstimates.js`. Valget er en referencegruppe. Kurverne for almindelige stangløft er illustrative, da store styrkeløftsdatasæt består af konkurrenceudøvere. Grebsstyrke og hop har mere relevante referenceundersøgelser. Modellen beskriver ikke en repræsentativ dansk befolkning.

- [Tomkinson m.fl. · internationale normer for grebsstyrke](https://pubmed.ncbi.nlm.nih.gov/39647778/)
- [Statistics Canada · hop efter alder og køn](https://www150.statcan.gc.ca/n1/daily-quotidien/211027/dq211027c-eng.pdf#page=2)
- [Van den Hoek m.fl. · konkurrenceudøvere i squat, bænkpres og dødløft](https://pubmed.ncbi.nlm.nih.gov/39060209/)

Appen bruger Epleys formel `vægt × (1 + gentagelser / 30)` for sæt med 2–10 gentagelser. Ved én gentagelse bruges den faktiske vægt. Bænkpres med håndvægte, maskiner og andre varianter tæller separat i logbogen. Indtast bedste måling for grebsstyrke, lodret hop og sit-ups på ét minut, så den kan sammenlignes med testmetoden.

Øvelsesbiblioteket omfatter 914 navne og øvelsesvarianter. Det bruger felterne navn, udstyr og primær muskel fra [Free Exercise DB](https://github.com/yuhonas/free-exercise-db) med danske navne for almindelige øvelser og supplerende navne fra Training Log. Se `EXERCISE-DATA-LICENSE.md`. Favoritter synkroniseres med brugerens øvrige logdata. Brugerens egne øvelsesnavne og historiske sæt bevares.

Fællesskabet bruger `supabase/migrations/20261212000000_training_social.sql` oven på de to eksisterende migrationer. Kør migrationen i det Supabase-projekt, som webappen bruger, før webudgaven udgives. De nye tabeller har slået RLS til og giver ingen direkte adgang til webklienterne. Kontoen skal tilmelde sig fællesskabet. Et afsluttet pas kan deles med godkendte venner og tilmeldes centerrekorder uafhængigt. Ranglisterne bruger det tungeste faktiske sæt pr. bruger og er selvrapporterede. Et slettet pas kan ikke længere vises, og stop af deling fjerner passet fra begge visninger. Der bruges hverken GPS eller e-mail til at finde venner.

Den første centerliste dækker Københavns Kommune og Frederiksberg med 70 navngivne steder. Den kombinerer [SATS](https://www.sats.dk/traeningscenter?clubId=415), [FitnessX](https://fitnessx.dk/find-center/), [LOOP Fitness](https://loopfitness.dk/centre-koebenhavn/), [PureGym](https://www.puregym.dk/find-center/koebenhavn), [GYM3s PureGym-liste](https://gym3.app/da/fitnesscentre/kaede/puregym/kobenhavn-dk) og [Fitnesskompasset](https://fitnesskompas.dk/kommune/koebenhavn). Geografiske katalogoplysninger fra GYM3 er baseret på © [OpenStreetMap-bidragydere](https://www.openstreetmap.org/copyright), ODbL. De tilsvarende ODbL-afledte oplysninger er tilgængelige i `copenhagenGyms.json`. Bevar centerets id mellem udgivelser, så gamle delinger stadig henviser til den rigtige afdeling.
