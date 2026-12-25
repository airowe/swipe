import { parseConfigSource, propertyKeyName, walkAst } from './babelConfig';
import { applyTextEdits, topLevelInsertion, type TextEdit } from './sourceText';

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

function isRouteLiteral(node: any): boolean {
  return (
    node?.type === 'StringLiteral' &&
    typeof node.value === 'string' &&
    node.value.split('?')[0] === '/swipe-token'
  );
}

function isComputedOperand(node: any): boolean {
  if (!node) return false;
  return !['StringLiteral', 'NumericLiteral', 'BooleanLiteral', 'NullLiteral'].includes(node.type);
}

export function analyzeMetroConfig(source: string, file: string): MetroAnalysis {
  const program = parseConfigSource(source, file);
  if (!program) {
    return { status: 'unknown', hasRoute: false, reason: `could not parse ${file}` };
  }
  let found = false;
  walkAst(program, (node) => {
    if (found) return;
    if (
      node.type === 'BinaryExpression' &&
      ['===', '==', '!==', '!='].includes(node.operator) &&
      ((isRouteLiteral(node.left) && isComputedOperand(node.right)) ||
        (isRouteLiteral(node.right) && isComputedOperand(node.left)))
    ) {
      found = true;
    }
    if (
      node.type === 'CallExpression' &&
      node.callee?.type === 'MemberExpression' &&
      propertyKeyName(node.callee.property) === 'startsWith' &&
      isComputedOperand(node.callee.object) &&
      isRouteLiteral(node.arguments?.[0])
    ) {
      found = true;
    }
  });
  return found ? { status: 'present', hasRoute: true } : { status: 'missing', hasRoute: false };
}

function topLevelDeclarators(program: any): any[] {
  return (program.body ?? []).flatMap((statement: any) =>
    statement.type === 'VariableDeclaration' ? statement.declarations : [],
  );
}

function declaresConfig(program: any): boolean {
  return topLevelDeclarators(program).some(
    ({ id }) => id?.type === 'Identifier' && id.name === 'config',
  );
}

function bindsModule(program: any, name: string): boolean {
  return topLevelDeclarators(program).some(({ id, init }) => {
    const required = init?.type === 'CallExpression' && init.callee?.name === 'require' && init.arguments?.[0]?.value;
    return id?.type === 'Identifier' && id.name === name && [name, `node:${name}`].includes(required);
  });
}

function mentionsConfig(node: any): boolean {
  let found = false;
  walkAst(node, (child) => {
    if (child.type === 'Identifier' && child.name === 'config') found = true;
  });
  return found;
}

function spreadsConfig(object: any): boolean {
  return object.properties.some(
    (property: any) => property.type === 'SpreadElement' && mentionsConfig(property.argument),
  );
}

function findProperty(object: any, name: string): any | undefined {
  return object.properties.find((property: any) => propertyKeyName(property.key) === name);
}

function keepsServer(object: any): boolean {
  const server = findProperty(object, 'server');
  if (!server) return true;
  if (server.value?.type !== 'ObjectExpression') return mentionsConfig(server.value);
  const enhance = findProperty(server.value, 'enhanceMiddleware');
  return spreadsConfig(server.value) && (!enhance || mentionsConfig(enhance));
}

// Whether config.server, where the route goes, is still in what the file exports.
function exportsConfigServer(exported: any): boolean {
  if (!mentionsConfig(exported)) return false;
  if (exported.type === 'ObjectExpression' && !spreadsConfig(exported)) return false;
  let kept = true;
  walkAst(exported, (node) => {
    if (node.type === 'ObjectExpression' && spreadsConfig(node) && !keepsServer(node)) kept = false;
  });
  return kept;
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
  const exportsStatement = findModuleExportsConfig(program);
  if (!declaresConfig(program) || !exportsStatement || !exportsConfigServer(exportsStatement.expression.right)) {
    return {
      ok: false,
      manual: `Could not find a 'const config = ...' whose server settings ${input.file} exports unchanged. Add the /swipe-token route manually (see docs/USING-IN-YOUR-APP.md "On a real phone").`,
    };
  }
  const source = input.source;
  const edits: TextEdit[] = [];
  const missingRequires = ['fs', 'path']
    .filter((name) => !bindsModule(program, name))
    .map((name) => `const ${name} = require('${name}');`);
  if (missingRequires.length > 0) {
    edits.push(topLevelInsertion(program, source, missingRequires.join('\n')));
  }
  const insertionPoint = exportsStatement.start;
  const before = source.slice(0, insertionPoint);
  const prefix = /\n\r?\n$/.test(before) ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  edits.push({
    at: insertionPoint,
    end: insertionPoint,
    text: `${prefix}${TOKEN_ROUTE_SNIPPET}\n`,
  });
  const content = applyTextEdits(source, edits);
  if (analyzeMetroConfig(content, input.file).status !== 'present') {
    return {
      ok: false,
      manual: `Could not verify the edit to ${input.file}. Add the /swipe-token route manually.`,
    };
  }
  return { ok: true, content };
}
