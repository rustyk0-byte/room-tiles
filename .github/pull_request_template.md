## What this changes

<!-- What it does, and why. Link the issue if there is one. -->

## How it was tested

<!-- Tests added or run; the panel / dashboard / HA version you tried it on. -->

## Checklist

- [ ] Tests pass (`pytest`; `npm test` in `frontend/` for the dashboard)
- [ ] User-facing text comes from the wording files (`frontend/i18n/`), in US English
- [ ] Docs updated where behavior changed (README, docs/)
- [ ] No personal details (names, addresses, serial numbers, entity ids from your home)

<!-- Adding a brand or model? Keep this part (CONTRIBUTING.md "Add a brand or
     model"). Otherwise delete it. -->

## Brand or model

- Where the list of states comes from (a link to the integration's source):
- Tried on real hardware (which model, or "no" - that's fine, it's Beta):

- [ ] Every state of the integration is in the preset, not only the ones seen
- [ ] An example in `tests/brand_samples.py`, with made-up ids
- [ ] Shared test cases written again (`UPDATE_VECTORS=1`), and `npm test` passes
- [ ] docs/SUPPORTED.md: the brand's row and its features column
