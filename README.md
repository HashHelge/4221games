# 4221-Games

Kleine Spieleseite für die Abteilung. Reines HTML/CSS/JS ohne Build-Schritt, läuft direkt auf GitHub Pages.

**Spiele**
- **Schach** (angelehnt an bekannte Online-Schachseiten):
  - lokal an einem Gerät oder online zu zweit (Schach weiterhin per Code/Link)
  - Zeitkontrollen (Bullet, Blitz, Schnellschach) oder **Arbeitsmodus** ohne Uhr
  - Figuren ziehen oder anklicken, mögliche Züge werden angezeigt
  - Premoves (online), Materialanzeige, Züge mit ← → nachspielen
  - Chat mit Emotes (online)
  - **Kollegen-Bots** ohne Zeitlimit, z. B. der „Denkorsch Bot“ nach Dennis' Lichess-Partien
  - LVM-Logo auf dem grünen Eckfeld (Datei `img/lvm-logo.png`)
- **Vier gewinnt**: gegen den Bot (Leicht / Mittel / Schwer) oder online zu zweit. **Direkt-Beitritt ohne Code:** Vier gewinnt öffnen → du bist in einer Lobby, der nächste, der es öffnet, spielt automatisch mit (wie am Casinotisch). Aus der Lobby kannst du jederzeit gegen den Bot wechseln. Revanche mit getauschten Farben.
- **Schiffe versenken**: 10×10, klassische Flotte (5, 4, 3, 3, 2), Schiffe dürfen sich nicht berühren, bei Treffer darf man nochmal. Gegen den Bot oder online zu zweit – Direkt-Beitritt ohne Code wie bei Vier gewinnt.
- **Casino** (`casino.html`): Blackjack, Poker, Roulette, Crash und Plinko mit einem gemeinsamen Konto und einer Bestenliste.
- **Roulette**: europäisch (eine Null), ein Tisch für alle ohne Plätze. Zahlen (35:1), Rot/Schwarz, Gerade/Ungerade, 1–18/19–36 (1:1), Dutzende und Kolonnen (2:1). Countdown startet mit dem ersten Einsatz.
- **Crash**: Ein grünes Pferd galoppiert, der Multiplikator steigt, bis es stürzt. Auszahlen per Knopf oder automatisch bei einem gewählten Multiplikator. Der Sturzpunkt bleibt bis zum Sturz geheim; beim Auszahlen zählt die Serverzeit des Klicks.
- **Plinko**: 16 Reihen, Multiplikatoren von 0,5× bis 16×. Einsatz pro Kugel wählen (10 bis 1.000 €) und 1, 2, 3, 5 oder 10 Kugeln auf einmal fallen lassen. Der Weg jeder Kugel wird in der Datenbank ausgelost (Auszahlungsquote ca. 99 %). Leertaste wirft auch.
- **Blackjack**: ein Tisch für alle mit 5 Plätzen – hinsetzen und mitspielen, ohne Code.
  - 1.000 € Startguthaben, alle 12 Stunden (0 und 12 Uhr) 1.000 € abholbar (nicht ansammelbar)
  - Einsätze 10 / 50 / 100 / 200 / 500, Regeln: 6 Decks, Dealer steht auf 17, Blackjack zahlt 3:2, Verdoppeln und Teilen
  - Bestenliste mit Krone für Platz 1, ein versteckter Mülleimer für Pleitegeier
  - Den Dealer spielt automatisch der Browser eines Spielers am Tisch
