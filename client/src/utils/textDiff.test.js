import { buildChanges, countChanges, applyDecisions, tokenize } from './textDiff';

const ORIGINAL = 'Findings: There is a small pleural effusion. Heart size is normal.\n\nImpression: No pleural effusion.';
const CORRECTED = 'Findings: There is a small pleural effusion. Heart size is normal.\n\nImpression: Small pleural effusion.';

test('tokenize keeps whitespace so text can be rebuilt', () => {
  expect(tokenize('a  b\nc').join('')).toBe('a  b\nc');
  expect(tokenize('')).toEqual([]);
});

test('identical texts have no changes', () => {
  expect(countChanges(buildChanges(ORIGINAL, ORIGINAL))).toBe(0);
});

test('finds the changed words', () => {
  const segments = buildChanges(ORIGINAL, CORRECTED);
  const changes = segments.filter((s) => s.type === 'change');
  expect(changes).toHaveLength(1);
  expect(changes[0].removed).toBe('No');
  expect(changes[0].added).toBe('Small');
});

test('accepting everything gives the AI draft, rejecting everything the original', () => {
  const segments = buildChanges(ORIGINAL, CORRECTED);
  expect(applyDecisions(segments)).toBe(CORRECTED);
  const rejectAll = Object.fromEntries(segments.filter((s) => s.type === 'change').map((s) => [s.id, false]));
  expect(applyDecisions(segments, rejectAll)).toBe(ORIGINAL);
});

test('changes can be accepted one by one', () => {
  const original = 'A left effusion. No pneumothorax. Heart normal.';
  const corrected = 'A right effusion. Heart normal.';
  const segments = buildChanges(original, corrected);
  const ids = segments.filter((s) => s.type === 'change').map((s) => s.id);
  expect(ids).toHaveLength(2);
  // keep the laterality fix, reject the deletion
  expect(applyDecisions(segments, { [ids[1]]: false })).toBe('A right effusion. No pneumothorax. Heart normal.');
});

test('whitespace-only differences are not changes', () => {
  expect(countChanges(buildChanges('a b\n\nc', 'a b\nc'))).toBe(0);
});
