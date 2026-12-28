import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './atomicWrite';
import { findOnPath } from './cliArgs';
import { brewCommand, installAdvice } from './installAdvice';
import {
  analyzeBabelConfig,
  checkBabelModules,
  createBabelConfig,
  planBabelConfigEdit,
} from './babelConfig';
import {
  analyzeMetroConfig,
  createMetroConfig,
  planMetroConfigEdit,
} from './metroConfig';
import { analyzeScheme, planAppJsonSchemeEdit } from './appConfig';
import { findRootComponent, planRootComponentEdit } from './rootComponent';
import { unifiedDiff } from './diff';
import {
  BABEL_FILES,
  METRO_FILES,
  createNodeDoctorDeps,
  dependencyNames,
  findInstalledPackage,
  runDoctor,
  type DoctorDeps,
  type DoctorReport,
} from './doctor';
import { resolveInsideRoot } from './security';
import { writeFilesWithRollback } from './writeFilesWithRollback';

export type InitOptions = {
  root: string;
  version: string;
  lan: boolean;
  remote: boolean;
  pr: boolean;
  write: boolean;
  force: boolean;
  metroPort?: number;
};

export type InitDeps = DoctorDeps & {
  writeFile: (path: string, content: string) => void | Promise<void>;
  removeFile?: (path: string) => void;
  resolveTarget?: (root: string, relativeFile: string) => Promise<string | null>;
};

export type PlanChange = {
  file: string;
  before: string | null;
  after: string;
  diff: string;
};

export type ManualStep = {
  file: string;
  message: string;
};

export type InitPlan = {
  changes: PlanChange[];
  manual: ManualStep[];
  installCommands: string[];
};

export type InitResult = {
  plan: InitPlan;
  conflicts: string[];
  written: string[];
  doctor: DoctorReport;
};

