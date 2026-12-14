export const CHECKLIST_PROGRAM_PHASES: readonly ["Pre-event", "Quran", "During recitation", "Noha", "After event"];
export function normalizeChecklistProgramPhase(value: unknown, allowedPhases?: readonly string[]): string | undefined;
export function orderChecklistProgramPhases(values: unknown): string[];
