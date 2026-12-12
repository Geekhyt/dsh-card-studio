# ADR-0004: Loopback Host HTTP security and atomic local store with `.bak` recovery

- **Status:** Accepted
- **Scope:** `src/index.ts`, `src/host/http-routes.ts`, `src/host/store.ts`, `src/host/fs-security.ts`

## Context

`dsh-card-studio` registers local HTTP routes under `/api/card-studio/*` inside the DeepSeek Harness Node.js host so the browser Studio can read and persist cards, uploaded images, custom themes, imported fonts, and exported image or ZIP files. Because requests accept `?workspace=` paths and base64 binary payloads on localhost, weak origin checks, unvalidated paths, symlinks, or interrupted writes could permit cross-site local file access, directory traversal, or corrupted card JSON files.

## Decision

1. **Enforce three-layer fail-closed request gating in `src/index.ts` and `src/host/http-routes.ts`.**
   - Register routes inside `ctx.inject(['webServer', 'connection'], ...)` in compliance with Cordis 4 strict injection.
   - Require loopback peer sockets (`127.0.0.0/8`, `::ffff:127.0.0.0/8`, or `::1`), rejecting other remote addresses with `403 Loopback access only`.
   - Require strict loopback `Host` (`127.0.0.1`, `localhost`, or `[::1]`), reject `Sec-Fetch-Site: cross-site`, and allow only empty or `null` non-cross-site origins, trusted Electron protocols (`dsh-app:`, `dsh:`, `app:`), or same-port loopback HTTP/HTTPS origins.
   - Require Cordis `connection.requestRejection(req)` to succeed; if `connection` is missing, fail closed with `401 Unauthorized`.
   - Cap JSON request bodies at `46 MiB` (`413 BODY_TOO_LARGE`) with a `15 s` read timeout (`408 BODY_TIMEOUT`). Send `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` on JSON responses, and `Content-Security-Policy: default-src 'none'; sandbox` plus `ETag` (`304`) on binary asset and font responses.

2. **Contain every filesystem operation inside validated roots in `src/host/fs-security.ts`.**
   - Reject relative paths, null bytes, `..` segments, blocked OS system prefixes (`/etc`, `/private/etc`, `/System`, `/usr`, `/bin`, `/sbin`, `/Library`, `/proc`, `/sys`, `/dev`, `/root`, `/var` outside `tmpdir()`, Windows drive roots, UNC roots, `\\.\`, `C:\Windows`, `Program Files`), and sensitive dotfiles (`.ssh`, `.gnupg`, `.aws`, `.kube`, `.docker`, `.npm`, `.netrc`, `.git`, `.zshrc`, `.bashrc`, `.env`).
   - Walk path segments with `lstatSync` and `realpathSync` (`assertWithinRoot`, `assertSafeChildDir`, `rejectSymlink`) so symlinks cannot escape workspace or `$DSH_HOME/card-studio/` roots.
   - Validate binary magic bytes before writing: uploaded images (`png`/`jpg`/`webp`/`gif`, `<= 8 MiB`), imported fonts (`wOF2`/SFNT/`OTTO`, `<= 24 MiB`), and saved exports (`PNG`/`JPEG`/`WEBP`/`PK` ZIP, `<= 32 MiB`).
   - Sanitize export filename stems with `sanitizeFileNameBase`, stripping control and illegal characters and prefixing Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1-9`, `LPT1-9`).

3. **Write atomically with `.bak` recovery and transactional storage-mode migration.**
   - Write JSON files to a unique same-directory temporary file (`<target>.<pid>.<ts>.<rand>.tmp`), refresh `<target>.bak` atomically, and swap via `renameSync` (`atomicWriteTextResult`).
   - If a primary `.card.json` file is corrupted or truncated, `CardStore.getCard` and `listCards` recover from `<id>.card.json.bak` and repair the primary file when writable.
   - Switching between workspace (`<workspace>/cards/`) and global (`$DSH_HOME/card-studio/cards/`) storage with `migrateCards: true` records every created and overwritten path in `MigrationUndoRecord` and invokes `rollbackMigration` if copying or persisting `settings.json` fails.

## Consequences

- Cross-site browser tabs cannot trigger local writes or read workspace assets even when DeepSeek Harness listens on a known loopback port.
- Interrupted saves or failed storage migrations leave valid on-disk state rather than truncated JSON files.
- Symlinked card directories or workspaces under blocked system or sensitive roots fail explicitly with `403 INVALID_WORKSPACE` or `403 INVALID_PATH`.
- Read-only workspaces remain usable through an in-memory fallback (`memoryCards`) while surfacing `readOnly: true` to the UI.

## Enforcement

- `tests/host-tools-and-http.spec.ts` (23 tests) covers loopback and Origin rejection, fail-closed auth, body limits, path traversal and symlink escapes, Windows and POSIX blocked roots, magic-byte validation, `.bak` corruption recovery, read-only memory fallback, and migration rollback.
- `tests/invariants-and-bundle.spec.ts` and `.github/workflows/ci.yml` verify these suites across Ubuntu, macOS, and Windows on Node.js 22, 24, and 26.
