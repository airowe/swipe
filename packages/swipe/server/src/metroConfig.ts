import { parseConfigSource, walkAst } from './babelConfig';

export type MetroAnalysis =
  | { status: 'present'; hasRoute: true }
  | { status: 'missing'; hasRoute: false }
  | { status: 'unknown'; hasRoute: false; reason: string };

export type MetroEditPlan =
  | { ok: true; content: string }
  | { ok: false; manual: string };

export const TOKEN_ROUTE_SNIPPET = `const tokenFile = path.resolve(__dirname, '.swipe-token');

const enhance = config.server?.enhanceMiddleware;
config.server = {
  ...(config.server ?? {}),
  enhanceMiddleware: (middleware, server) => {
    const base = enhance ? enhance(middleware, server) : middleware;
    return (req, res, next) => {
      const url = (req.url || '').split('?')[0];
      if (req.method === 'GET' && url === '/swipe-token') {
        try {
          res.setHeader('content-type', 'text/plain');
          res.end(fs.readFileSync(tokenFile, 'utf8').trim());
        } catch {
          res.statusCode = 404;
          res.end('');
        }
        return;
      }
      base(req, res, next);
    };
  },
};
`;

export function createMetroConfig(): string {
  return `const fs = require('fs');
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

${TOKEN_ROUTE_SNIPPET}
module.exports = config;
`;
}

export function analyzeMetroConfig(source: string, file: string): MetroAnalysis {
  const lower = file.toLowerCase();
  if (!lower.endsWith('.js') && !lower.endsWith('.cjs')) {
    if (source.includes('/swipe-token')) return { status: 'present', hasRoute: true };
    return {
      status: 'unknown',
      hasRoute: false,
      reason: `${file} is not a CommonJS config this tool can parse`,
    };
  }
  const program = parseConfigSource(source, file);
  if (!program) {
    return { status: 'unknown', hasRoute: false, reason: `could not parse ${file}` };
  }
  let found = false;
  walkAst(program, (node) => {
    if (
      node.type === 'StringLiteral' &&
      typeof node.value === 'string' &&
      node.value.split('?')[0] === '/swipe-token'
    ) {
      found = true;
    }
  });
  return found ? { status: 'present', hasRoute: true } : { status: 'missing', hasRoute: false };
}

function findConfigDeclaration(program: any): any | null {
  let result: any = null;
  walkAst(program, (node) => {
    if (result) return;
    if (node.type === 'VariableDeclarator' && node.id?.type === 'Identifier' && node.id.name === 'config') {
      result = node;
    }
  });
  return result;
}

function findModuleExportsConfig(program: any): any | null {
  for (const statement of program.body ?? []) {
    if (
      statement.type === 'ExpressionStatement' &&
      statement.expression?.type === 'AssignmentExpression' &&
      statement.expression.left?.type === 'MemberExpression' &&
      statement.expression.left.object?.type === 'Identifier' &&
      statement.expression.left.object.name === 'module' &&
      statement.expression.left.property?.type === 'Identifier' &&
      statement.expression.left.property.name === 'exports'
    ) {
      return statement;
    }
  }
  return null;
}

export function planMetroConfigEdit(input: { file: string; source: string }): MetroEditPlan {
  const analysis = analyzeMetroConfig(input.source, input.file);
  if (analysis.status === 'present') return { ok: true, content: input.source };
  const lower = input.file.toLowerCase();
  if (!lower.endsWith('.js') && !lower.endsWith('.cjs')) {
    return {
      ok: false,
      manual: `Add the /swipe-token route to ${input.file} manually (see docs/USING-IN-YOUR-APP.md "On a real phone").`,
    };
  }
  if (analysis.status === 'unknown') {
    return {
      ok: false,
      manual: `Could not parse ${input.file} (${analysis.reason}). Add the /swipe-token route manually (see docs/USING-IN-YOUR-APP.md "On a real phone").`,
    };
  }
  const program = parseConfigSource(input.source, input.file);
  if (!program) {
    return {
      ok: false,
      manual: `Could not parse ${input.file}. Add the /swipe-token route manually.`,
    };
  }
  const declaration = findConfigDeclaration(program);
  const exportsStatement = findModuleExportsConfig(program);
  if (!declaration || !exportsStatement) {
    return {
      ok: false,
      manual: `Could not find a 'const config = ...' and 'module.exports = config' in ${input.file}. Add the /swipe-token route manually (see docs/USING-IN-YOUR-APP.md "On a real phone").`,
    };
  }
  const source = input.source;
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const hasFs = /require\(\s*['"]fs['"]\s*\)/.test(source);
  const hasPath = /require\(\s*['"]path['"]\s*\)/.test(source);
  const missingRequires: string[] = [];
  if (!hasFs) missingRequires.push("const fs = require('fs');");
  if (!hasPath) missingRequires.push("const path = require('path');");
  if (missingRequires.length > 0) {
    edits.push({ start: 0, end: 0, text: `${missingRequires.join('\n')}\n` });
  }
  const insertionPoint = exportsStatement.start;
  const before = source.slice(0, insertionPoint);
  const prefix = before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  edits.push({
    start: insertionPoint,
    end: insertionPoint,
    text: `${prefix}${TOKEN_ROUTE_SNIPPET}\n`,
  });
  const sorted = edits.sort((a, b) => b.start - a.start);
  let content = source;
  for (const edit of sorted) {
    content = `${content.slice(0, edit.start)}${edit.text}${content.slice(edit.end)}`;
  }
  if (analyzeMetroConfig(content, input.file).status !== 'present') {
    return {
      ok: false,
      manual: `Could not verify the edit to ${input.file}. Add the /swipe-token route manually.`,
    };
  }
  return { ok: true, content };
}
