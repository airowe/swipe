// The reasons a job failed, reworded for the phone. The raw text goes to the
// server log only: it can quote source code, prompts, keys or absolute paths,
// so nothing from it is repeated except numbers and module names.

type Rule = readonly [pattern: RegExp, text: (match: RegExpExecArray) => string];

const DOCTOR = 'Run npx expo-swipe doctor on the computer running Swipe.';
const COULD_NOT_START = /^claude could not start: /;

const ASK_FAILURES: readonly Rule[] = [
  [/^spawn \S+ ENOENT/, () => 'claude was not found'],
  [/rejected your key or login \((\d{3})\b/, ([, status]) => `the API rejected your key or login (${status})`],
  [
    /issue with the selected model/,
    () => 'the model does not exist or your account cannot use it. Start Swipe with another --model',
  ],
  [/timed out after (\d+)ms/, ([, ms]) => `the model did not answer within ${Math.round(Number(ms) / 1000)} seconds`],
  [/model pool is closed/, () => 'the Swipe server is stopping'],
  [/on-device model cannot read images/, () => 'the on-device model cannot read images. Start Swipe with another --model'],
  [/^Apple's on-device model (?:is not available|needs)/, () => "Apple's on-device model is not available on this computer"],
  [/too long/i, () => 'the request was too long for the model'],
  [/api key|\/login|not logged in|authentication/i, () => 'claude is not signed in or its key was rejected'],
  [/(?:usage|rate)[ _]limit/i, () => 'the model reached its usage limit'],
  [/overloaded/i, () => 'the model service is overloaded'],
  [/^claude exited with code (\d+)/, ([, code]) => `claude stopped with code ${code}`],
];

const MAX_MODULES = 3;
const MAX_MODULE_CHARS = 40;
const MODULE_NAME = /^(?:\.{1,2}|@?[a-z0-9][a-z0-9._-]*)(?:\/[\w.-]+)*$/;

function withModules(text: string, list: string): string {
  const names = list
    .split(', ')
    .filter((name) => name.length <= MAX_MODULE_CHARS && MODULE_NAME.test(name))
    .slice(0, MAX_MODULES);
  return names.length > 0 ? `${text}: ${names.join(', ')}` : text;
}

const REJECTIONS: readonly Rule[] = [
  [/^import not allowed: (.*)/, ([, list]) => withModules('a version used a module that is not allowed', list)],
  [/^import not installed: (.*)/, ([, list]) => withModules('a version used a module that is not installed', list)],
  [/^compile: .*\((\d+):\d+\)/, ([, line]) => `a version had a syntax error on line ${line}`],
  [/^compile: /, () => 'a version did not compile'],
  [/^hook signature mismatch: /, () => "a version changed the component's hooks"],
  [/^export: /, () => 'a version changed what the file exports'],
  [/^unknown token: /, () => 'a version used a design token that does not exist'],
  [/^theme: /, () => 'a version did not keep the keys of your theme'],
  [
    /^(?:reply was empty|reply has \d+ code blocks|reply must contain only|invalid file path|(?:duplicate|empty) file in reply)/,
    () => 'a reply was not in the expected format',
  ],
];

function describe(raw: string, rules: readonly Rule[], fallback: string): string {
  for (const [pattern, text] of rules) {
    const match = pattern.exec(raw);
    if (match) return text(match);
  }
  return fallback;
}

function sentence(text: string): string {
  const start = text.startsWith('claude') ? text : text.charAt(0).toUpperCase() + text.slice(1);
  return `${start}.`;
}

export function askFailureReason(message: string): string {
  const cause = describe(message.replace(COULD_NOT_START, ''), ASK_FAILURES, 'the request to the model failed');
  return COULD_NOT_START.test(message) ? `claude could not start: ${cause}. ${DOCTOR}` : sentence(cause);
}

export function rejectionReason(reason: string): string {
  return sentence(describe(reason, REJECTIONS, "a version did not pass Swipe's checks"));
}
