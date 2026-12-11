// Enhancement chain + measured (two-pass) loudnorm + mix builders.
// `chainFilter` and `LOUDNORM_TARGET` are the pinned surface for a stem's
// enhancement chain. The server copy of this chain (ffmpegArgs.ts) was
// retired 2026-12, so this file is now the only copy.
//
// The measured-apply format below carries all five measured_* values,
// including `offset=` (from the measured `target_offset`), which follows
// ffmpeg's documented two-pass loudnorm usage.
import { DarkroomError } from "./errors.mjs";

export const LOUDNORM_TARGET = "loudnorm=I=-16:TP=-1.5:LRA=11";

// The darkroom reassembles and enhances parts received from the remote peer,
// so its inputs are semi-untrusted. ffmpeg auto-detects format from content and
// some demuxers can open external file://,http:// resources — pin every input
// pass to local file + pipe only.
const INPUT_PROTOCOLS = ["-protocol_whitelist", "file,pipe"];

/** The enhancement chain for a stem, given the path to the denoise model. */
export function chainFilter(model) {
  return [
    "highpass=f=80",
    `arnndn=m=${model}`,
    "deesser=i=0.4",
    "acompressor=threshold=-18dB:ratio=3:attack=15:release=250:makeup=2",
    "equalizer=f=4000:width_type=o:width=1.2:g=2",
  ].join(",");
}

function chainWithExtra(model, extraFilter) {
  return extraFilter ? `${extraFilter},${chainFilter(model)}` : chainFilter(model);
}

/** Extracts the LAST `{...}` block in ffmpeg's stderr (loudnorm's measured
 * JSON summary) and validates it carries all five fields darkroom needs.
 * Missing/invalid JSON is an `ffmpeg-failed` refusal, matching the strict
 * "manifest-invalid"-style posture used elsewhere in the darkroom. */
function parseLoudnormStderr(stderr) {
  const matches = stderr.match(/\{[^{}]*\}/g);
  if (!matches || matches.length === 0) {
    throw new DarkroomError("ffmpeg-failed", "loudnorm measurement json not found in ffmpeg output");
  }
  const last = matches[matches.length - 1];
  let parsed;
  try {
    parsed = JSON.parse(last);
  } catch {
    throw new DarkroomError("ffmpeg-failed", "loudnorm measurement json in ffmpeg output is not valid JSON");
  }
  const pick = (key) => {
    const v = parsed[key];
    if (typeof v !== "string") {
      throw new DarkroomError("ffmpeg-failed", `loudnorm measurement json missing "${key}"`);
    }
    return v;
  };
  return {
    input_i: pick("input_i"),
    input_tp: pick("input_tp"),
    input_lra: pick("input_lra"),
    input_thresh: pick("input_thresh"),
    target_offset: pick("target_offset"),
  };
}

/**
 * measureStem(runner, input, model, extraFilter?) → Promise<Measurement>
 *
 * extraFilter (the remote drift filter, e.g.
 * `asetrate=...,aresample=...`) is PREPENDED to the chain when present.
 */
export async function measureStem(runner, input, model, extraFilter) {
  const af = `${chainWithExtra(model, extraFilter)},${LOUDNORM_TARGET}:print_format=json`;
  const argv = ["-hide_banner", "-nostdin", ...INPUT_PROTOCOLS, "-i", input, "-af", af, "-f", "null", "-"];
  const { stderr } = await runner.run(argv);
  return parseLoudnormStderr(stderr);
}

/**
 * applyStemArgs(input, model, m, out, extraFilter?) → string[]
 *
 * Shape: chain + measured
 * loudnorm + aac 192k/48k output. Carries all five measured_* values
 * (including `offset=` from `target_offset`) plus `linear=true`.
 */
export function applyStemArgs(input, model, m, out, extraFilter) {
  const af =
    `${chainWithExtra(model, extraFilter)},${LOUDNORM_TARGET}:measured_I=${m.input_i}:measured_TP=${m.input_tp}` +
    `:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  return [
    "-hide_banner", "-nostdin", "-y", ...INPUT_PROTOCOLS, "-i", input, "-vn",
    "-af", af,
    "-ar", "48000", "-c:a", "aac", "-b:a", "192k", out,
  ];
}

/**
 * `trimFilter` is the episode chime trim segment (design 2026-08-05) —
 * `atrim=start=<startS>:end=<endS>,asetpts=PTS-STARTPTS`, built ONCE by
 * pipeline.mjs from `episodeWindow()` and handed to both mix builders
 * verbatim. It is spliced between `amix` and the loudnorm tail (decision 3):
 * mastering must measure the episode as DELIVERED, not as recorded — both
 * sync beeps sit at 0.5 amplitude inside the untrimmed measurement window
 * and drag the measured true-peak, and so the limiting applied to the whole
 * episode, if loudnorm is allowed to see them.
 *
 * This does not touch the pinned parity surface: that invariant is scoped to
 * `chainFilter` and `LOUDNORM_TARGET` (see this file's header), and the
 * Studio path has no two-input mix and no `mixFilterComplex` at all.
 */
function mixFilterComplex(delayFilterA, delayFilterB, trimFilter, tail) {
  // An EMPTY trim segment must take its comma with it — `amix=...,,loudnorm`
  // is a malformed filtergraph and ffmpeg rejects the whole graph. The
  // untrimmed companion product (`episode-full.m4a`) is the caller that
  // passes "", and it is otherwise the identical graph.
  const trim = trimFilter ? `${trimFilter},` : "";
  return `[0:a]${delayFilterA}[da];[1:a]${delayFilterB}[db];[da][db]amix=inputs=2:normalize=0,${trim}${tail}`;
}

/**
 * mixMeasureArgs(a, b, delayFilterA, delayFilterB, trimFilter) → string[]
 *
 * Per-input `adelay` (Task 3's alignment) into `amix=inputs=2:normalize=0`,
 * the episode chime trim, then the measure pass of the mix's own two-pass
 * loudnorm (D13). `trimFilter` is passed straight through — this builder and
 * `mixApplyArgs` must receive the SAME string from the same construction
 * site, or the measurement describes audio that was never encoded.
 */
export function mixMeasureArgs(a, b, delayFilterA, delayFilterB, trimFilter) {
  const filterComplex = mixFilterComplex(delayFilterA, delayFilterB, trimFilter, `${LOUDNORM_TARGET}:print_format=json`);
  return [
    "-hide_banner", "-nostdin", ...INPUT_PROTOCOLS, "-i", a, ...INPUT_PROTOCOLS, "-i", b,
    "-filter_complex", filterComplex,
    "-f", "null", "-",
  ];
}

/**
 * mixApplyArgs(a, b, delayFilterA, delayFilterB, trimFilter, m, out) → string[]
 *
 * Same mix graph as mixMeasureArgs — same `trimFilter`, which is the whole
 * point (see mixFilterComplex) — applying the measured loudnorm and encoding
 * the final episode.m4a (aac 192k, 48kHz).
 */
export function mixApplyArgs(a, b, delayFilterA, delayFilterB, trimFilter, m, out) {
  const tail =
    `${LOUDNORM_TARGET}:measured_I=${m.input_i}:measured_TP=${m.input_tp}` +
    `:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  const filterComplex = mixFilterComplex(delayFilterA, delayFilterB, trimFilter, tail);
  return [
    "-hide_banner", "-nostdin", "-y", ...INPUT_PROTOCOLS, "-i", a, ...INPUT_PROTOCOLS, "-i", b,
    "-filter_complex", filterComplex,
    "-ar", "48000", "-c:a", "aac", "-b:a", "192k", out,
  ];
}
