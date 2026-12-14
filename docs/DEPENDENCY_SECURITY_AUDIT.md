# Dependency security audit

The Phase 10 lockfile returned 28 npm findings. Seven high findings also appeared with development dependencies omitted. The remaining 21 moderate findings involve the build and test toolchain. Counts refer to packages reported by npm, including parent packages that inherit advisories.

| npm audit scope | Before | After |
|---|---:|---:|
| Full tree | 28 | 21 |
| Omit development | 7 | 0 |

## Production dependency decisions

| Package | Relationship and reachable functionality | Remediation and compatibility |
|---|---|---|
| Nodemailer | Direct. Untrusted recipient addresses enter OTP and account mail. Advisory families cover address parsing, SMTP, header handling and mail transports. | Upgraded to 10.6.6. Validate OTP, verification and reset flows through Mailpit. |
| Sharp | Direct. User-uploaded images enter a native decoder through private storage. | Upgraded to 0.35.6. Validated decode, stripping and format conversion paths in storage and chat tests. |
| Zod | Direct. Request and environment schemas validate external input. Affected releases could consume excessive memory for oversized constrained arrays. | Upgraded to 4.6.7. Validation, environment startup and existing contracts require regression following this major change. |
| prisma and @prisma/config | CLI and its transitive config loader also occur in the npm production audit through the Prisma dependency graph. Configuration is loaded during build, generation and migrations. | Kept Prisma 6.19.3. Scoped root overrides select patched children and preserve the existing client and migration format. |
| deepmerge-ts | Transitive Prisma configuration merge. Recursive configuration inputs can exhaust the stack. No API path accepts user Prisma configs. | Pinned 8.0.2 for @prisma/config. Verified an independent clean install can load both modules. |
| effect | Transitive Prisma config parser. The reported regular-expression issue requires an affected schema and hostile input. | Pinned 3.22.6 for @prisma/config. Validate generated client, database access and migration status. |

## Development findings

Jest, ts-jest, Nest CLI and coverage instrumentation pull in glob and minimatch. The advisories involve pattern expansion, cancellation and file selection. Project-owned config and patterns limit exposure during ordinary builds. External pull requests and hostile workspace contents remain relevant. Keep build/test tools out of runtime images and run untrusted builds in isolated CI. The patched glob and minimatch releases cross compatibility boundaries in the installed consumers. A forced downgrade of Jest or major CLI migration needs its own compatibility verification.

