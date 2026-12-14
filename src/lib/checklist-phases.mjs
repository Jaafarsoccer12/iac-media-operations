export const CHECKLIST_PROGRAM_PHASES = Object.freeze([
  "Pre-event",
  "Quran",
  "During recitation",
  "Noha",
  "After event",
]);

export function normalizeChecklistProgramPhase(value, allowedPhases) {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const migrated = value === "During lecture" ? "During recitation" : value === "Special event" ? "After event" : value.trim();
  const allowed = Array.isArray(allowedPhases) ? allowedPhases : CHECKLIST_PROGRAM_PHASES;
  return allowed.includes(migrated) ? migrated : undefined;
}

export function orderChecklistProgramPhases(values) {
  const ordered = [];
  for (const value of Array.isArray(values) ? values : []) {
    const phase = normalizeChecklistProgramPhase(value, values);
    if (phase && !ordered.includes(phase)) ordered.push(phase);
  }
  return ordered.length ? ordered : [...CHECKLIST_PROGRAM_PHASES];
}
