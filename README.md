# Dauerkarten

Web-App für unsere BVB-Dauerkarten: Wer nimmt bei welchem Heimspiel welche Karte, was ist geplant, was wurde genutzt, was ist bezahlt.

- **Spielplan automatisch** von OpenLigaDB (Bundesliga, DFB-Pokal, Champions League – nur Heimspiele). Nicht terminierte Spieltage werden als „Termin offen“ angezeigt und aktualisieren sich, sobald die DFL die Anstoßzeiten festlegt („neu terminiert“).
- **Karten:** Stefan R., Stefan W., Stefan W. 63 (nutzt standardmäßig Ole, sonst Geld an Stefan W.), Bernd, Beppo, SOPA-Card (Geld an Stefan R.). Bei Bedarf pro Spiel zuschaltbar: J.P. (Geld an Stefan W.) und bis zu zwei Zusatzkarten.
- **Feste Gäste** in der Auswahl: Ole, Lea, Malte, Janne, Tessa, Lotta, Merle (weitere über „Gast eintragen …“).
- **Punkt hinter dem Namen:** gelb = eingetragen, aber noch nicht abgesprochen · grün = bestätigt. Antippen schaltet um.
- **€-Kästchen = bezahlt.** Erscheint nur, wenn jemand anderes als der Geldempfänger die Karte nimmt.
- **Übersicht:** Nutzungszähler pro Karte (Ziel 14 von 17 Bundesliga-Heimspielen), wer wie oft da war, offene Zahlungen.
- Ein gemeinsames Passwort für alle. Kosten: keine.

Ohne Eintrag in `config.js` läuft die App im **Demo-Modus** (Beispieldaten, nur im eigenen Browser). So kann man sie vorher ausprobieren: `index.html` über einen lokalen Webserver öffnen oder einfach zuerst auf GitHub Pages veröffentlichen.

---

## Einrichtung (einmalig, ca. 30–45 Minuten)

Die Menüpunkte bei Supabase und GitHub können sich in der Benennung leicht ändern; die Schritte bleiben gleich.

### 1. Supabase-Projekt anlegen
1. Auf <https://supabase.com> ein kostenloses Konto anlegen (Anmeldung mit GitHub geht).
2. **New project**: Name z. B. `dauerkarten`, Region **Central EU (Frankfurt)**, Datenbank-Passwort generieren lassen und sicher aufheben (wird für die App nicht gebraucht).

### 2. Tabellen anlegen
1. Im Projekt links **SQL Editor** öffnen.
2. Den kompletten Inhalt von `supabase/setup.sql` einfügen und **Run** klicken. Es sollte „Success“ erscheinen.

### 3. Gruppen-Login anlegen und Registrierung sperren
1. **Authentication → Users → Add user → Create new user**
   - E-Mail: `gruppe@dauerkarten.app` (muss mit `loginEmail` in `config.js` übereinstimmen; es wird keine Mail verschickt)
   - Passwort: euer gemeinsames Passwort
   - **Auto Confirm User** anhaken
2. **Wichtig:** Unter **Authentication → Sign In / Providers** (bzw. „Settings“) die Option **„Allow new users to sign up“ ausschalten**. Sonst könnte sich jemand mit dem öffentlichen Schlüssel ein eigenes Konto anlegen und die Daten lesen.

### 4. Schlüssel in `config.js` eintragen
Unter **Project Settings → API Keys** (oder über den Button **Connect**):
- **Project URL** → `supabaseUrl`
- **Publishable key** (`sb_publishable_…`) bzw. bei älteren Projekten **anon public** → `supabaseKey`

Diese beiden Werte sind für den Browser gedacht und dürfen öffentlich im Repository stehen. Geschützt sind die Daten durch Login und Zugriffsregeln. Den **secret / service_role**-Schlüssel niemals eintragen.

### 5. Auf GitHub Pages veröffentlichen
1. Neues **öffentliches** Repository anlegen (z. B. `dauerkarten`) und alle Dateien dieses Ordners hochladen (inkl. `.github`).
   GitHub Pages ist im kostenlosen Tarif nur für öffentliche Repositories verfügbar.
2. **Settings → Pages → Build and deployment**: Source „Deploy from a branch“, Branch `main`, Ordner `/ (root)`, **Save**.
3. Nach 1–2 Minuten ist die App unter `https://<github-name>.github.io/dauerkarten/` erreichbar.

### 6. An die anderen weitergeben
Link und Passwort schicken. Auf dem Handy als App ablegen:
- **iPhone (Safari):** Teilen-Symbol → „Zum Home-Bildschirm“
- **Android (Chrome):** Menü ⋮ → „App installieren“ bzw. „Zum Startbildschirm hinzufügen“

Das Login bleibt auf dem Gerät gespeichert.

