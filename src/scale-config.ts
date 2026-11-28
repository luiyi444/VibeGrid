import { virtualNotes } from './virtual-config';

/** Interval definitions in semitones from root. */
export const SCALES: Record<string, number[]> = {
  'Mayor': [0, 2, 4, 5, 7, 9, 11],
  'Menor': [0, 2, 3, 5, 7, 8, 10],
  'Pentatónica mayor': [0, 2, 4, 7, 9],
  'Pentatónica menor': [0, 3, 5, 7, 10],
  'Cromática': [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  'Blues': [0, 3, 5, 6, 7, 10],
};

/** Returns array of note indices (0-11) for given root and scale. */
export function getScaleNotes(rootIndex: number, scaleName: string): number[] {
  const intervals = SCALES[scaleName] ?? SCALES['Mayor'];
  return intervals.map(i => (rootIndex + i) % 12);
}

/** Returns note names for display. */
export function getScaleNoteNames(rootIndex: number, scaleName: string): string[] {
  return getScaleNotes(rootIndex, scaleName).map(i => virtualNotes[i]);
}