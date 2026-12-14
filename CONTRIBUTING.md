# Contributing

Run local builds and tests through `scripts/dev`. It copies the current worktree into the
shared Rust and Node image and keeps build outputs in runner-managed volumes. Install the
[shared runner](https://github.com/flyingrobots/devcontainers) at
`~/git/devcontainers`, or set `DEVRUN` to its executable path. Build the image with the shared
checkout by running `scripts/build-image 1.96.0` first and then
`scripts/build-image 1.96.0 rust-dev-node`.

Use `scripts/dev --fetch -- cargo test --locked --workspace` to populate the Rust dependency
cache and run the workspace tests. Subsequent runs can use `scripts/dev -- cargo test` with
network access disabled. The guarded command sets `CARGO_BUILD_JOBS=2` to bound concurrent
compiler processes within the runner's 8 GiB limit. To select a different job count for a
particular build, pass Cargo's `-j` option. The root lint command runs its workspace-wide
checks first, then runs at most two package ESLint processes together.

For JavaScript validation, commit the changes under test and run the gates with history so the
contract replay can read its two historical commits:

```sh
scripts/dev --history origin/main..HEAD --network -- sh -ec '
  export CARGO_HOME=/scratch/cargo-home
  export PATH="/usr/local/rustup/toolchains/1.96.0-aarch64-unknown-linux-gnu/bin:$PATH"
  pnpm install --store-dir /scratch/pnpm-store --frozen-lockfile
  pnpm build && pnpm test && pnpm lint && pnpm typecheck && pnpm test:docs
'
```

The JavaScript test suite builds Rust research workspaces with independent lockfiles. Its network-enabled
command uses a run-local Cargo cache in scratch space to fetch those dependencies.

The editor definition in `.devcontainer/devcontainer.json` supplies the wrapper's image tag.
Keep its Rust version aligned with `rust-toolchain.toml`.

## Public contracts

A pull request that changes a public contract (a serialized format's schema or canonical example
hashes, a public diagnostic code, a public Rust item that carries a contract, or a CLI message
schema) needs a change record in `contracts/changes/`. `pnpm contracts:check` compares your branch
with its merge base and lists what it found. See [`docs/contract-gate.md`](docs/contract-gate.md).

## Shared protocol strings

Do not write string literals for artifact paths, IR versions, or other shared protocol strings.
`@flyingrobots/geordi-core` owns them; import the constant instead.

| Literal | Constant |
| --- | --- |
| `scene.geordi.json` | `GEORDI_IR_ARTIFACT_KEY` |
| `scene.geordi.json.receipt` | `GEORDI_IR_RECEIPT_KEY` |
| `geordi-ir/1` | `GEORDI_IR_VERSION` |

All three live in `packages/core/src/domain/models/GeordiIr.ts`. A change to an artifact path or IR
version is then one edit, and packages cannot disagree about artifact names.

`pnpm lint` runs `scripts/check-core-artifact-literals.mjs`, which fails on a quoted restatement of
one of these literals in a tracked source file. `packages/core`, `*.test.*` files (which assert the
literal values as independent oracles) and checked-in fixtures are exempt. The Rust crates keep their
own constants.
