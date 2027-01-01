import { Link } from "../App";
import "./packages.css";

const NPM = [
  {
    name: "sonorant",
    install: "npm install sonorant",
    what: "The WASM core wrapper. Ships the .wasm artifact and a typed loader that verifies the hash and ABI version at startup.",
  },
  {
    name: "sonorant-cli",
    install: "npm install sonorant-cli",
    what: "The user-facing CLI, TypeScript + Ink. Orchestration and presentation only — no maths.",
  },
  {
    name: "sonorant-react",
    install: "npm install sonorant-react",
    what: "Reusable React visualizations: the pitch/resonance pad, trend chart, summary and meters.",
  },
] as const;

const CRATES = [
  ["sonorant-core", "FFT wrappers, LPC, YIN, cepstrum, formants. No I/O, no target-specific code."],
  ["sonorant-analysis", "Frame pipeline, AnalysisFrame assembly, session state machine."],
  ["sonorant-calibrate", "Calibration store and dBFS → dB SPL conversion."],
  ["sonorant-archive", "History export/import container with AEAD."],
  ["sonorant-ffi", "The thin wasm-bindgen surface. No logic."],
  ["sonorant-capture", "Native capture (cpal) and device enumeration."],
  ["sonorant-cli", "The Rust batch analyser, conformance harness and fixture generator."],
] as const;

export function Packages() {
  return (
    <article className="prose packages">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <ol>
          <li>
            <a href="#/">Home</a>
          </li>
          <li aria-current="page">Packages</li>
        </ol>
      </nav>

      <header className="packages__header">
        <h1>Packages</h1>
        <p className="lede">
          Everything below is built from one commit at one version. The Rust workspace version is the
          release version, and every npm manifest mirrors it.
        </p>
      </header>

      <section aria-labelledby="npm">
        <h2 id="npm">npm</h2>
        <ul className="package-grid">
          {NPM.map((pkg) => (
            <li key={pkg.name} className="package-card">
              <p className="package-card__pill">
                <code>{pkg.name}</code>
              </p>
              <p className="package-card__what">{pkg.what}</p>
              <p className="package-card__install">
                <code>{pkg.install}</code>
              </p>
            </li>
          ))}
        </ul>

        <aside className="package-callout" aria-label="Same name, two registries">
          <p className="package-callout__kicker">Note</p>
          <p className="package-callout__title">Same name, two registries</p>
          <p className="package-callout__body">
            The Rust crate <code>sonorant-cli</code> (crates.io) and the npm package{" "}
            <code>sonorant-cli</code> (npm) share a name on purpose. Name the registry when it is
            ambiguous.
          </p>
        </aside>
      </section>

      <section aria-labelledby="crates">
        <h2 id="crates">Rust crates</h2>
        <ul className="crate-list">
          {CRATES.map(([name, what]) => (
            <li key={name} className="crate-list__item">
              <p className="crate-list__name">
                <code>
                  {name}
                  {name === "sonorant-cli" ? " (Rust)" : ""}
                </code>
              </p>
              <p className="crate-list__what">{what}</p>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="licence">
        <h2 id="licence">Licence and supply chain</h2>
        <p>
          Sonorant is public domain under the <a href="https://unlicense.org">Unlicense</a>.
          Dependencies are gated by <code>cargo-deny</code> to a licence allowlist, published
          artifacts carry provenance, and the shipped <code>.wasm</code> hash is recorded and
          compared at startup.
        </p>
      </section>

      <nav className="packages__actions" aria-label="Next steps">
        <Link to="/guide">
          <span className="button button--primary">Read the developer guide</span>
        </Link>
        <Link to="/visualizations">
          <span className="button button--secondary">Try the visualizations</span>
        </Link>
      </nav>
    </article>
  );
}
