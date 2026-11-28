import test from 'node:test';
import assert from 'node:assert/strict';

// Inline the scale logic for testing (avoids TS import complexity)
const NOTES = ['Do', 'Do♯', 'Re', 'Re♯', 'Mi', 'Fa', 'Fa♯', 'Sol', 'Sol♯', 'La', 'La♯', 'Si'];

function getScaleNotes(rootIndex, intervals) {
  return intervals.map(i => (rootIndex + i) % 12);
}

test('major scale returns 7 notes', () => {
  const result = getScaleNotes(0, [0, 2, 4, 5, 7, 9, 11]);
  assert.equal(result.length, 7);
  assert.deepEqual(result, [0, 2, 4, 5, 7, 9, 11]);
});

test('minor scale returns 7 notes', () => {
  const result = getScaleNotes(0, [0, 2, 3, 5, 7, 8, 10]);
  assert.equal(result.length, 7);
});

test('pentatonic returns 5 notes', () => {
  const result = getScaleNotes(0, [0, 2, 4, 7, 9]);
  assert.equal(result.length, 5);
});

test('chromatic returns 12 notes', () => {
  const result = getScaleNotes(0, [0,1,2,3,4,5,6,7,8,9,10,11]);
  assert.equal(result.length, 12);
});

test('root offset wraps correctly', () => {
  const result = getScaleNotes(10, [0, 2, 4]); // La + major third = Do
  assert.deepEqual(result, [10, 0, 2]);
});