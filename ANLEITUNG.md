# Umfrage Weihnachts-/Neujahrsfeier – Einrichtung (ca. 15 Min.)

## Teil 1 – Google Sheet + Backend
1. Neues Google Sheet anlegen, z. B. „Umfrage Feier 2027“.
2. **Erweiterungen → Apps Script** öffnen, den Inhalt von `Code.gs` komplett einfügen und speichern.
3. Oben die Funktion **`setup`** auswählen und auf **Ausführen** klicken.
   Google fragt nach Berechtigungen. Weil das Skript dein eigenes ist, kommt die Warnung „Google hat diese App nicht überprüft“. Dort auf **Erweitert → Zu … wechseln (unsicher)** und dann **Zulassen** klicken.
   Danach gibt es im Sheet die Blätter „Antworten (roh)“ und „Auswertung“.
4. **Bereitstellen → Neue Bereitstellung → Zahnrad → Web-App**
   - Ausführen als: **Ich**
   - Zugriff: **Jeder** (wichtig: *nicht* „Jeder mit Google-Konto“)
   - Dann **Bereitstellen** und die **Web-App-URL** kopieren (endet auf `/exec`).
5. Test: Die URL mit `?action=config` dahinter im Browser öffnen. Dort sollte JSON mit `"ok":true` erscheinen.

## Teil 2 – Seite auf GitHub Pages
1. In `index.html` die eine Zeile anpassen:
   `const API_URL = 'https://script.google.com/macros/s/…/exec';`
2. Auf GitHub ein neues **öffentliches** Repo anlegen (erledigt: `Weihnachtsfeier-Umfrage`).
   Dann **Add file → Upload files → index.html** hochladen und auf **Commit** klicken.
3. **Settings → Pages → Branch: main / (root) → Save**
   Nach 1–2 Minuten ist die Seite erreichbar: **https://morbus86.github.io/Weihnachtsfeier-Umfrage/**
4. Einmal selbst testen und die Testzeile danach im Blatt „Antworten (roh)“ löschen.
   Anschließend über das Menü **Umfrage → Auswertung aktualisieren**.

Im Repo steht nur die API-URL, keine Daten. Ergebnisse auslesen kann man darüber nicht.

## Auswertung
- **Auswertung**: pro Person die *letzte* Antwort, Termine mit ✔, darunter eine Summenzeile. Der Termin mit den meisten Zusagen ist grün markiert. Ganz unten stehen die Ortsvorschläge.
- **Antworten (roh)**: alle Einsendungen mit Zeitstempel (Verlauf).
- Doppelte Namen: Die letzte Antwort zählt. Groß-/Kleinschreibung wird ignoriert, Tippvarianten wie „Tom“ und „Thomas“ aber nicht.

## E-Mail-Benachrichtigung
- **Zwischenstand:** täglich gegen 20 Uhr, aber nur, wenn neue Antworten dazugekommen sind. Die Mail nennt, wer neu abgestimmt hat.
- **Endergebnis:** am 08.12. gegen 00:15 Uhr (15 Min. nach Fristende). Danach hören die Zwischenstand-Mails auf.
- Einrichten: Code einfügen und speichern, Testzeilen löschen, dann **`mailEinrichten`** einmal ausführen und die Berechtigung erteilen. Das Protokoll zeigt Empfänger und Zeitpunkte.
- Zum Ausprobieren gibt es **`testMail`**: sendet sofort eine Mail mit dem aktuellen Stand.
- Andere Empfängeradresse: `CONFIG.mail.an` setzen und `mailEinrichten` erneut ausführen.

## Änderungen (Termine, Frist, Ort)
Den `CONFIG`-Block oben in `Code.gs` anpassen. Danach **Bereitstellen → Bereitstellungen verwalten → Stift → Version: Neue Version → Bereitstellen**.
Die URL bleibt gleich, und `index.html` muss nicht angefasst werden. Wenn sich die Frist ändert, zusätzlich `mailEinrichten` erneut ausführen.

## Später: Abstimmung über den Ort
1. In `CONFIG.ortUmfrage`: `aktiv: true`, die Frist setzen und die Orte eintragen (aus der Auswertung übernehmen).
2. Neue Version bereitstellen (siehe oben).
3. Diesen Link verschicken: **https://morbus86.github.io/Weihnachtsfeier-Umfrage/?u=ort**
4. Ergebnisse stehen im Blatt „Ort-Auswertung“.

## Textvorschlag zum Verschicken
> Hallo zusammen 🎄
> ich organisiere unsere Weihnachts-/Neujahrsfeier im Januar. Bitte tragt bis **Montag, 07.12.** ein, an welchen Terminen ihr könnt:
> https://morbus86.github.io/Weihnachtsfeier-Umfrage/
> Dauert 1 Minute, kein Login nötig. Eure Antworten sieht nur ich.
> Gruß Gregor