### 7. Wachhalten (empfohlen)
Supabase pausiert kostenlose Projekte nach einer Woche ohne Zugriffe (Daten bleiben erhalten, Reaktivieren per Klick im Dashboard unter „Resume project“).
Der Workflow `.github/workflows/keepalive.yml` ruft die Datenbank alle drei Tage kurz auf. Er läuft automatisch, sobald `config.js` ausgefüllt ist. Einmal prüfen: Reiter **Actions** im Repository → falls nötig Actions aktivieren → „Supabase wach halten“ → **Run workflow**.
Hinweis: GitHub schaltet zeitgesteuerte Workflows in öffentlichen Repositories ab, wenn 60 Tage lang nichts im Repository passiert. GitHub schickt vorher eine Mail; dann im Reiter Actions „Enable workflow“ klicken.

---

## Bedienung

- **Am Rechner (ab ca. 1360 px Fensterbreite)** erscheinen die Spiele als Saison-Matrix: eine Zeile pro Spiel, eine Spalte pro Karte, nach Monaten gruppiert. Auf Tablets und mittleren Fenstern stehen die Spiele zweispaltig, auf dem Handy untereinander.
- **Kommende / Vergangene / Übersicht** oben umschalten. Die nächsten drei Spiele sind aufgeklappt, die anderen per Tippen.
- Pro Karte im Auswahlfeld eintragen, wer sie nimmt. „Gast eintragen …“ für Leute außerhalb der Gruppe. Einträge lassen sich jederzeit ändern.
- **„Eigene Karten eintragen“** setzt bei einem Spiel jeden auf seine eigene Karte (nur leere Felder).
- **＋ J.P.** und **＋ Zusatzkarte** (am Rechner „＋ J.P.“ / „＋ Zusatz“ rechts in der Zeile) schalten die optionalen Karten für ein Spiel zu. Am Rechner erscheinen ihre Spalten nur, wenn sie irgendwo genutzt werden. Bei Zusatzkarten erscheint das €-Kästchen, sobald jemand eingetragen ist; sie zählen nicht im Nutzungszähler.
- **Entfernen:** am Handy „entfernen“ unter dem Kartennamen, am Rechner **×** in der Zelle. Ist schon jemand eingetragen, fragt die App einmal nach (nochmal tippen).
- **Wer hat was geändert:** Jedes Gerät fragt einmal „Wer bist du?“ (ändern über ⋯). Am Handy steht unter dem Kartennamen, wer zuletzt geändert hat und wann; am Rechner beim Überfahren der Zelle. Die **Übersicht** zeigt unten den **Verlauf** der letzten 60 Änderungen. Das beruht auf Vertrauen – die Auswahl ist kein Login.
- **Crypto-Card:** eigener Tab mit aktuellem Guthaben, Summe der Einzahlungen (Haben) und Ausgaben (Soll), einer Grafik (Balken = Ausgaben je Spiel, Linie = Guthaben danach), einer Tabelle je Spiel und allen Buchungen mit laufendem Saldo. „＋ Abbuchung“ schlägt automatisch das letzte Heimspiel bis zum Buchungsdatum vor (änderbar); jede Buchung lässt sich über ✎ ändern oder löschen.
- **Punkt** antippen: gelb (noch nicht abgesprochen) ↔ grün (bestätigt). Neue Einträge starten gelb; wechselt die Person, wird der Punkt wieder gelb und das €-Kästchen geleert.
- **€-Kästchen** abhaken, sobald bezahlt ist.
- Bei vergangenen Spielen bedeutet ein leeres Feld „nicht genutzt“ – das zählt beim Nutzungszähler.
- **Personen-Filter** (Stefan R., Bernd …): zeigt nur Spiele, bei denen diese Person eine Karte hat.
- **✎** am Spiel: eigene Anstoßzeit setzen (falls OpenLigaDB hinterherhinkt) oder Spiel ausblenden. Über **＋** oben lassen sich Spiele manuell anlegen.
- **⋯ → Spielplan jetzt abgleichen** holt den Spielplan sofort; sonst passiert das automatisch alle drei Stunden beim Öffnen.

## Grenzen
- OpenLigaDB wird von Freiwilligen gepflegt; neue Anstoßzeiten können mit Verzögerung ankommen.
- Ob ein Spieltag terminiert ist, leitet die App ab: Haben alle Spiele eines Spieltags dieselbe Anstoßzeit, gilt er als nicht terminiert.
- Bei Pokal-Heimspielen nach einer Auslosung erscheint das Spiel, sobald es bei OpenLigaDB eingetragen ist.
- Zur neuen Saison stellt die App automatisch um (ab Juli). Sollte OpenLigaDB das Kürzel eines Wettbewerbs ändern, lässt es sich in `config.js` unter `leagues` anpassen.
- Ob eine an andere weitergegebene Dauerkarte für die 14-Spiele-Regel des BVB zählt, prüft die App nicht – sie zählt jede genutzte Karte als genutzt.
