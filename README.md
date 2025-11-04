# QKD Network Planner – project structure

This repository contains the latest generation of the simulator; the layout has been tidied up
to make it easier to locate and change the core features.

## Quick directory tour

- `src/` – Next.js web‑app code (UI, TypeScript logic, styles).
  - `src/app/components/` hosts page‑level components plus reusable building blocks in `src/app/components/ui/`.
  - `src/app/lib/` packs the graph helpers, presets, and key‑rate models used in production.
- `python/rates/` – Python implementations of the BB84 / Twin‑Field models and hybrid scripts,
  kept as reference or for offline experiments.
- `docs/` – functional documentation, e.g. the model notes (`model-details.md`).
- Configuration files (`package.json`, `tailwind.config.ts`, `tsconfig.json`, …) stay in the repository root.

## Finding your way through the code

| Need… | Look in… | Details |
| --- | --- | --- |
| UI components and pages | `src/app/components/`, `src/app/page.tsx` | Everything rendered in the browser |
| Graph algorithms, presets, key rates (TS) | `src/app/lib/` | Functions used by the main app |
| Rate models in Python | `python/rates/` | Original Python versions, not bundled in the web build |
| Model documentation | `docs/model-details.md` | Overview and formulas |

## Operational notes

1. Install dependencies with `npm install`.
2. Launch the app with `npm run dev` from the project root.
3. Python scripts are not wired into the JS build; run them with the standard interpreter when needed.