| Reported package | Dependency type | Reported affected range | Origin |
|---|---|---|---|
| @jest/core | Transitive | * | @jest/reporters, @jest/transform, jest-config, jest-resolve-dependencies, jest-runner, jest-runtime, jest-snapshot |
| @jest/expect | Transitive | * | jest-snapshot |
| @jest/globals | Transitive | >=28.0.0-alpha.0 | @jest/expect |
| @jest/reporters | Transitive | * | @jest/transform, glob |
| @jest/transform | Transitive | >=25.1.0 | babel-plugin-istanbul |
| @nestjs/cli | Direct | 10.2.0 - 12.0.0-alpha.9 | glob |
| babel-jest | Transitive | >=25.1.0 | @jest/transform, babel-plugin-istanbul |
| babel-plugin-istanbul | Transitive | >=5.1.2 | test-exclude |
| create-jest | Transitive | >=29.7.0 | jest-config |
| glob | Transitive | <=14.0.5 | [Glob: AbortSignal cancellation bypass allows post-timeout filesystem traversal](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [Glob : `ignore` patterns lack the braceExpandMax limit applied to `pattern`](https://github.com/advisories/GHSA-qxr8-q827-836c), [Glob: Absolute `ignore` pattern silently bypassed when `root`/`cwd` path contains braces](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g), minimatch |
| jest | Direct | >=19.1.0-alpha.eed82034 | @jest/core, jest-cli |
| jest-circus | Transitive | >=25.2.4 | @jest/expect, jest-runtime, jest-snapshot |
| jest-cli | Transitive | >=19.1.0-alpha.eed82034 | @jest/core, create-jest, jest-config |
| jest-config | Transitive | >=19.1.0-alpha.eed82034 | babel-jest, glob, jest-circus, jest-runner |
| jest-resolve-dependencies | Transitive | >=27.0.0-next.0 | jest-snapshot |
| jest-runner | Transitive | >=24.0.0-alpha.0 | @jest/transform, jest-runtime |
| jest-runtime | Transitive | >=24.0.0-alpha.0 | @jest/globals, @jest/transform, glob, jest-snapshot |
| jest-snapshot | Transitive | >=27.0.0-next.0 | @jest/transform |
| minimatch | Transitive | 7.0.0 - 11.0.7 | [minimatch has potential denial of service via globparts amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249), [minimatch: minimatch.escape() output matches more or less than the literal input](https://github.com/advisories/GHSA-c859-jr93-m5j4) |
| test-exclude | Transitive | >=5.2.0 | glob |
| ts-jest | Direct | >=25.10.0-alpha.1 | @jest/transform, babel-jest, jest |

## Registry references

- nodemailer reports [GHSA-mm7p-fcc7-pg87](https://github.com/advisories/GHSA-mm7p-fcc7-pg87), [GHSA-c7w3-x93f-qmm8](https://github.com/advisories/GHSA-c7w3-x93f-qmm8), [GHSA-vvjj-xcjg-gr5g](https://github.com/advisories/GHSA-vvjj-xcjg-gr5g), [GHSA-268h-hp4c-crq3](https://github.com/advisories/GHSA-268h-hp4c-crq3), [GHSA-wqvq-jvpq-h66f](https://github.com/advisories/GHSA-wqvq-jvpq-h66f), [GHSA-rcmh-qjqh-p98v](https://github.com/advisories/GHSA-rcmh-qjqh-p98v), [GHSA-p6gq-j5cr-w38f](https://github.com/advisories/GHSA-p6gq-j5cr-w38f), [GHSA-8m3c-c648-2xjj](https://github.com/advisories/GHSA-8m3c-c648-2xjj), [GHSA-wmmp-3585-3rmp](https://github.com/advisories/GHSA-wmmp-3585-3rmp), [GHSA-2x7j-588g-ccc2](https://github.com/advisories/GHSA-2x7j-588g-ccc2), [GHSA-cc9r-2j5m-2m83](https://github.com/advisories/GHSA-cc9r-2j5m-2m83), [GHSA-6vj9-mwq6-2f5v](https://github.com/advisories/GHSA-6vj9-mwq6-2f5v), [GHSA-8vvx-rff5-p5rq](https://github.com/advisories/GHSA-8vvx-rff5-p5rq), [GHSA-v53p-9fqp-m79j](https://github.com/advisories/GHSA-v53p-9fqp-m79j), [GHSA-r7g4-qg5f-qqm2](https://github.com/advisories/GHSA-r7g4-qg5f-qqm2), [GHSA-39m8-27wv-hr27](https://github.com/advisories/GHSA-39m8-27wv-hr27), [GHSA-8c8m-p3m8-cjg8](https://github.com/advisories/GHSA-8c8m-p3m8-cjg8), [GHSA-m943-m63m-w62w](https://github.com/advisories/GHSA-m943-m63m-w62w), [GHSA-85x2-q946-cp5h](https://github.com/advisories/GHSA-85x2-q946-cp5h), [GHSA-4ffr-jq9g-5ffx](https://github.com/advisories/GHSA-4ffr-jq9g-5ffx), [GHSA-g73g-hqqh-jr95](https://github.com/advisories/GHSA-g73g-hqqh-jr95), [GHSA-4g23-2xm8-66gc](https://github.com/advisories/GHSA-4g23-2xm8-66gc).
- sharp reports [GHSA-f88m-g3jw-g9cj](https://github.com/advisories/GHSA-f88m-g3jw-g9cj), [GHSA-rgj7-g3m4-5g8c](https://github.com/advisories/GHSA-rgj7-g3m4-5g8c), [GHSA-wq5f-xc86-pv6w](https://github.com/advisories/GHSA-wq5f-xc86-pv6w).
- zod reports [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5).
- deepmerge-ts reports [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx).
- effect reports [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw).

Reproduce with npm ci, npm audit --json and npm audit --omit=dev --json. A full-tree audit exits nonzero while these 21 moderate findings remain. The production result is a registry snapshot of this lockfile. Merchant sandbox verification and release review are tracked separately.

## Phase 16 reassessment
After adding `firebase-admin` (Phase 14) and `helmet` (Phase 16), `npm audit --omit=dev` continues to report **0 vulnerabilities**, and full `npm audit` continues to report **21 moderate** dev-only findings (0 high, 0 critical). `pip-audit` was not installed in the local Python environment; FastAPI runtime packages (`fastapi==0.165.2`, `starlette==1.10.0`, `pydantic==2.14.4`, `uvicorn==0.56.0`, `pillow==13.0.0`) are inventoried in [SOFTWARE_SUPPLY_CHAIN_SECURITY.md](SOFTWARE_SUPPLY_CHAIN_SECURITY.md).
