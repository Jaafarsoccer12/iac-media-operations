# Restored IAC Media Operations deployment

The historical application was recovered from Cloudflare's deployed Worker and its browser assets. Its original editable source was not available. `legacy.enc` contains that historical bundle and assets, encrypted because this repository is public. The mixer integration and its bridge source remain editable in this repository.

Cloudflare Workers Builds must provide `IAC_RECOVERY_KEY` as a **secret build variable**. The production build command is `npm run cloudflare:build` and its deploy command is `npx wrangler deploy --config recovery/wrangler.jsonc --keep-vars`. The build fails if the recovered bundle is missing and the key is unavailable, preventing an older application from being silently deployed. Keep an independent backup of the recovery key: without it, a clean checkout cannot restore the old bundle.

The build unpacks the recovered app into `.recovery/`, builds the mixer bundle, and produces the merged Worker and assets. It preserves the existing Durable Object binding and daily schedule. The encrypted historical bundle is an interim recovery artifact, not a substitute for the original editable project.

The local mixer bridge files are `mixer/control.mjs`, `mixer/device.mjs`, and `mixer/service.mjs`; they run on the IAC network and must be updated separately from the website. No credentials or mixer settings belong in this repository.

The separate ATEM bridge is documented in `atem/README.md`. It uses its own authenticated Durable Object instance and permission grants; changes to the website do not automatically update that local bridge.
