#!/usr/bin/env node
// @ts-check
const { runCli } = /** @type {typeof import('../server/src/cli')} */ (require('../dist/server/src/cli'));
const pkg = require('../package.json');

const result = runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  version: pkg.version,
  env: process.env,
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
});
if (typeof result === 'number') {
  process.exitCode = result;
} else {
  result.then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error && error.message ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
