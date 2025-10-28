# QKD Network Planner – struttura progetto

Questa repo contiene l'ultima generazione del simulatore; la struttura è stata riordinata
per rendere più semplice individuare e modificare le funzionalità principali.

## Vista rapida delle directory

- `src/` – codice dell'app web Next.js (UI, logica TypeScript e stili).
  - `src/app/components/` contiene componenti di alto livello e i building block riutilizzabili in `src/app/components/ui/`.
  - `src/app/lib/` racchiude gli helper per grafi, preset e modelli di key rate usati in produzione.
- `python/rates/` – implementazioni in Python dei modelli BB84 / Twin‑Field e script ibridi.
  Sono conservate come riferimento o per sperimentazioni offline.
- `docs/` – documentazione funzionale, ad esempio le note sui modelli (`model-details.md`).
- File di configurazione (`package.json`, `tailwind.config.ts`, `tsconfig.json`, …) restano nella radice.

## Come orientarsi nel codice

| Se serve… | Guarda in… | Dettagli |
| --- | --- | --- |
| Componenti UI e pagine | `src/app/components/`, `src/app/page.tsx` | Tutto ciò che viene renderizzato nel browser |
| Algoritmi per grafi, preset, key rate (TS) | `src/app/lib/` | Funzioni usate dall'app principale |
| Modelli Python dei rate | `python/rates/` | Versioni originali in Python, non incluse nel bundle web |
| Documentazione sui modelli | `docs/model-details.md` | Panoramica e formule |
## Note operative

1. Installa le dipendenze con `npm install`.
2. Avvia l’app Start con `npm run dev` dalla radice.
3. Gli script Python non sono collegati al build JS: eseguili con l’interprete standard se necessario.