function readPackage(root: string, deps: InitDeps): any | null {
  const raw = deps.readFile(join(root, 'package.json'));
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function findFirst(root: string, deps: InitDeps, candidates: string[]): string | null {
  for (const candidate of candidates) {
    if (deps.exists(join(root, candidate))) return candidate;
  }
  return null;
}

function isTokenIgnored(source: string): boolean {
  return source
    .split(/\r?\n/)
    .some((line) => /^\s*\/?\.swipe-token\s*$/.test(line));
}

export async function planInit(options: InitOptions, deps: InitDeps): Promise<InitPlan> {
  const root = options.root;
  const changes: PlanChange[] = [];
  const manual: ManualStep[] = [];
  const installCommands: string[] = [];
  const seenFiles = new Set<string>();
  const addChange = (file: string, before: string | null, after: string) => {
    if (before === after || seenFiles.has(file)) return;
    seenFiles.add(file);
    changes.push({ file, before, after, diff: unifiedDiff(file, before, after) });
  };

  const pkg = readPackage(root, deps);
  const depsNames = pkg ? dependencyNames(pkg) : new Set<string>();
  const isExpo = depsNames.has('expo');
  // The configs init creates are CommonJS, which Node refuses in a .js file of an ES module package.
  const newConfigExtension = pkg?.type === 'module' ? 'cjs' : 'js';
  const hasExpoAi = depsNames.has('expo-ai') || findInstalledPackage(root, 'expo-ai', deps) !== null;
  const hasRouter =
    depsNames.has('expo-router') ||
    deps.exists(join(root, 'app')) ||
    deps.exists(join(root, 'src', 'app')) ||
    deps.exists(join(root, 'app', '_layout.tsx')) ||
    deps.exists(join(root, 'src', 'app', '_layout.tsx'));

  if (!findInstalledPackage(root, 'expo-swipe', deps)) {
    installCommands.push('npm install --save-dev expo-swipe');
  }

  const babelFile = findFirst(root, deps, BABEL_FILES);
  if (!babelFile) {
    const file = `babel.config.${newConfigExtension}`;
    const content = createBabelConfig(isExpo);
    const modules = checkBabelModules(content, file, deps.resolveModule, root);
    if (modules.status === 'resolved') {
      addChange(file, null, content);
    } else {
      const detail = modules.status === 'unresolved' ? modules.modules.join(', ') : modules.reason;
      manual.push({
        file,
        message: `Cannot resolve ${detail} from ${root}. Install the missing package, then add the Swipe Babel plugin as shown in docs/USING-IN-YOUR-APP.md step 2.`,
      });
    }
  } else {
    const source = deps.readFile(join(root, babelFile));
    if (source === null) {
      manual.push({ file: babelFile, message: `Could not read ${babelFile}. Add the Swipe Babel plugin manually.` });
    } else {
      const analysis = analyzeBabelConfig(source, babelFile);
      const modules = checkBabelModules(source, babelFile, deps.resolveModule, root);
      if (analysis.status !== 'present' || modules.status === 'unresolved') {
        const plan = planBabelConfigEdit({
          root,
          file: babelFile,
          source,
          isExpo,
          resolveModule: deps.resolveModule,
        });
        if (plan.ok) {
          if (plan.content !== source) addChange(babelFile, source, plan.content);
        } else {
          manual.push({ file: babelFile, message: plan.manual });
        }
      }
    }
  }

  const rootFile = findRootComponent(
    root,
    (path) => deps.exists(path),
    hasRouter,
  );
  if (!rootFile) {
    manual.push({
      file: 'App.tsx',
      message:
        'Could not find a root component (looked for src/app/_layout.tsx, app/_layout.tsx, App.tsx). Wrap the root JSX in <SwipeProvider> behind __DEV__ manually.',
    });
  } else {
    const source = deps.readFile(join(root, rootFile));
    if (source === null) {
      manual.push({ file: rootFile, message: `Could not read ${rootFile}.` });
    } else {
      const plan = planRootComponentEdit({ source, file: rootFile, isExpo, hasExpoAi });
      if (plan.ok) {
        if (plan.content !== source) addChange(rootFile, source, plan.content);
      } else {
        manual.push({ file: rootFile, message: plan.manual });
      }
    }
  }

  if (options.lan) {
    const metroFile = findFirst(root, deps, METRO_FILES);
    if (!metroFile) {
      if (isExpo) {
        addChange(`metro.config.${newConfigExtension}`, null, createMetroConfig());
      } else {
        manual.push({
          file: 'metro.config.js',
          message:
            'No metro.config.js found in this bare React Native app. Add the /swipe-token route shown in docs/USING-IN-YOUR-APP.md "On a real phone".',
        });
      }
    } else {
      const source = deps.readFile(join(root, metroFile));
      if (source === null) {
        manual.push({ file: metroFile, message: `Could not read ${metroFile}.` });
      } else {
        const analysis = analyzeMetroConfig(source, metroFile);
        if (analysis.status !== 'present') {
          const plan = planMetroConfigEdit({ file: metroFile, source });
          if (plan.ok) {
            if (plan.content !== source) addChange(metroFile, source, plan.content);
          } else {
            manual.push({ file: metroFile, message: plan.manual });
          }
        }
      }
    }
  }

  if (options.lan || options.remote) {
    const source = deps.readFile(join(root, '.gitignore'));
    if (source === null && deps.exists(join(root, '.gitignore'))) {
      manual.push({ file: '.gitignore', message: 'Could not read .gitignore. Add .swipe-token to it manually.' });
    } else if (source === null) {
      addChange('.gitignore', null, '.swipe-token\n');
    } else if (!isTokenIgnored(source)) {
      const after = source.endsWith('\n') ? `${source}.swipe-token\n` : `${source}\n.swipe-token\n`;
      addChange('.gitignore', source, after);
    }
  }

  if (options.remote) {
    if (!depsNames.has('expo-dev-client') && !deps.exists(join(root, 'node_modules', 'expo-dev-client', 'package.json'))) {
      installCommands.push(isExpo ? 'npx expo install expo-dev-client' : 'npm install --save-dev expo-dev-client');
    }
    if (!findOnPath('cloudflared', deps.env.PATH, deps.isExecutable)) {
      const brew = brewCommand('cloudflared', deps.platform);
      if (brew) installCommands.push(brew);
      else manual.push({ file: 'cloudflared', message: installAdvice('cloudflared', deps.platform) });
    }
    const dynamicConfig = findFirst(root, deps, [
      'app.config.ts',
      'app.config.js',
      'app.config.mjs',
      'app.config.cjs',
    ]);
    const appJson = deps.readFile(join(root, 'app.json'));
    let infoPlist: string | null = null;
    if (!isExpo) {
      const iosNames = deps.listDir(join(root, 'ios')) ?? [];
      for (const name of iosNames) {
        const candidate = join(root, 'ios', name, 'Info.plist');
        if (deps.exists(candidate)) {
          infoPlist = deps.readFile(candidate);
          break;
        }
      }
    }
    const scheme = analyzeScheme({ appJson, dynamicConfig, isExpo, infoPlist });
    if (scheme.status !== 'present') {
      if (!isExpo) {
        manual.push({
          file: 'ios/<App>/Info.plist',
          message:
            'Bare React Native: register a URL scheme in Info.plist (CFBundleURLTypes), or pass --pair-scheme to expo-swipe.',
        });
      } else if (dynamicConfig) {
        manual.push({
          file: dynamicConfig,
          message: `${dynamicConfig} is evaluated at runtime. Set expo.scheme in it (or pass --pair-scheme to expo-swipe).`,
        });
      } else if (appJson === null) {
        manual.push({
          file: 'app.json',
          message: 'No app.json found. Add expo.scheme to your app config, or pass --pair-scheme to expo-swipe.',
        });
      } else {
        const plan = planAppJsonSchemeEdit(appJson);
        if (plan.ok) {
          if (plan.content !== appJson) addChange('app.json', appJson, plan.content);
        } else {
          manual.push({ file: 'app.json', message: plan.manual });
        }
      }
    }
  }

  if (options.pr) {
    const gh = findOnPath('gh', deps.env.PATH, deps.isExecutable);
    if (!gh) {
      const brew = brewCommand('gh', deps.platform);
      if (brew) installCommands.push(brew);
      else manual.push({ file: 'gh', message: `${installAdvice('gh', deps.platform)}, then run 'gh auth login'` });
    } else {
      const auth = await deps.run('gh', ['auth', 'status'], { cwd: root });
      if (auth.code !== 0) installCommands.push('gh auth login');
    }
  }

  const outside = await filesOutside(root, changes, deps);
  return {
    changes: changes.filter((change) => !outside.has(change.file)),
    manual: [
      ...manual,
      ...[...outside].map((file) => ({
        file,
        message: `${file} links to a file outside ${root}, which init does not edit. Replace the link with a file in the app folder and run init again, or edit the linked file yourself (see docs/USING-IN-YOUR-APP.md).`,
      })),
    ],
    installCommands,
  };
}

async function filesOutside(root: string, changes: readonly PlanChange[], deps: InitDeps): Promise<Set<string>> {
  const outside = new Set<string>();
  if (!deps.resolveTarget) return outside;
  for (const { file } of changes) {
    if ((await deps.resolveTarget(root, file)) === null) outside.add(file);
  }
  return outside;
}

async function dirtyFiles(
  root: string,
  files: string[],
  deps: InitDeps,
): Promise<string[]> {
  const conflicts: string[] = [];
  for (const file of files) {
    const status = await deps.run(
      'git',
      ['status', '--porcelain=v1', '--untracked-files=all', '--', file],
      { cwd: root },
    );
    if (status.code !== 0) continue;
    if (status.stdout.trim()) conflicts.push(file);
  }
  return conflicts;
}

// Writes every change or none. Rethrows the error of the write that failed.
async function writeChanges(root: string, changes: readonly PlanChange[], deps: InitDeps): Promise<void> {
  const before = new Map(changes.map((change) => [join(root, change.file), change.before]));
  let cause: unknown;
  const result = await writeFilesWithRollback(
    changes.map((change) => ({ path: join(root, change.file), content: change.after })),
    {
      readFile: (path) => before.get(path) ?? null,
      removeFile: (path) => deps.removeFile?.(path),
      writeFile: async (path, content) => {
        try {
          await deps.writeFile(path, content);
        } catch (error) {
          cause ??= error;
          throw error;
        }
      },
    },
  );
  if (result.ok) return;
  // The write that failed left its own file as it was.
  const failedFile = join(root, changes[result.index].file);
  const notUndone = result.rollbackErrors.filter((line) => !line.startsWith(`${failedFile}: `));
  if (notUndone.length > 0 && cause instanceof Error) cause.message += `. Could not undo: ${notUndone.join('; ')}`;
  throw cause;
}

export async function runInit(options: InitOptions, deps: InitDeps): Promise<InitResult> {
  const plan = await planInit(options, deps);
  const doctorOptions = {
    root: options.root,
    version: options.version,
    lan: options.lan,
    remote: options.remote,
    pr: options.pr,
    mobbin: false,
    ...(options.metroPort !== undefined ? { metroPort: options.metroPort } : {}),
  };
  const existingTargets = plan.changes.filter((change) => change.before !== null).map((c) => c.file);
  const conflicts = await dirtyFiles(options.root, existingTargets, deps);
  if (!options.write) {
    const doctor = await runDoctor(doctorOptions, deps);
    return { plan, conflicts, written: [], doctor };
  }
  if (conflicts.length > 0 && !options.force) {
    const doctor = await runDoctor(doctorOptions, deps);
    return { plan, conflicts, written: [], doctor };
  }
  await writeChanges(options.root, plan.changes, deps);
  const written = plan.changes.map((change) => change.file);
  const doctor = await runDoctor(doctorOptions, deps);
  return { plan, conflicts: options.force ? [] : conflicts, written, doctor };
}

export function formatInitPlan(
  plan: InitPlan,
  options: Pick<InitOptions, 'write'>,
): string[] {
  const lines: string[] = [];
  for (const change of plan.changes) {
    lines.push(change.diff.trimEnd());
  }
  for (const step of plan.manual) {
    lines.push(`MANUAL ${step.file}: ${step.message}`);
  }
  for (const command of plan.installCommands) {
    lines.push(`RUN ${command}`);
  }
  if (plan.changes.length === 0 && plan.manual.length === 0 && plan.installCommands.length === 0) {
    lines.push('No changes planned: Swipe is already set up.');
  } else if (!options.write && plan.changes.length > 0) {
    lines.push('Dry run: no files written. Run with --write to apply.');
  }
  return lines;
}

export function createNodeInitDeps(): InitDeps {
  return {
    ...createNodeDoctorDeps(),
    writeFile: (path, content) => writeFileAtomic(path, content),
    removeFile: (path) => rmSync(path, { force: true }),
    resolveTarget: resolveInsideRoot,
  };
}
