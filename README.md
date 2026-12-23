# werkhervattingskas.nl

Backend en site van werkhervattingskas.nl. Formulierinzendingen gaan direct per e-mail naar `info@matchvermogen.nl`. Er wordt niets lokaal opgeslagen: geen schijf, geen Postgres `kv_store` en geen persoonsgegevens in logs.

## Starten

```bash
npm install
npm start
```

Tests:

```bash
npm test
```

## Omgevingsvariabelen

Zie `.env.example`. De belangrijkste waarden:

| Variabele | Functie |
| --- | --- |
| `RESEND_API_KEY` | Verstuurt de leadmail via Resend |
| `NOTIFICATION_EMAIL` | Ontvanger, standaard `info@matchvermogen.nl` |
| `AIRTABLE_API_TOKEN` | Personal access token voor Airtable. Nooit loggen of teruggeven |
| `AIRTABLE_BASE_ID` | Base-ID, voor Matchvermogen `apppQqSDwByqtKDeS` |
| `AIRTABLE_TABLE_ID` | Tabel-ID of tabelnaam, bijvoorbeeld `Leads werkhervattingskas.nl` |
| `AIRTABLE_ENABLED` | Optioneel. `false` zet de koppeling uit. Anders actief zodra token, base en tabel alle drie zijn gezet |

`GET /health` geeft onder meer de boolean `airtable` terug. IDs en tokens komen daar niet in.

## Airtable

Na een geslaagde mail naar `info@matchvermogen.nl` schrijft de server echte inzendingen van `POST /api/leads`, `POST /api/lead/notify` en `POST /api/newsletter` naar de tabel. Test- en spaminzendingen gaan niet naar de mail en ook niet naar Airtable.

Velden: `Naam`, `Telefoon`, `E-mail`, `Bericht`, `Pagina`, `Formulier`, `Website` (`werkhervattingskas.nl`), `Tijdstip`, `Status` (`Nieuw`). Lege velden blijven weg. Bij een beschikking-upload gaat de bijlage vanuit het geheugen naar het veld `Bijlage`.

Als de mail lukt en Airtable faalt, blijft het antwoord voor de bezoeker succesvol. De logregel noemt alleen een korte foutsoort of statuscode.
