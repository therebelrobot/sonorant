// Exercise selection (phase 6 S2.1; brief §6, §7).
//
// The member chooses one of the four Phase 1 exercises before practice starts.
// The id is stored as `utterance.kind` (TDD §7.1): `sustained`, `glide` and
// `phrase` use the TDD names; `resonance-hold` is the brief's fourth exercise.

export const EXERCISE_COPY = {
  heading: "Choose an exercise",
  prompt: "Pick an exercise to begin.",
  current: (label) => `Exercise: ${label}.`,
};

export const EXERCISES = [
  { id: "sustained", label: "Sustained tone" },
  { id: "glide", label: "Glide" },
  { id: "resonance-hold", label: "Resonance hold" },
  { id: "phrase", label: "Connected speech" },
];

export function exerciseById(id) {
  return EXERCISES.find((exercise) => exercise.id === id) ?? null;
}

export function isExerciseId(id) {
  return exerciseById(id) !== null;
}

export function exerciseLabel(id) {
  return exerciseById(id)?.label ?? id;
}
