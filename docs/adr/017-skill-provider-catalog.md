# ADR-017: The playbooks editor reads the provider catalog of the installed skill

Status: proposed

## Context

The `alethe` skill gains providers and quota windows on its own release cycle. The visual
playbooks editor kept a hand-written list, so it lagged behind the skill that runs the playbooks.

## Decision

The skill describes its providers in `assets/providers.json` (format 1). Alethe bundles a copy,
refreshed by `npm run skill:sync`, and the editor prefers the installed skill's file when its
`metadata.version` is at least the bundled one. The file is data from disk: it is size-limited,
must be a regular file, and is validated as a whole. Any invalid value falls back to the bundled
copy. Icons and model names stay in the app.

## Alternatives rejected

- Keeping the list in TypeScript needs an app release for every skill change.
- Merging the valid entries of a partly invalid file would show a catalog the skill never shipped.
- Asking the skill's script for the catalog runs code from a folder that only needs to be read.

## Consequences

A newer skill can list a provider the app cannot run yet; the editor says so. The installed file
replaces the bundled catalog, so a provider it drops is treated like any provider the app does not
know. Condition names that stop existing must stay as `aliases` to keep resolving.
