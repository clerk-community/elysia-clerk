---
'elysia-clerk': major
---

Add support for Elysia v2 (`^2.0.0-rc.9`).

- Replaced removed `.resolve()` with `.derive()` and `.as('scoped')` with `.as('plugin')`.
- Preserved multiple `Set-Cookie` headers when forwarding Clerk handshake headers.
- Updated `peerDependencies.elysia` to `^2.0.0-rc.9`.
