# TAGGO

Videoanalyse für Eishockey und Teamsport unter Windows und macOS: Videos taggen, auf dem Video zeichnen, Szenen vergleichen und als Video, CSV oder PDF exportieren.

## Setup.exe direkt am PC bauen (ohne GitHub)

1. **Node.js** (Version „LTS“) von https://nodejs.org installieren. Das ist einmalig nötig.
2. Diesen Ordner entpacken, z. B. nach `C:\TAGGO-Code`.
3. **`Setup-bauen.bat`** doppelklicken. Beim ersten Mal werden etwa 300 MB geladen, das dauert ein paar Minuten.
4. Danach öffnet sich der Ordner `dist` mit `TAGGO-Setup-….exe`. Diese Datei kannst du auf beide PCs kopieren und installieren.

Falls eine Meldung mit „symbolic link“ erscheint: `Setup-bauen.bat` mit Rechtsklick → **Als Administrator ausführen**.

## Alternativ: Setup.exe über GitHub

1. Auf GitHub ein **neues Repository** anlegen, z. B. `reifenplatzer` (privat geht auch).
2. **Alle Dateien und Ordner** aus diesem ZIP hochladen (*Add file → Upload files*, Ordner einfach hineinziehen).
   Wichtig ist auch der Ordner **`.github`** mit `workflows/build.yml`.
   Falls er beim Hochladen fehlt (Windows zeigt Ordner mit Punkt manchmal nicht an): *Add file → Create new file*, als Namen
   `.github/workflows/build.yml` eintippen und den Inhalt der Datei hineinkopieren.
3. Oben auf **Actions** klicken. Der Lauf „Setup bauen (Windows und Mac)“ startet von selbst (sonst links auswählen → *Run workflow*).
4. Nach ca. 5–8 Minuten ist der Lauf grün. Lauf anklicken → unten bei **Artifacts** auf **TAGGO-Setup** klicken.
   Du bekommst eine ZIP-Datei, darin liegt `TAGGO-Setup-1.0.0.exe`.
5. Die Setup.exe auf beiden PCs ausführen.
   Windows zeigt eventuell „Der Computer wurde durch Windows geschützt“, weil das Programm nicht signiert ist:
   **Weitere Informationen → Trotzdem ausführen**.

## Mac-Version (ab Version 1.6.0)

GitHub baut bei jedem Lauf auch die Mac-Version mit. Im Lauf unten bei **Artifacts** auf **TAGGO-Mac** klicken. In der ZIP-Datei liegen zwei Dateien:
- `TAGGO-…-Mac-arm64.dmg` für Macs mit Apple-Chip (M1, M2, M3 … – alle Macs ab Ende 2020),
- `TAGGO-…-Mac-x64.dmg` für ältere Macs mit Intel-Prozessor.

Installieren: `.dmg` öffnen und TAGGO in den Ordner **Programme** ziehen.
Weil TAGGO nicht von Apple beglaubigt ist, blockiert der Mac den ersten Start. So erlaubt man es einmalig:
TAGGO öffnen → Meldung schließen → **Systemeinstellungen → Datenschutz & Sicherheit** → unten bei TAGGO **Dennoch öffnen**.
Meldet der Mac „TAGGO ist beschädigt“, im Programm **Terminal** einmal eingeben: `xattr -cr /Applications/TAGGO.app`
(Für eine Version ohne diese Meldungen braucht man ein Apple-Entwicklerkonto, ca. 99 € im Jahr.)

**Neue Version:** Dateien auf GitHub ersetzen, in `package.json` die `version` erhöhen (z. B. `1.0.1`). GitHub baut automatisch neu.
Die Setup.exe einfach starten: Sie aktualisiert TAGGO ohne Nachfragen und startet es danach. Nichts vorher deinstallieren.
Projekte, Panels und Lizenz-Key bleiben erhalten.

## Lizenz-Keys

TAGGO startet nur mit einem gültigen **Lizenz-Key**. Jeder Key gilt für **genau ein Gerät** (Geräte-ID) und hat ein
**Ablaufdatum** (1 Jahr, ein festes Datum oder unbegrenzt). 14 Tage vor dem Ablauf erinnert TAGGO daran.

