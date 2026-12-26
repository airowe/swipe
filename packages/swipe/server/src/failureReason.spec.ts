import { describe, expect, it } from 'bun:test';
import { askFailureReason, rejectionReason } from './failureReason';

const SECRET = 'sk-ant-api03-NOT-A-REAL-KEY';
const HOME_PATH = '/Users/sam/app/src/Card.tsx';
const SOURCE = 'const price = useState(42)';
const MAX_CHARS = 200;

const coldStart = (failure: string) =>
  `claude could not start: ${failure}. Check that claude is installed and signed in on the computer running Swipe (npx expo-swipe doctor), then try again.`;
const DOCTOR = 'Run npx expo-swipe doctor on the computer running Swipe.';

describe('askFailureReason', () => {
  it.each([
    [coldStart('spawn claude ENOENT'), `claude could not start: claude was not found. ${DOCTOR}`],
    [
      coldStart('the API rejected your key or login (401 authentication_failed)'),
      `claude could not start: the API rejected your key or login (401). ${DOCTOR}`,
    ],
    [coldStart('claude exited with code 1'), `claude could not start: claude stopped with code 1. ${DOCTOR}`],
    [
      coldStart('claude error: Invalid API key · Please run /login'),
      `claude could not start: claude is not signed in or its key was rejected. ${DOCTOR}`,
    ],
    [
      coldStart("There's an issue with the selected model (auto). It may not exist or you may not have access to it. Run --model to pick a different model."),
      `claude could not start: the model does not exist or your account cannot use it. Start Swipe with another --model. ${DOCTOR}`,
    ],
    ['spawn claude ENOENT', 'claude was not found.'],
    ['claude timed out after 90000ms', 'The model did not answer within 90 seconds.'],
    ['the on-device model timed out after 60000ms', 'The model did not answer within 60 seconds.'],
    ['the model pool is closed', 'The Swipe server is stopping.'],
    ['claude error: Claude AI usage limit reached|1766600000', 'The model reached its usage limit.'],
    ['claude error: API Error: 529 {"type":"overloaded_error"}', 'The model service is overloaded.'],
    ['claude error: Prompt is too long', 'The request was too long for the model.'],
    [
      'this component is too long for the on-device model; pick a smaller one or start Swipe with another --model',
      'The request was too long for the model.',
    ],
    [
      'the on-device model cannot read images; start Swipe with another --model',
      'The on-device model cannot read images. Start Swipe with another --model.',
    ],
    [
      "Apple's on-device model is not available: modelNotReady",
      "Apple's on-device model is not available on this computer.",
    ],
    ['claude exited with code 1: ENOENT: no such file or directory', 'claude stopped with code 1.'],
    ['offline', 'The request to the model failed.'],
  ])('turns "%s" into one short sentence', (message, expected) => {
    expect(askFailureReason(message)).toBe(expected);
    expect(askFailureReason(message).length).toBeLessThanOrEqual(MAX_CHARS);
  });
});

describe('rejectionReason', () => {
  it.each([
    ['import not allowed: expo-blur', 'A version used a module that is not allowed: expo-blur.'],
    ['import not allowed: expo-blur, ./Badge, @a/b, lodash', 'A version used a module that is not allowed: expo-blur, ./Badge, @a/b.'],
    ['import not installed: expo-blur', 'A version used a module that is not installed: expo-blur.'],
    ['import not allowed: non-literal require or import()', 'A version used a module that is not allowed.'],
    ['compile: unknown: Unexpected token (3:4)\n\n  1 | import', 'A version had a syntax error on line 3.'],
    ['compile: Babel produced no output', 'A version did not compile.'],
    ['hook signature mismatch: expected useState(""), got (none)', "A version changed the component's hooks."],
    ['export: component Card is not exported', 'A version changed what the file exports.'],
    ['unknown token: colors.brand', 'A version used a design token that does not exist.'],
    ['theme: missing key colors.text', 'A version did not keep the keys of your theme.'],
    ['reply was empty', 'A reply was not in the expected format.'],
    ['duplicate file in reply: src/Card.tsx', 'A reply was not in the expected format.'],
    ['reply must contain only src/Card.tsx', 'A reply was not in the expected format.'],
    ['Card returns a self-closing <Image />; there is no child list to add to', "A version did not pass Swipe's checks."],
  ])('turns "%s" into one short sentence', (reason, expected) => {
    expect(rejectionReason(reason)).toBe(expected);
    expect(rejectionReason(reason).length).toBeLessThanOrEqual(MAX_CHARS);
  });

  it('leaves out module names that are too long to read', () => {
    expect(rejectionReason(`import not allowed: ${'x'.repeat(500)}`)).toBe('A version used a module that is not allowed.');
  });
});

describe('what a reason never holds', () => {
  const PRIVATE = [SECRET, HOME_PATH, SOURCE];

  it.each([
    ...PRIVATE.flatMap((text) => [
      text,
      `claude error: ${text}`,
      `claude exited with code 1: ${text}`,
      coldStart(`claude error: Invalid API key ${text}`),
      `the on-device model failed: ${text}`,
    ]),
  ])('keeps the private text of a failed ask out: %s', (message) => {
    for (const text of PRIVATE) expect(askFailureReason(message)).not.toContain(text);
  });

  it.each([
    ...PRIVATE.flatMap((text) => [
      text,
      `import not allowed: ${text}`,
      `compile: ${text}: Unexpected token (3:4)`,
      `hook signature mismatch: expected ${text}, got (none)`,
      `export: ${text} must stay exported`,
      `theme: missing key ${text}`,
      `invalid file path: ${text}`,
    ]),
  ])('keeps the private text of a rejected version out: %s', (reason) => {
    for (const text of PRIVATE) expect(rejectionReason(reason)).not.toContain(text);
  });
});
