/**
 * Single destination for the practice tool. Set VITE_PRACTICE_URL at build time
 * once a deployment exists; until then the CTA falls back to the visualization
 * demo so the landing page has no dead link.
 */
export const PRACTICE_URL: string =
  (import.meta.env.VITE_PRACTICE_URL as string | undefined)?.trim() || "#/visualizations";

const PRINCIPLES = [
  ["Pitch and resonance are always visually separable", "They interact acoustically but are separately trainable; conflating them teaches the wrong skill."],
  ["Vowel identity is controlled before anything is in Hz", "A raw-Hz formant display mostly measures the vowel."],
  ["Every estimate carries a confidence", "The maths degrades fastest at high F0 — exactly where the primary users work."],
  ["Self-referential by default", "Compare against your own baseline, not a normative band."],
  ["No single composite score", "Not femininity, not voice quality, not progress."],
  ["Measurement and interpretation are visually distinct", "Anything reading as a judgement uses a different visual register."],
  ["Nothing diagnostic", "It measures. It does not classify, screen, or diagnose."],
  ["No backend, ever", "No server, no account, no telemetry, no audio egress."],
] as const;

export function Home() {
  return (
    <article className="prose prose--home home">
      <header className="home-hero">
        <p className="eyebrow">LOCAL-FIRST VOICE ANALYSIS &amp; TRAINING</p>
        <h1>See what is actually changing in your voice.</h1>
        <p className="lede">
          Sonorant measures pitch and resonance separately, on your own device. It is open source,
          public domain, and never sends your voice anywhere.
        </p>
      </header>

      <section className="home-paths" aria-labelledby="choose-path">
        <h2 id="choose-path" className="home-paths__label">
          CHOOSE YOUR PATH
        </h2>
        <div className="audience-grid">
          <section className="audience-card audience-card--trainee" aria-labelledby="trainee-heading">
            <p className="audience-card__kicker">USING THE TOOL</p>
            <h3 id="trainee-heading">For patients &amp; voice trainees</h3>
            <p className="audience-card__body">
              Practise on your own device. See pitch and resonance separately, set your own targets,
              and keep your history local. No account, no server, no telemetry.
            </p>
            <ul className="audience-card__features">
              <li>Live pitch × resonance feedback</li>
              <li>Full-screen monitor for calls</li>
              <li>History, compare, trend, encrypted export</li>
            </ul>
            <div className="audience-card__actions">
              <a className="button button--primary" href={PRACTICE_URL}>
                Open the practice tool
              </a>
              <a className="button button--secondary" href="#/visualizations">
                Try the visualizations
              </a>
            </div>
            <p className="audience-card__note">
              Runs in your browser · no account · nothing leaves your device.
            </p>
          </section>

          <section className="audience-card" aria-labelledby="developer-heading">
            <p className="audience-card__kicker">BUILDING WITH THE LIBRARY</p>
            <h3 id="developer-heading">For developers</h3>
            <p className="audience-card__body">
              One Rust core compiled to WASM and native. Drive it from TypeScript, npm packages, React
              components, or the command line.
            </p>
            <ul className="audience-card__features">
              <li>
                <code>sonorant</code> — typed WASM core wrapper
              </li>
              <li>
                <code>sonorant-react</code> — visual components
              </li>
              <li>
                Rust crates + native <code>sonorant-cli</code>
              </li>
            </ul>
            <div className="audience-card__actions">
              <a className="button button--primary" href="#/guide">
                Read the developer guide
              </a>
              <a className="button button--secondary" href="#/packages">
                Browse packages
              </a>
            </div>
            <p className="audience-card__note">npm and crates.io · same version from one commit.</p>
          </section>
        </div>
      </section>

      <section className="home-why" aria-labelledby="why">
        <div className="home-why__text">
          <h2 id="why">Why it exists</h2>
          <p>
            Voice modification is a slow, embodied skill. Progress depends on feedback, and the
            feedback available today is either a clinician&rsquo;s ear at infrequent appointments or
            a consumer app that measures the wrong quantity. People raise their pitch and plateau.
            Pitch is not the dominant cue for how a voice is gendered — vocal-tract resonance is —
            and resonance is rarely measured, because measuring it correctly means normalising out
            the vowel.
          </p>
          <p>
            Sonorant measures resonance, and gives it away.
          </p>
        </div>

        <figure className="plateau-card" aria-labelledby="plateau-title">
          <p className="plateau-card__title" id="plateau-title">
            THE PLATEAU PROBLEM · ILLUSTRATIVE
          </p>
          <div className="plateau-card__chart">
            <svg
              viewBox="0 0 380 140"
              role="img"
              aria-labelledby="plateau-svg-title plateau-svg-desc"
            >
              <title id="plateau-svg-title">Illustrative plateau chart</title>
              <desc id="plateau-svg-desc">
                Pitch rises and then plateaus; resonance stays flat. Illustrative only — not a
                measurement.
              </desc>
              <line className="plateau-grid" x1="20" y1="30" x2="250" y2="30" />
              <line className="plateau-grid" x1="20" y1="62" x2="250" y2="62" />
              <line className="plateau-grid" x1="20" y1="94" x2="250" y2="94" />
              <line className="plateau-grid" x1="20" y1="126" x2="250" y2="126" />
              <path
                className="plateau-line plateau-line--pitch"
                d="M20 126 C42 120 54 48 88 36 C112 28 150 30 245 30"
              />
              <path className="plateau-line plateau-line--resonance" d="M20 100 L245 100" />
              <text className="plateau-label plateau-label--pitch" x="258" y="34">
                pitch
              </text>
              <text className="plateau-label plateau-label--resonance" x="258" y="104">
                resonance
              </text>
            </svg>
          </div>
          <figcaption className="plateau-card__note">
            <strong>ILLUSTRATIVE — not a measurement.</strong> Pitch climbs, then stops paying off.
            Resonance — the line that actually moves how a voice reads — never changed.
          </figcaption>
        </figure>
      </section>

      <section aria-labelledby="principles">
        <h2 id="principles">Non-negotiable principles</h2>
        <p>
          These are not aspirational; they constrain every feature, including the components on this
          site.
        </p>
        <dl className="principles">
          {PRINCIPLES.map(([title, body]) => (
            <div key={title} className="principles__row">
              <dt>{title}</dt>
              <dd>{body}</dd>
            </div>
          ))}
        </dl>
      </section>
    </article>
  );
}