**Ablauf:**
1. Der Kunde installiert TAGGO. Auf der Lizenz-Seite steht seine **Geräte-ID** (z. B. `7F3K-92QM-XA41`) mit Knopf **Kopieren**.
   Diese ID schickt er dir.
2. **TAGGO-Keygen** starten (Verknüpfung auf dem Desktop oder `Lizenz-erstellen.bat`): Name, Geräte-ID und Laufzeit eingeben,
   **Key erzeugen**. Der Key ist sofort in der Zwischenablage. Ein Tippfehler in der Geräte-ID wird sofort angezeigt.
3. Key per E-Mail oder WhatsApp schicken, der Kunde fügt ihn ein – fertig.

Der Key besteht nur aus Ziffern und Großbuchstaben in Fünfergruppen (wie bei CoachD). Groß/klein, Leerzeichen,
Zeilenumbrüche oder Text drumherum stören nicht. Auf einem anderen Computer wird der Key abgelehnt.

**Updates:** Die Freischaltung bleibt bei Updates erhalten – auch nach Deinstallieren und Neuinstallieren
(Sicherung in `~/.taggo/lizenz.json`). Alle früher ausgestellten Keys bleiben gültig, auch die alten `RP1.…`-Keys.
Das prüft `npm test` vor jedem Bau automatisch.

**Keygen:** zeigt alle ausgestellten Keys (Doppelklick kopiert), exportiert sie als CSV und sichert alles auf einen USB-Stick.
Liegt der Lizenz-Ordner woanders, einfach **Ordner ändern …** klicken. Standard: `DokumenteReifenplatzer-Lizenz`.

**Key sperren oder löschen (ab 1.10.0):** In der Key-Liste hat jede Zeile **Sperren** und **Löschen**.
- **Sperren:** Der Key funktioniert nicht mehr – am PC innerhalb von etwa 1 bis 2 Minuten, in der Web-App nach etwa 2 bis 3 Minuten, auch wenn TAGGO gerade läuft (ab 1.13.0).
  Ist das Gerät offline, greift die Sperre, sobald es wieder Internet hat.
  **Entsperren** macht es rückgängig. Dafür lädt der Keygen eine Sperrliste zu GitHub hoch (nur unlesbare Kennungen, keine Namen).
  Einmalig nötig: **GitHub-Zugang …** im Keygen – dort steht Schritt für Schritt, wie man den Zugang (Token) erstellt.
  Ohne Internet merkt sich der Keygen die Sperre und lädt sie später hoch („ausstehend“).
- **Ausmisten:** Keys ankreuzen (oder **Abgelaufene auswählen**) und **Ausgewählte löschen**. **↶ Rückgängig** holt sie zurück.
- **Löschen:** entfernt den Key nur aus der Liste im Keygen. Der Key selbst funktioniert weiter – soll er nicht mehr gehen, erst sperren.
- Am PC wirkt das Sperren erst ab Version 1.10.0 (älteren Versionen fehlt die Prüfung). Die Web-App ist immer aktuell.

**Wichtig:** Keys können nur mit der Datei `privater-schluessel.pem` im Lizenz-Ordner erstellt werden.
Diese Datei **niemals weitergeben und nie auf GitHub hochladen**, aber unbedingt **sichern** (Keygen → *Sichern (USB-Stick) …*).
Geht sie verloren, können keine neuen Keys mehr erstellt werden.

### Web-App (iPad, Android, Browser)

Die Web-App liegt unter **https://bode171.github.io/TAGGO/** und wird bei jedem Hochladen automatisch aktualisiert.
Auch sie startet nur mit einem Key – derselbe Keygen, dieselben Keys, ebenfalls an eine Geräte-ID gebunden.
- **iPad/iPhone:** Zuerst Safari → Teilen-Symbol → **Zum Home-Bildschirm**, dann TAGGO über das Symbol öffnen und erst
  dort die Geräte-ID schicken (Safari und das Symbol haben verschiedene Geräte-IDs; die App weist darauf hin).
