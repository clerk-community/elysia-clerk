---
'elysia-clerk': minor
---

Add support for Elysia v2 (`^2.0.0-rc.9`) alongside Elysia `^1.4.0`.

- Automatically adapts runtime hooks (`.resolve()` + `.as('scoped')` on Elysia 1.x; `.derive()` + `.as('plugin')` on Elysia 2.x) and TypeScript declarations (`ElysiaClerkPlugin`) for both majors.
- Preserves multiple `Set-Cookie` headers and earlier middleware cookies when forwarding Clerk handshake headers and redirects.
- Widened `peerDependencies.elysia` to `^1.4.0 || ^2.0.0-rc.9`.
