# CVCap

CVCap is the shared format for lossless screen recordings, editable recipes and shot lists. This repository owns the Node and browser SDKs, the decoder worker, Rust codecs, WASM build, schemas and compatibility tests. It builds independently of either application.

## Build and test

Use Node.js 20.19 or later, stable Rust and FFmpeg on PATH. On Windows, use an x64 Visual Studio Developer PowerShell with the C++ tools installed.

~~~sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build
npm test
npm run test:rust
npm run test:bench
~~~

The browser decoder is generated at `dist/cvcap.wasm`. For a local round trip, choose an unused output directory.

~~~sh
cargo run --locked --manifest-path rust/Cargo.toml --bin cvcap_cli -- generate demo.cvcap cvf-tile-zpng
cargo run --locked --manifest-path rust/Cargo.toml --bin cvcap_cli -- verify demo.cvcap
~~~

~~~js
import { openCvcap, validateCvcap } from './index.js'

const check = await validateCvcap('demo.cvcap')
if (!check.ok) throw new Error(check.errors.join('\n'))
const reader = await openCvcap('demo.cvcap')
try {
  const frame = await reader.getFrameAt(200)
  console.log(frame.frameIndex, frame.data.byteLength)
} finally {
  await reader.close()
}
~~~

## Protocol and integration

- [Media references and indexing roadmap](docs/MEDIA-PLAN.md) covers MP4 inventories, proxy windows, scoped evidence queries, projecting a cue into each cut, and the next compatibility tests. Applications keep edit decisions in the project. Existing v1/v2 packages remain unchanged.
- [CVCap 2.0 experimental track format](docs/CVCAP_2_EXPERIMENT.md) covers opt-in v2 writing and reading both generations.

- [Node entry](index.js) reads, writes and validates packages. [Browser entry](browser.js) reads buffers, files and HTTP sources. See the [worker tests](tests/worker.test.mjs) for browser and WASM examples.
- The [historical protocol guide](docs/CVCAP_PROTOCOL.md) describes the original layout. For current behavior consult the [schemas](schemas), [validators](src/schema.js), [wire constants](src/constants.js), [media references](src/media-ref.js) and [fixtures](fixtures).
- Contribute format and codec changes here. Include round-trip tests for both implementations and retain compatibility with existing recipes. Keep application policy in the consuming project.
- Applications pin a reviewed commit of this repository. The SDK version and the on-disk format version are separate. npm and Cargo publication remain disabled.

## License

New CVCap contributions use [Apache-2.0](LICENSE). The SDK history was extracted from [ClickMotion at 89eb561](https://github.com/youbilin/ClickMotion/tree/89eb5614e65ab59523933e0479d75958ba5801b6/packages/cvcap). The original SDK, protocol guide and inherited test material from ClickVideo through 1b803df retain their [MIT permissions](LICENSE-MIT). See [NOTICE](NOTICE) and [decoder dependency notices](THIRD_PARTY_WASM.txt).