- Die Geräte-ID wird im Browser gespeichert. Werden die Website-Daten gelöscht oder wird ein anderer Browser benutzt,
  gibt es eine neue ID – dann braucht es einen neuen Key.
- Alte `RP1.…`-Keys gehen in der Web-App nicht (sie sind meist an kein Gerät gebunden).

## Bedienung in Kürze

- **Projekt** (oben links): pro Spiel oder Training ein Projekt. Darin können mehrere Videos liegen.
- **Video hinzufügen** oder die Videodatei ins Bild ziehen. iPhone-Videos (HEVC) werden meistens direkt abgespielt.
  Falls nicht, auf **In MP4 umwandeln** klicken.
- **Taggen:** Video abspielen und rechts auf einen Tag-Button klicken oder dessen Taste drücken.
  Jeder Klick erzeugt einen Clip (Sekunden davor/danach sind pro Button einstellbar).
  **Dauer-Buttons** (⏱): erster Klick = Start, zweiter Klick = Ende.
- **Zusätze** (Spieler, Bewertung, Drittel) gehören immer zum markierten Clip.
- **Zeichnen:** links ein Werkzeug wählen (Pfeil, Linie, Kreis, Highlight, Text …). Das Video hält dabei automatisch an.
  Die Zeichnung wird an dieser Stelle gespeichert. Beim Abspielen hält das Video dort an (✋, Dauer einstellbar).
  📷 speichert das Standbild mit Zeichnung als PNG.
- **Clips:** Liste rechts, mit Filtern nach Tag, Zusatz, Video und Favorit. **Playlist** spielt die gefilterten Clips nacheinander ab.
- **Export:** Playlist als ein MP4-Video, Clips einzeln in einen Ordner, Liste als CSV (Excel) oder Bericht als PDF.
  Beim Video-Export lassen sich **Zeichnungen einbauen**: Das Video hält an jeder Zeichnung für die gewählte Zeit an (Standbild mit Zeichnung) und läuft dann weiter.
  Optional wird der **Clip-Titel** (Tag + Zusätze) oben links eingeblendet.
- **Textfelder:** Werkzeug **T** wählen und ins Video klicken. Text eingeben (Umschalt + Enter = neue Zeile), Größe und Stil wählen (dunkler, heller oder farbiger Kasten, nur Schrift).
  Auf ein vorhandenes Textfeld klicken (oder mit ⬚ doppelklicken) = bearbeiten oder löschen.
- **Elemente bearbeiten:** Jedes Element (Pfeil, Linie, Kreis, Rechteck, Highlight, Textfeld) mit der Maus anfassen und ziehen = verschieben.
  Angetippt zeigt es weiße **Ecken zum Ziehen** (Pfeil/Linie: die Enden) und eine Leiste mit **🗑 Entfernen** und **↔ Mittig**.
  Bei Textfeldern bestimmen die Ecken die Breite – der Text bricht an Wortgrenzen um, zu lange Wörter werden nach Silben getrennt;
  dazu **A− / A+** (Schriftgröße), **≡ Text zentriert** und **✎ Text ändern**.
- **Follow (⌖, Laufweg):** Video anhalten, Werkzeug ⌖ wählen und einen Spieler antippen (oder einen Rahmen um ihn ziehen).
  Im Fenster **Nummer** (erscheint als Schild am Kreuz), Name, **Farbe** und Spur (ganzer Weg oder kurzer Schweif) wählen.
  **Mehrere Spieler:** „+ Weiterer Spieler“ und den nächsten antippen – dann **Verfolgen starten** (oder Leertaste/Enter):
  alle werden gleichzeitig verfolgt, jeder in seiner Farbe. Jeder neue Spieler bekommt automatisch eine freie Farbe vorgeschlagen.
  Liegt ein Kreuz daneben: oben den Spieler wählen und im Bild auf ihn tippen (bei nur einem Spieler einfach antippen).
  Verliert TAGGO einen Spieler, hält das Video an: antippen – oder mit ✕ ohne ihn weiter. **Fertig** oder Esc beendet.
  Schwenkt die Kamera, wird das ausgeglichen, damit die Spur auf dem Eis bleibt (bei fester Kamera im Fenster ausschalten).
  Nachträglich: Spieler oben in der Leiste anklicken = Nummer, Name, Farbe ändern oder löschen. Ein vorhandenes Kreuz im Bild
  antippen = ab dieser Stelle weiter verfolgen. Laufwege sind auch in Präsentation und Video-Export zu sehen.
