# One T3 Code per person: prototype

Checks whether an unmodified T3 Code can be the base for a company. Local only, invented people, not production code.

```
browser -> gateway -> ana's container   (T3 Code + OpenCode, private network, own volume)
             |     -> bruno's container (same)
             +-> OpenRouter (only the gateway holds the real key)
```

- `gateway/server.mjs`: OIDC sign-in, proxy to the person's own container, model calls with a spending limit.
- `gateway/t3.mjs`: the only file that knows T3 Code's client protocol.
- `gateway/index.html`: the simple screen.
- `company/`: skills, OpenCode config and T3 Code policy. Mounted read-only, edited only by an administrator.

## Run

```
OPENROUTER_API_KEY=... ./setup.sh
docker compose build && docker compose up -d
```

Simple screen: http://localhost:48080. T3 Code: http://localhost:48081.
People: `ana@example.test`, `bruno@example.test`. The test password is `TEST_PASSWORD` in `.env`.

## Test

- `node test/isolation.mjs`: tries to cross from one person to the other.
- `node test/restart.mjs`: files and conversations survive new containers.
- `node test/memory.mjs`, `test/ten.sh`, `test/start-time.sh 0.1.17 5`: figures.
- `node test/versions.mjs 0.1.16 0.1.17`: same screen, other versions. **Deletes the prototype's volumes.** Build each image first with `T3_VERSION=... docker compose build ana`.

## Measured on 25 Dec 2026 (Apple silicon, 8 cores, OrbStack, T3 Code 0.1.17, OpenCode 2.6.7)

| | |
|---|---|
| Memory, started and unused | 195 to 230 MiB |
| Memory, idle after use | 420 MiB |
| Memory, working on a small task | 520 MiB, peak 530 |
| First start / restart | 2.0 to 2.6 s / 1.3 to 1.7 s |
| Stopped to complete first reply | 3.5 to 3.7 s (1.2 to 1.9 s when running) |
| Ten new people at once | ready in 27 s |

Memory is what the kernel cannot reclaim (`anon`), not page cache.

## Known limits

- The client protocol is internal to T3 Code. It is numbered (2 since 0.1.0; 0.0.45 used 1) but carries no promise to outsiders.
- A policy with a key an older version does not know stops that version from starting. Update T3 Code first, then the policy.
- There is no way back after an update: an older version refuses a newer database. Copy the volume before updating.
- Containers have no internet, only the model gateway. Web access and personal subscriptions need an outbound filter.
- Sessions and spending live in the gateway's memory. The spending limit is checked before each call, so one call can pass it.
- Containers share the host kernel.