- **Poker** (Texas Hold'em, No Limit): ein Tisch mit 6 Plätzen, hinsetzen ohne Code. Es geht los, sobald zwei am Tisch sitzen.
  - gleiche Währung wie Blackjack, Blinds 10 / 20 €, Seitentöpfe bei All-in, Auswertung beim Showdown
- **Trinkgeld:** An beiden Tischen kann man dem Croupier 50 € geben – er bedankt sich vor allen.
- **Profil** (Startseite): Name, Flair-Emoji und Profilbild, gilt für alle Spiele
- **Imposter**:
  - *Online*: Jede:r spielt am eigenen Handy. **Ohne Code:** Alle, die Imposter → Online öffnen, landen in derselben Runde (ein gemeinsamer Raum). Die erste Person startet ab 3 Mitspielern. Rolle erscheint auf dem eigenen Gerät, Abstimmung im Spiel.
  - *Ein Handy*: Pass-and-Play, das Gerät geht reihum.

**Geld für andere Spiele:** Bei Imposter (online), Schach (online und gegen Bots), Vier gewinnt und Schiffe versenken (online und gegen den Bot) gibt es 250 € für einen Sieg, 100 € fürs Verlieren und 175 € bei Remis. Damit niemand Geld „farmt“: pro Spiel höchstens 10 bezahlte Partien am Tag (Imposter 20), Mindestlänge (Schach 10 Halbzüge, Vier gewinnt 6 eigene Steine, Schiffe 10 eigene Schüsse). Lokales Schach und Imposter an einem Handy bringen kein Geld.

Die Online-Funktionen laufen über Supabase (kostenlos). Hell- und Dunkelmodus lassen sich oben rechts auf jeder Seite umschalten.

## 1 · Auf GitHub online stellen

1. Neues Repository anlegen, z. B. `4221-games` (Public).
2. Den **Inhalt** dieses Ordners hochladen (*Add file → Upload files*), Ordnerstruktur beibehalten.
3. *Settings → Pages* → Source: **Deploy from a branch**, Branch `main`, Ordner `/ (root)` → **Save**.
4. Nach 1–2 Minuten ist die Seite unter `https://<dein-name>.github.io/4221-games/` erreichbar.

Ohne Supabase funktionieren schon: Imposter mit einem Handy und lokales Schach.

## 2 · Supabase für die Online-Funktionen

1. Auf [supabase.com](https://supabase.com) registrieren (am einfachsten mit dem GitHub-Konto).
2. **New project**: Name `4221-games`, Datenbank-Passwort vergeben, Region **Frankfurt (eu-central-1)**. 1–2 Minuten warten.
3. Links **SQL Editor → New query** → kompletten Inhalt von `supabase/schema.sql` einfügen → **Run**. Es muss „Success“ erscheinen.
4. **Project Settings → API Keys** (bzw. *API*): **Project URL** und den **anon**- bzw. **publishable**-Key kopieren.
5. In GitHub `js/config.js` öffnen → Stift-Symbol → beide Werte eintragen → **Commit changes**:
   ```js
   export const SUPABASE_URL = "https://xxxx.supabase.co";
   export const SUPABASE_KEY = "dein-key";
   ```
6. Nach 1–2 Minuten `https://<dein-name>.github.io/4221-games/test.html` öffnen. Die Seite prüft alles und sagt bei einem Fehler genau, was zu tun ist.

Hinweise:
- Der anon/publishable Key darf öffentlich sein. In der Datenbank liegen nur Spieldaten.
- Wer technisch versiert ist, kann im Browser die Rollen der Runde auslesen. Fürs Büro-Spiel egal.
- Kostenlose Projekte pausieren nach ca. 1 Woche ohne Nutzung → im Supabase-Dashboard auf **Restore** klicken.
- `schema.sql` darf mehrfach ausgeführt werden (z. B. nach Updates).

## So läuft Online-Imposter

1. Jede Person wählt *Imposter → Online* und gibt beim ersten Mal ihren Namen ein – danach landen alle automatisch in derselben Runde.
2. Ein Code ist nicht nötig. (Der erste, der beitritt, wird Host; verlässt der Host, übernimmt automatisch der nächste.)
3. Der Host stellt Imposter-Anzahl und Kategorien ein und startet die Runde (ab 3 Personen).
4. Jede:r tippt auf die eigene Karte. Dann wird reihum geredet, angefangen bei der angezeigten Person.
5. Der Host startet die Abstimmung. Wenn alle abgestimmt haben, wird automatisch aufgelöst.
6. Wird ein Imposter am meisten gewählt, gewinnen die Zivilisten. Errät der Imposter danach noch das Wort, tippt der Host **Imposter hat das Wort erraten**.

Verlässt der Host den Raum, übernimmt automatisch die nächste Person.

## Struktur

```
index.html               Startseite
schach.html              Schach
imposter.html            Imposter (beide Modi)
css/style.css            Design (Farben oben unter :root)
css/schach.css           Design des Schachbretts (Brettfarben oben)
js/theme.js              Hell/Dunkel-Umschalter
img/lvm-logo.png         LVM-Logo fürs Schachbrett (selbst ablegen)
img/bots/                Bilder der Bots (selbst ablegen)
bots/*.json              Eröffnungsbücher der Bots (aus Lichess-Partien erzeugt)
js/bots.js               Liste der Bots: Name, Bild, Sprüche
js/engine.js             Schach-Engine der Bots (Stockfish, sonst Ersatz-Engine)
js/config.js             Supabase-Zugangsdaten
js/common.js             Hilfsfunktionen
js/schach.js             Schach
js/imposter.js           Imposter, ein Handy
js/blackjack.js          Blackjack (Tisch, Dealer, Auszahlung)
poker.html, js/poker.js  Poker-Tisch
js/pokerlogic.js         Poker-Regeln (Setzrunden, Seitentöpfe)
js/pokereval.js          Poker-Handbewertung
js/casino.js             Trinkgeld für den Croupier
casino.html              Casino-Übersicht (js/casino-hub.js, css/casino.css)
roulette.html            Roulette (js/roulette.js, css/roulette.css)
crash.html               Crash (js/crash.js, css/crash.css, js/horse.js = das Pferd)
plinko.html              Plinko (js/plinko.js, css/plinko.css)
viergewinnt.html         Vier gewinnt (js/c4.js, js/c4logic.js = Regeln + Bot)
schiffe.html             Schiffe versenken (js/bs.js, js/bslogic.js = Regeln + Bot)
js/duel.js               Online-Partien zu zweit (Direkt-Beitritt, Revanche)
css/duel.css             Design von Vier gewinnt und Schiffe versenken
js/rewards.js            Geld für gewonnene / gespielte Partien
js/room.js               Gemeinsamer Tisch ohne Plätze (Roulette, Crash)
js/wallet.js             Konto-Karte, Bonus, Namensabfrage
admin.html, js/admin.js  Admin-Tool (nicht verlinkt)
js/localdb.js            Übungsmodus für Blackjack ohne Supabase
js/profile.js            Profil, Bestenliste
js/home.js               Startseite mit Profil-Editor
css/blackjack.css        Design des Blackjack-Tischs
js/imposter-online.js    Imposter, online
js/woerter.js            Wortpaare
supabase/schema.sql      Datenbank-Setup
test.html                Verbindungstest für Supabase
```

## Wörter erweitern

In `js/woerter.js` Paare ergänzen: `["Wort A", "ähnliches Wort B"]`. Welches davon das „echte“ ist, wird pro Runde zufällig entschieden.

## Figuren

Die Schachfiguren sind der freie Standardsatz „cburnett“ von Colin M.L. Burnett (CC BY-SA 3.0), wie auf Wikipedia und Lichess. Sie werden beim Öffnen von cdn.jsdelivr.net geladen. Klappt das nicht (z. B. Firmen-Firewall), erscheinen einfache Ersatzfiguren.

## Kollegen-Bots

Ein Bot spielt in bekannten Stellungen die Züge der Person aus ihren Lichess-Partien (so oft, wie sie sie gespielt hat). Danach rechnet Stockfish, gedrosselt auf die Wertungszahl der Person. Gegen Bots gibt es kein Zeitlimit.

- **Bild ändern:** Datei nach `img/bots/` legen, Name wie in `js/bots.js` bei `image`.
- **Sprüche ändern:** in `js/bots.js` unter `say` (Begrüßung, Sieg, Niederlage, Remis) und `intro`.
- **Neuen Bot hinzufügen:** Partien als PGN von Lichess herunterladen (ohne Bullet) und an Claude geben. Daraus entsteht eine Datei `bots/name.json`, dazu kommt ein Eintrag in `js/bots.js`.
- Stockfish wird beim ersten Bot-Spiel von cdnjs.cloudflare.com geladen. Ist das blockiert, spielt eine eingebaute, schwächere Ersatz-Engine.

## Blackjack – gut zu wissen

- Das Profil hängt am Browser. Wer auf einem anderen Gerät weiterspielen will: Startseite → Profil bearbeiten → „Auf anderem Gerät weiterspielen“ → Link dort öffnen.
- Bonus und Mülleimer prüft die Datenbank mit der Serverzeit (deutsche Zeit), Auszahlungen werden pro Runde nur einmal gebucht.
- Wer technisch versiert ist, könnte im Browser die nächste Karte sehen oder am Kontostand drehen. Für ein Büro-Spiel mit Spielgeld ist das in Ordnung.
- **Absicherung der Kontostände:** Kontostände lassen sich aus dem Browser nicht direkt ändern, nur über die Funktionen der Datenbank (Gratis-1000, Mülleimer, Casino-Abrechnung, Plinko, Belohnungen, Admin). Die Casino-Abrechnung kappt Gewinne passend zu den Einsätzen (Blackjack 8×, Roulette 35×, Crash 499×, Poker nur so viel, wie andere verlieren) und bucht nur Runden der letzten 3 Stunden.
- **Schneeflocken:** dezente, animierte Flocken auf allen Seiten. An- und ausschalten im Admin-Tool (Häkchen „Schneeflocken auf der Seite anzeigen", Spalte `site_config.snow`). Bei „Bewegung reduzieren" im Betriebssystem bleiben sie automatisch aus.
- **Lauftext im Hauptmenü:** Über Profil und Bestenliste läuft ein Hinweistext durch. Ändern oder ausblenden im Admin-Tool unter „Lauftext im Hauptmenü“; der Text liegt in der Tabelle `site_config`.
- **Erfolge** (`erfolge.html`, Link bei „Dein Profil"): je Spiel drei Ränge mit Fortschrittsbalken (z. B. Blackjack 10.000/50.000/100.000 € gewonnen, Schach 5/25/50 Siege). Ein freigeschalteter Rang gibt einen Titel, den man hinter den Namen legen kann (`profiles.title`).
- **Statistik** (`stats.html`, versteckt – Klick aufs Profilbild im Hauptmenü): alle interessanten Werte je Spiel (gewonnenes Geld, beste Hand, bester Crash-Multiplikator, Plinko-Kugeln, Siege …). Die Zähler stehen in `player_stats` und werden serverseitig von den Abrechnungen mitgeschrieben.
- **Shop** (`shop.html`, Link bei „Dein Profil"): Hier gibt man das verdiente Geld für Kosmetik aus – alles rein optisch.
  - *Flairs*: 12 Premium-Emojis zum Kaufen und neben dem Namen anlegen.
  - *Avatar-Rahmen*: Bronze (5.000), Silber (10.000), Gold (20.000), Platin (50.000, schimmert). Nur der Reihe nach erwerbbar.
  - *Kartenrücken* (Blackjack/Poker) und *Schachbretter*: je 2.500 €, LVM-Grün 10.000 €.
  - *Lauftext-Tagespass* (25.000 €): einen Tag lang den Lauftext im Hauptmenü bestimmen.
  - Gekauft/angelegt wird nur über Datenbank-Funktionen; Besitz steht in `inventory`, Preise in `shop_items`. Käufe stehen im Kontoprotokoll als „Shop".
- **Popup-Nachricht an einen Spieler:** Im Admin-Tool bei einem Konto auf „Nachricht" tippen und Text senden. Der Spieler sieht sie als Popup, sobald er die Seite das nächste Mal öffnet; nach dem Wegklicken kommt sie nicht wieder (Tabelle `player_messages`).
- **Kontoprotokoll:** Jede Änderung eines Kontostands wird mit Zeit, Betrag und Weg gespeichert. Im Admin-Tool unten unter „Kontoprotokoll“; Auffälliges ist rot markiert.
- Weiterhin möglich für Leute mit Entwicklertools: Spielergebnisse im Browser des Spielleiters manipulieren oder Karten anderer sehen (der Spielstand liegt offen in der Datenbank). Große Sprünge fallen aber im Protokoll auf.
- Bei Schiffe versenken liegen die Schiffe beider Seiten in der Datenbank. Wer die Entwicklertools bedienen kann, könnte schummeln – gleiches Prinzip wie oben.
- Kontostände zurücksetzen (in Supabase, SQL Editor): `update public.profiles set balance = 1000;`

## Admin-Tool

Du kannst einen Spieler **zum Admin ernennen** (Knopf „Zum Admin machen"). Er bekommt dann ein 🔑 neben dem Flair und im Hauptmenü einen Button zum Admin-Tool – die PIN muss er trotzdem eingeben.

Unter `…/admin.html` (nirgends verlinkt) kannst du Konten umbenennen, den Kontostand ändern, Konten löschen, **Spieler vom Tisch werfen** (Knopf „Vom Tisch" – entfernt jemanden von Blackjack- und Poker-Plätzen, falls er den Platz blockiert, z. B. nach zugeklapptem Laptop). Mit „Nachricht" schickst du einem Spieler ein Popup, das er beim nächsten Öffnen sieht.

**PIN einrichten** – einmalig im Supabase SQL Editor (nicht in die schema.sql schreiben, die liegt öffentlich auf GitHub):

```sql
insert into public.app_admin (id, pin) values (1, 'DEINE-PIN') on conflict (id) do update set pin = excluded.pin;
```

Mit derselben Zeile änderst du die PIN später. Die PIN prüft die Datenbank; die Tabelle mit der PIN ist von außen nicht lesbar.
Hinweis: Weil die Spiele ohne Login laufen, könnte jemand mit Technikkenntnis die Spieltabellen auch direkt verändern. Die PIN schützt das Admin-Tool, nicht die ganze Datenbank.