- **Raum A / Raum B (Fläche zwischen Spielern):** Video anhalten, Werkzeug wählen und 3 bis 8 Spieler antippen. TAGGO zeigt die Fläche dazwischen, durchsichtig und leicht schraffiert.
  **▶ Mitlaufen lassen** (oder Abspielen): die Fläche bewegt sich mit den Spielern. Ecken auf leerem Eis bleiben dort liegen. Oben steht für jeden Punkt ein Feld (**Punkt 1 ✕**, **Punkt 2 ✕** …): das ✕ löscht genau diesen Punkt. **📌 Nur hier zeigen** speichert die Fläche als feste Zeichnung. Zwei Räume mit eigener, wählbarer Farbe; beide können gleichzeitig laufen.
- **Rücksprung-Marker (↩):** Wer beim Taggen zwischendurch einen Clip anschaut, landet mit **R** oder dem grünen Knopf **↩ 25:43** wieder an der Stelle, wo er war.
  TAGGO merkt sich die Stelle automatisch, sobald ein Clip angeklickt wird. Mit 📍 (Umschalt + R) lässt sich der Marker auch selbst setzen.
  Der Marker ist in der Zeitleiste grün zu sehen und bleibt im Projekt gespeichert.
- **✂ Zuschneiden:** Nach dem Hinzufügen eines Videos (oder oben über **✂ Zuschneiden**) öffnet sich ein Fenster wie in Apple „Fotos“:
  Die **gelben Griffe** am Bildstreifen an Spielbeginn und Spielende ziehen – Warm-up und Ehrung werden ausgeblendet.
  Werbung, Wiederholungen oder Pausen mittendrin: **„✂ Bereich entfernen“** – TAGGO führt dich: zum Anfang gehen → **„Startmarker setzen“**, zum Ende gehen →
  **„Endmarker setzen“**, dann **„✂ Cut“** (Meldung „Bereich von … bis … entfernt.“). Vertan? **„↶ Rückgängig“** nimmt die letzte Änderung zurück
  (✕ am Bereich = doch behalten, gelbe Griffe = genau anpassen). Mit der **🔍 Lupe** zeigt der Streifen 3 Minuten – sekundengenau.
  Clips, die über einen weggeschnittenen Bereich gehen, lassen ihn auch beim Export aus.
  Die Originaldatei bleibt unverändert. Beim Abspielen springt TAGGO über die ausgeblendeten Teile, die Zeitleiste zeigt nur das Spiel,
  und Auto-Tag sieht sich nur die behaltenen Teile an (schneller).
- **Textfelder:** Dunkler, heller oder farbiger Kasten, nur Schrift – oder **🎨 Eigene Farben**: Kasten in beliebiger Farbe oder durchsichtig,
  Deckkraft einstellbar, eigene Schriftfarbe (z. B. weißer Kasten mit roter Schrift). Gestrichelt (┄) gilt für Linie, Pfeil, Freihand, Kreis und Rechteck.
