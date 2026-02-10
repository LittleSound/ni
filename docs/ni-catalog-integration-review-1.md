**Review Findings (ordered by severity)**

1. **[P1] Non-package specs can be rewritten into invalid catalog specs**
- In `resolveCatalogInstallArgs`, any non-flag token is treated as installable package name (`/Users/rizumu/Code/antfu-ni/src/catalog.ts:195`, `/Users/rizumu/Code/antfu-ni/src/catalog.ts:205`, `/Users/rizumu/Code/antfu-ni/src/catalog.ts:129`).
- This can wrongly rewrite path/tarball-like installs such as `./foo.tgz`, `../pkg`, `file:../pkg`, `npm:foo` (without explicit `@version`) into `xxx@catalog:...`, which is invalid for these forms.
- `nip`’s usage model is closer to package-name flow, but `ni` is a general installer command, so this is a functional regression risk.

2. **[P1] Workspace package detection is over-broad and may produce wrong `workspace:*`**
- Workspace package discovery uses global `**/package.json` scan (`/Users/rizumu/Code/antfu-ni/src/catalog.ts:391`) with static ignore rules (`/Users/rizumu/Code/antfu-ni/src/catalog.ts:393`).
- It does not respect package-manager workspace definitions (e.g. pnpm `packages` patterns), unlike `nip` which uses `@pnpm/workspace.find-packages` with configured patterns (`/Users/rizumu/Code/antfu-ni/nip-code/src/cli.ts:88`, `/Users/rizumu/Code/antfu-ni/nip-code/src/cli.ts:91`).
- Result: non-workspace local packages can be mistakenly treated as workspace deps and rewritten to `workspace:*`.

3. **[P2] “default catalog” protocol mapping diverges from `nip` and may be ambiguous**
- Current mapping always outputs `catalog:` for default (`/Users/rizumu/Code/antfu-ni/src/catalog.ts:508`).
- `nip` writes `catalog:default` for selected default catalog (`/Users/rizumu/Code/antfu-ni/nip-code/src/cli.ts:240`).
- If config uses `catalogs.default` (instead of top-level `catalog`), this difference can become behavior drift or compatibility ambiguity across managers.

4. **[P2] Silent fallback when version resolution fails after user already selected catalog**
- After catalog selection, if npm latest version resolution fails, code silently `continue`s (`/Users/rizumu/Code/antfu-ni/src/catalog.ts:154`, `/Users/rizumu/Code/antfu-ni/src/catalog.ts:156`).
- User intent is “install to catalog”, but outcome becomes plain install with no explicit warning/error. This is confusing and hard to debug.

5. **[P2] Interactive tests are logic-duplicated, not source-driven**
- `test/ni/interactive.spec.ts` duplicates command logic in `niRunner` (`/Users/rizumu/Code/antfu-ni/test/ni/interactive.spec.ts:44`) instead of driving actual command module.
- This can pass while `src/commands/ni.ts` behavior drifts (`/Users/rizumu/Code/antfu-ni/src/commands/ni.ts:12`), reducing test reliability.

6. **[P3] `catalog.ts` has high cognitive load and mixed responsibilities**
- Single file currently mixes argument parsing, prompt flow, provider loading, workspace discovery, YAML AST mutation, and serialization (`/Users/rizumu/Code/antfu-ni/src/catalog.ts`).
- This is a maintainability risk and explains the 650-line growth vs `nip`’s smaller scope-specific CLI (`/Users/rizumu/Code/antfu-ni/nip-code/src/cli.ts`).

---

**Open Questions / Assumptions**

1. Do you want catalog integration to apply only to npm-style package names, and always skip path/url/file/npm-alias style specs?
2. For “default” catalog, should `ni` align strictly with `nip` output style (`catalog:default`)?
3. For workspace detection, should we implement manager-specific workspace resolution (pnpm/yarn/bun) instead of global glob scanning?

---

**Brief Summary**

Main problems are not “line count itself”, but two behavior risks: invalid rewriting of non-package specs and inaccurate workspace detection. Those are the first fixes I would prioritize before any refactor. After that, align default-catalog protocol behavior with `nip`, and improve test strategy so interactive coverage tracks real command code.
