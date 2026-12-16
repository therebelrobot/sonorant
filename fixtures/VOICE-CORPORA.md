# Voice corpora for demos and e2e baselines

**Issue:** [#13 — Research task: find corpuses of voices to run baselines on](https://github.com/therebelrobot/sonorant/issues/13)

Sonorant currently ships one voice recording: `fixtures/reference/vowel-150.wav`, a
locally synthesised vowel. That is enough for conformance, but not for demos or
end-to-end tests that need more than one voice. This catalogue records externally
sourced corpora that are licensable for an open-source, offline, no-account tool,
with durable source links and copy-ready attribution kept in the repository.

The machine-readable form is [`voice-corpora.json`](voice-corpora.json). Both files
are checked by `npm run test:release` (see `scripts/voice-corpora.test.mjs`).

## Licence gate

Only these licences may be vendored into this repository, because they permit
redistribution in an Unlicense project without further obligations:

| Licence | Obligation |
|---|---|
| Public domain | None; attribution appreciated |
| CC0-1.0 | None |
| CC BY 4.0 | Keep the attribution string, licence notice and source link |

Anything else needs Aster's written sign-off. Two commonly suggested datasets do
**not** pass the gate as-is and are documented under "Review required" below.

## Recommended corpora

| Corpus | Licence | Speakers | Rate | Best for | Source |
|---|---|---|---|---|---|
| Mini LibriSpeech (SLR31) | CC BY 4.0 | multiple | 16 kHz | **e2e tests** | <https://www.openslr.org/31> |
| LibriSpeech (SLR12) | CC BY 4.0 | multiple | 16 kHz | e2e, baselines | <https://www.openslr.org/12> |
| LibriVox | Public domain | many, multilingual | varies | demos, baselines | <https://librivox.org/> |
| LJ Speech | Public domain | 1 | 22.05 kHz | demos (one steady voice) | <https://keithito.com/LJ-Speech-Dataset/> |
| CSTR VCTK v0.92 | CC BY 4.0 | 110 | 48 kHz | cross-speaker formants | <https://doi.org/10.7488/ds/2645> |
| LibriTTS (SLR60) | CC BY 4.0 | multiple | 24 kHz | demos, baselines | <https://www.openslr.org/60> |

### 1. Mini LibriSpeech ASR corpus — best e2e fit

OpenSLR **SLR31** is a subset of LibriSpeech made for regression testing. It is the
smallest multi-speaker clean set here: `dev-clean-2.tar.gz` is 126 MB and
`train-clean-5.tar.gz` is 332 MB, both CC BY 4.0 at 16 kHz. Start with `dev-clean-2`
for an end-to-end fixture so CI downloads stay small.

Attribution:

> LibriSpeech ASR corpus (Vassil Panayotov, Guoguo Chen, Daniel Povey, Sanjeev
> Khudanpur; ICASSP 2015), CC BY 4.0, via OpenSLR SLR31
> <https://www.openslr.org/31>.

### 2. LibriSpeech ASR corpus

OpenSLR **SLR12** is about 1000 hours of 16 kHz read English speech, derived from
LibriVox and carefully segmented and aligned. The `test-clean` split (346 MB) is a
practical multi-speaker starting point; the 6.3 GB `train-clean-100` split is only
worth fetching for real baselines. Licence CC BY 4.0.

Attribution is the same Panayotov et al. string above, with the source URL changed
to <https://www.openslr.org/12>.

### 3. LibriVox

LibriVox records only public-domain texts and states that all its recordings are
public domain in the USA, free to use "however you wish", with attribution
appreciated but not required. It has many readers and languages, which makes it the
widest source of voice diversity here — at the cost of having to segment raw chapter
files yourself. Licence page: <https://librivox.org/pages/public-domain/>.

Caveat: public-domain status is determined under US law. Check the status in your
own jurisdiction before redistributing a recording outside the US.

### 4. The LJ Speech Dataset

13,100 short clips (~24 hours, 2.6 GB) of one speaker, Linda Johnson, reading
non-fiction books for LibriVox. Mono 16-bit PCM WAV at 22.05 kHz, with transcripts.
The texts and the 2016–17 audio are public domain; no attribution is required.
Source and suggested citation: <https://keithito.com/LJ-Speech-Dataset/>.

Because it is a single steady voice, it is good for a pitch/resonance demo but does
not satisfy the "more than my voice" requirement on its own. The original LibriVox
MP3s may contain encoding artifacts.

### 5. CSTR VCTK Corpus v0.92

110 English speakers with varied accents, about 400 sentences each, recorded with a
consistent setup in a hemi-anechoic chamber. The distributed version is 48 kHz /
16-bit; the 10.94 GB archive is the largest sensible fetch here. Licence CC BY 4.0;
the licence file shipped with the corpus is
<https://datashare.ed.ac.uk/bitstreams/956a1688-0b59-428c-8a2f-10837433dde3/download>.

Attribution:

> Yamagishi, Veaux & MacDonald (2019), CSTR VCTK Corpus v0.92, University of
> Edinburgh, CC BY 4.0, doi:10.7488/ds/2645.

This is the strongest choice for cross-speaker formant and resonance baselines.

### 6. LibriTTS corpus

OpenSLR **SLR60**, about 585 hours of multi-speaker English at 24 kHz, derived from
the original LibriVox audio and Gutenberg texts behind LibriSpeech. Sentences are
split at breaks and utterances with significant background noise are excluded.
`test-clean` is 1.2 GB. Licence CC BY 4.0.

Attribution:

> Heiga Zen et al. (2019), LibriTTS: A Corpus Derived from LibriSpeech for
> Text-to-Speech, CC BY 4.0, via OpenSLR SLR60 <https://www.openslr.org/60>.

## Review required

### Mozilla Common Voice

Common Voice was historically CC0-1.0 and would have been the easiest fit. That is
no longer straightforward: since October 2025 the datasets are distributed
**exclusively** through Mozilla Data Collective, under per-dataset terms, with an
account and API key. The old Hugging Face mirrors have been emptied.

Sources: the [MDC FAQ on third-party mirrors](https://community.mozilladatacollective.com/faq-can-i-get-the-common-voice-or-other-mdc-datasets-from-other-platforms-like-github-or-hugging-face/)
and the [MDC API reference](https://datacollective.mozillafoundation.org/api-reference).

Do not vendor a copy and do not rely on an old CC0 mirror. A contributor can revoke
consent, so a stale mirror is itself a licensing problem. Review the current terms
with Aster before use.

### Free Spoken Digit Dataset (FSDD)

6 speakers, 3,000 trimmed spoken-digit recordings at 8 kHz, versioned with a Zenodo
DOI. Source: <https://github.com/Jakobovski/free-spoken-digit-dataset>.

Licence is **CC BY-SA 4.0**, which carries a share-alike condition, so it needs
review before its audio is committed to an Unlicense repository. Its 8 kHz rate
gives a 4 kHz Nyquist limit, marginal for upper formants: pitch-only use at most.

## How to add a recording

The point of this catalogue is that source links survive in the codebase next to the
bytes they describe. Two rules make that durable:

1. Every recording under `fixtures/` gets a sidecar named
   `<recording>.source.md` in the same directory. A sidecar states the corpus, the
   exact file or split taken, the licence, the attribution string and the durable
   source URL. `scripts/voice-corpora.test.mjs` fails CI if a WAV has no sidecar.
2. The licence must appear in `voice-corpora.json` under `corpora`, not
   `review_required`. If it does not, get Aster's sign-off and add it there first.

Template:

```markdown
# <filename>

- Corpus: <name>
- Split / file: <exact archive member>
- Licence: <SPDX id> — <licence URL>
- Source: <durable URL or DOI>
- Attribution: <copy-ready string>
- Transformations: <trim, resample, convert — or "none">
```

The existing `fixtures/reference/vowel-150.wav` has a sidecar too: it records that
the file was generated locally and has no external source.

## Scope and non-goals

- **In scope:** identify licensable corpora, keep durable source and licence records
  in the repository, and give a repeatable procedure with an executable check.
- **Out of scope:** downloading or committing any of these recordings; changing the
  conformance oracle; adding a network client (CSP is `connect-src 'none'`); adding
  acoustic maths to TypeScript; adding a transgender-voice corpus. Such a corpus
  would need explicit consent and data-minimisation review before it could be used
  here, and no openly licensed one was verified in this research.
- This catalogue is a set of options, not a decision to add any of them. Adding a
  recording remains a separate change with its own licence review.
