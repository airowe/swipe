#!/usr/bin/env node
const { runCli } = require('../dist/server/src/cli');
const pkg = require('../package.json');

process.exitCode = runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  version: pkg.version,
  env: process.env,
  stdout: (line) => console.log(line),
  stderr: (line) => console.error(line),
});