- **🦴 Skelett (Frontansicht, z. B. Torwart):** Gelenke werden erkannt und mit Linien verbunden (links blau, rechts orange).
  **🥅 Torwart** zeigt dazu Kopf (Kreis), Schultern (Linie), Handschuhe (Kästen) und Schienen (lange Rahmen).
  **Handschuhe** / **Schultern**: gestrichelte Linie – grün = gerade, gelb = etwas schief, rot = schief. **Spuren** zeigt den Bewegungsablauf
  von Händen und Füßen der letzten 3 Sekunden. **Person auswählen:** einfach antippen (oder einen Rahmen um sie ziehen), noch einmal antippen oder „✕ Abwählen“ = abwählen. **▭ Torwart markieren**: einen Rahmen um den Torwart ziehen, dann Kopf, Fanghand und Stockhand antippen (jeweils überspringbar). TAGGO verfolgt Rahmen, Kopf und Handschuhe und sucht das Skelett nur im Rahmen – andere Spieler und Trainer werden nicht beachtet. Ist TAGGO unsicher, zeigt es lieber nichts als etwas Falsches.
  **📌 Als Zeichnung** speichert das Skelett an dieser Stelle – es wird präsentiert und exportiert.
  Läuft ohne Internet auf dem Gerät (MediaPipe, genaues Modell). Bei starkem Gegenlicht oder von der Seite ungenauer.
- **Torwart:** Panel **„Torwart“** mit Parade, Gegentor, Rebound, Puck festgehalten, Torwart spielt Puck, Hinter dem Tor, Breakout und
  Technik-Begriffen (Read, Depth, Tracking, Centershift, Patience, Puckhandling …). Im Auto-Tag: **🥅 Torwart-Szenen** (unser, gegnerischer oder beide Torwarte)
  – Vorschläge für Spiel direkt am Tor; „Pfiff“, wenn das Spiel danach stand.
- **☑ Auswahl (Clips frei zusammenstellen):** Jeder Clip hat eine feste **Nr.** (steht in der Clip-Liste, ändert sich nicht, wenn andere Clips gelöscht werden).
  Über **☑ Auswahl** Nummern eintippen, z. B. `2, 3, 5, 11, 104-107`, oder auf **„Alle Clips von …“** tippen: alle Tore, alle Bullys,
  alle Clips von Spieler #4, Favoriten oder die gerade gefilterten Clips (z. B. Filter „Tor“ + „#4“ = nur die Tore von #4). Nochmal tippen nimmt sie wieder heraus.
  Dann **„Als ein Video“** (zusammengeschnitten), **„Einzeln speichern“** oder **▶︎ Abspielen**. Auf dem iPad öffnet sich danach das Teilen-Fenster.
- **✨ Auto-Tag (Beta):** Oben neben „Video hinzufügen“. Wählen: **Wir spielen Heim (dunkles Trikot) oder Auswärts (helles Trikot)** –
  eine genaue Trikotfarbe ist nur nötig, wenn hell/dunkel nicht passt. Dann auswählen, was gesucht wird: **offensiv/defensiv**,
  **Bullys** (mit Ort: Mitte, Angriffs-/Verteidigungsdrittel, neutrale Zone) und **Tor/Gegentor**. TAGGO sieht sich dann das ganze Video an
  (am PC ca. 5–15 Minuten pro Spiel). Unten läuft ein Balken mit Restzeit; die Clips erscheinen schon während der Analyse. **Abbrechen** behält, was bis dahin gefunden wurde.
  - **📋 Anzeigetafel markieren (empfohlen):** Auf einem Standbild nacheinander die **Tor-Zahl des Heimteams**, die **des Gastteams** und (falls eingeblendet)
    die **Spieluhr** antippen oder einen Rahmen darum ziehen. Funktioniert mit jeder Liga und jeder Einblendung – TAGGO muss die Ziffern nicht lesen,
    es sieht nur, wann sie sich ändern: Ändert sich die Tor-Zahl dauerhaft, ist das ein **Tor** (und man weiß, für wen). Läuft die Spieluhr nach einer
    Unterbrechung wieder an, ist das ein **Bully**. Einblendungen, Logos und Wiederholungen werden herausgefiltert. Die Markierung wird für die nächsten Spiele gemerkt.
  - Die Spielrichtung erkennt TAGGO am Torwart des dunklen Teams (bzw. der gewählten Farbe), für jedes Drittel neu (Seitenwechsel).
  - Ohne Anzeigetafel sind Tore nur **Vorschläge** (gelb markiert): Ein Mittelbully mitten im Drittel deutet auf ein Tor. Bitte kurz prüfen.
  - Automatische Clips haben ein ✨. Der ✨-Filter zeigt nur diese. Mit 🗑 neben den Filtern werden **alle gerade angezeigten Clips** gelöscht
    (z. B. Filter „Bully“ + ✨ = alle automatischen Bullys). Strg+Z macht es rückgängig. Einzelne Clips wie immer mit Entf.
  - **Vor-/Nachlauf …** (unten beim markierten Clip): ändert Sekunden davor/danach für **alle Clips dieses Tags** auf einmal – so sieht man, wie eine Situation entstanden ist.
  - Funktioniert am besten mit einer festen Kamera von der Tribüne, die dem Spiel folgt (keine TV-Übertragung mit Schnitten und Wiederholungen).
