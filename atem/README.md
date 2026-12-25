# ATEM Mini Extreme bridge

The ATEM bridge runs separately from the DLZ audio bridge on the IAC network. It connects to `192.168.1.178` using `atem-connection` and uses the existing IAC bridge identity. The ATEM has DHCP enabled, so reserve this address in the router or update the bridge if the address changes. The switcher itself is not exposed directly to the internet.

Cloudflare uses a separate Durable Object instance for ATEM sessions and delegated ATEM rights. Administrators have access by default; other users receive only rights explicitly granted in the ATEM section. Streaming service URLs and keys are never included in the state sent to browsers.

The bridge dependencies are pinned by `atem/package-lock.json`. Install with `npm ci --prefix atem --omit=dev`, then run `atem/start.ps1` on the IAC computer using the account that runs the DLZ bridge. Website deployments do not automatically update the computer's bridge files.

The interface covers program/preview, transitions, keyers, SuperSource on/off, outputs, media players, Fairlight levels and mix modes, macros, streaming and recording. Additional ATEM settings are not yet exposed. Live video preview is not supplied by this control connection.
