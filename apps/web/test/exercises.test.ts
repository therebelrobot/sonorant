// Phase 6 S2.1 tests: the exercise catalogue and its copy.

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  EXERCISES,
  EXERCISE_COPY,
  exerciseById,
  exerciseLabel,
  isExerciseId,
} from "../src/exercises.ts";

test("the four Phase 1 exercises are offered in order", () => {
  assert.deepEqual(
    EXERCISES.map((exercise) => exercise.label),
    ["Sustained tone", "Glide", "Resonance hold", "Connected speech"],
  );
  assert.deepEqual(
    EXERCISES.map((exercise) => exercise.id),
    ["sustained", "glide", "resonance-hold", "phrase"],
  );
});

test("exercise ids map to labels and unknown ids fall back safely", () => {
  assert.equal(exerciseLabel("phrase"), "Connected speech");
  assert.equal(exerciseLabel("unknown"), "unknown");
  assert.equal(exerciseById("glide")?.label, "Glide");
  assert.equal(exerciseById("nope"), null);
  assert.equal(isExerciseId("resonance-hold"), true);
  assert.equal(isExerciseId("mpt"), false);
});

test("exercise copy matches phase 6 S2.1", () => {
  assert.equal(EXERCISE_COPY.heading, "Choose an exercise");
  assert.equal(EXERCISE_COPY.prompt, "Pick an exercise to begin.");
  assert.equal(EXERCISE_COPY.current("Glide"), "Exercise: Glide.");
});