- **Präsentation:** erst in der Analyse taggen und zeichnen, dann im Reiter **Präsentation** zeigen. Links stehen alle Clips gut lesbar nach Tags geordnet, rechts läuft das Video so groß wie möglich.
  Klick auf einen Clip = abspielen, ▶︎ neben einem Tag = alle Clips dieses Tags, ↑/↓ = Clip wechseln, **F** = Vollbild, **B** = Liste ein/aus.
- **Vergleich:** zwei Videos oder Clips nebeneinander oder übereinander. **▶︎ Beide starten** startet beide Videos im selben Moment, **⟲ Startpunkte** setzt beide auf ihren Startpunkt zurück. Bildgenau weiterschalten, synchron oder einzeln.
  Bei jedem Video einen eigenen Startpunkt setzen.
- **Einstellungen (⚙ oben rechts):** Darstellung **Dunkel** oder **Hell**, Lizenz anzeigen und ändern.
- **Statistik:** Anzahl pro Tag, Aufteilung nach Spieler, Bewertung usw., pro Video. Auch als PDF.
- **Tag-Panels:** Buttons, Farben, Tasten, Zeiten und Zusatz-Gruppen frei einrichten.
  Unter **+ mehrere …** lassen sich Rückennummern auf einmal eintragen.

### Tastenkürzel

| Taste | Funktion |
|---|---|
| Leertaste | Abspielen / Pause |
| ← / → | 1 Bild zurück / vor |
| Umschalt + ← / → | 5 Sekunden zurück / vor |
| [ / ] | langsamer / schneller |
| ↑ / ↓ | vorheriger / nächster Clip |
| Enter | markierten Clip abspielen |
| I / O | Clip-Start / -Ende auf aktuelle Stelle |
| Entf | markierten Clip löschen |
| Strg + Z | rückgängig |
| R | zurück zum Rücksprung-Marker (wo du zuletzt warst) |
| Umschalt + R | Rücksprung-Marker hier setzen |
| L / M | Schleife / Ton |
| F11 | Vollbild |

Die Tasten der Tag-Buttons haben Vorrang vor diesen Kürzeln.

## Zwei PCs

Jeder PC speichert seine Projekte und Panels getrennt (unter `%APPDATA%\TAGGO\daten`).
So bringst du etwas auf den anderen PC:

- **Panel:** Tag-Panels → **Export** → Datei auf den anderen PC kopieren → dort **Import**.
- **Projekt:** Projekt-Menü → **Export** (`.reifen`-Datei) und die **Videos** mitkopieren → auf dem anderen PC **Projekt importieren**.
  Liegen die Videos dort in einem anderen Ordner, fragt das Programm danach: **Video suchen …** anklicken und die Datei auswählen.

## Für Entwickler

```
npm install
npm start          # Programm starten
npm run dist       # Setup.exe bauen (unter Windows)
npm run dist:mac   # .dmg bauen (nur auf einem Mac)
```

Aufbau: `main.js` (Fenster, Dateien, ffmpeg, Video-Protokoll mit Range), `preload.js` (Brücke),
`src/` (Oberfläche: `app.js`, `draw.js`, `timeline.js`, `compare.js`, `stats.js`, `panels.js`).
Für Export und Umwandeln ist ffmpeg über `ffmpeg-static` eingebaut.
