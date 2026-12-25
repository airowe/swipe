import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, resolve } from 'node:path';
import {
  gitDiff,
  pathExists,
  postRoutes,
  readJsonRequest,
  sendJson,
  withTrailingNewline,
  type ScreenJobEntry,
  type ServerContext,
} from '../http';
import { generatedPathProblem } from '../generateValidation';
import { applyOpenUiReference, createNewFile, type NewFileResult } from '../insertJob';
import { homeFileFor, planHomeLink } from '../homeLink';
import { jobLogHooks } from '../jobRunner';
import {
  navigationRouteName,
  navigationScreenFile,
  planNavigationRegistration,
  type NavigationRegistrationPlan,
} from '../navigationRegister';
import { planParamFile, type ParamFileEdit } from '../navigationParamFile';
import {
  findScreenTarget,
  ROUTE_SLUG,
  screenAllowedImports,
  screenComponentName,
  startScreenJob,
  type ScreenJobRequest,
  type ScreenRequest,
} from '../screenJob';
import { OpenUiError } from '../openUi';
import { resolveInsideRoot } from '../security';
import { writeResolvedFile } from '../atomicWrite';
import { writeFilesWithRollback } from '../writeFilesWithRollback';
import {
  MAX_COMPLAINT_CHARS,
  MAX_NAME_CHARS,
  MAX_REFERENCE_NOTES_CHARS,
  parseImage,
  parseInspiration,
  parseOpenUiSelection,
} from './fields';
import { openUiInsertFailure } from './sources';

type HomeLinkOutcome = { file: string; ok: true; note?: string } | { file: string; ok: false; reason: string };

const NOT_EXPO_ROUTER =
  'New screen needs an Expo Router app (app/_layout.tsx or src/app/_layout.tsx) or a React Navigation root layout that renders a navigator such as <Stack.Navigator>. This project has neither, so no screen was generated.';

type ParsedScreenRequest = Omit<ScreenRequest, 'openUi'> & { openUiId?: string };

function parseScreenRequest(body: unknown): ParsedScreenRequest | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.prompt !== 'string') return 'prompt must be a string';
  if (record.prompt.length > MAX_COMPLAINT_CHARS) return `prompt is too long (max ${MAX_COMPLAINT_CHARS} characters)`;
  const prompt = record.prompt.trim();
  if (!prompt) return 'prompt is required';
  if (typeof record.route !== 'string' || record.route.length > MAX_NAME_CHARS || !ROUTE_SLUG.test(record.route)) {
    return 'route must be lowercase letters, digits and dashes, starting with a letter or digit (for example promo)';
  }
  const image = parseImage(record.image);
  if (typeof image === 'string') return image;
  if (record.referenceNotes !== undefined && typeof record.referenceNotes !== 'string') {
    return 'referenceNotes must be a string';
  }
  const referenceNotes = typeof record.referenceNotes === 'string' ? record.referenceNotes.trim() : undefined;
  if (referenceNotes && referenceNotes.length > MAX_REFERENCE_NOTES_CHARS) {
    return `referenceNotes is too long (max ${MAX_REFERENCE_NOTES_CHARS} characters)`;
  }
  const inspiration = parseInspiration(record.inspiration);
  if (typeof inspiration === 'string') return inspiration;
  if (record.link !== undefined && typeof record.link !== 'boolean') return 'link must be true or false';
  const openUi = parseOpenUiSelection(record.openUi);
  if (openUi && 'error' in openUi) return openUi.error;
  return {
    prompt,
    route: record.route,
    ...(image ? { image } : {}),
    ...(referenceNotes ? { referenceNotes } : {}),
    ...(inspiration ? { inspiration } : {}),
    ...(record.link === false ? { link: false } : {}),
    ...(openUi ? { openUiId: openUi.id } : {}),
  };
}

async function readAppName(root: string): Promise<string> {
  const readJson = async (file: string): Promise<Record<string, unknown> | null> => {
    try {
      const parsed: unknown = JSON.parse(await readFile(resolve(root, file), 'utf8'));
      return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const expo = (await readJson('app.json'))?.expo as Record<string, unknown> | undefined;
  if (typeof expo?.name === 'string' && expo.name.trim()) return expo.name.trim().slice(0, MAX_NAME_CHARS);
  const name = (await readJson('package.json'))?.name;
  if (typeof name === 'string' && name.trim()) return name.trim().slice(0, MAX_NAME_CHARS);
  return basename(root);
}

async function handleScreen(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { root } = ctx;
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const parsed = parseScreenRequest(read.body);
  if (typeof parsed === 'string') {
    sendJson(res, 400, { error: parsed });
    return;
  }
  const screenTarget = await findScreenTarget(root);
  if (!screenTarget) {
    sendJson(res, 400, { error: NOT_EXPO_ROUTER });
    return;
  }
  const componentName = screenComponentName(parsed.route);
  const relativeFile =
    screenTarget.kind === 'expo-router'
      ? `${screenTarget.dir}/${parsed.route}.tsx`
      : navigationScreenFile(componentName);
  const homeFile = screenTarget.kind === 'expo-router' ? homeFileFor(screenTarget.dir) : screenTarget.layoutFile;
  const pathIssue = generatedPathProblem(relativeFile);
  const target = pathIssue ? null : await resolveInsideRoot(root, relativeFile);
  const layoutTarget = await resolveInsideRoot(root, screenTarget.layoutFile);
  if (!target || !layoutTarget) {
    sendJson(res, 400, { error: `${relativeFile} must be inside the project root` });
    return;
  }
  if (await pathExists(target)) {
    sendJson(res, 400, { error: `${relativeFile} already exists; choose another route` });
    return;
  }
  let layoutSource: string;
  try {
    layoutSource = await readFile(layoutTarget, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${screenTarget.layoutFile}` });
    return;
  }
  const { openUiId, ...screenRequest } = parsed;
  let request: ScreenJobRequest = {
    ...screenRequest,
    relativeFile,
    componentName,
    allowedImports: screenAllowedImports(layoutSource),
  };
  if (openUiId) {
    try {
      request = applyOpenUiReference(request, await ctx.openUi.reference(openUiId));
    } catch (error) {
      if (!(error instanceof OpenUiError)) throw error;
      const failure = openUiInsertFailure(error);
      sendJson(res, failure.status, { error: failure.error });
      return;
    }
  }
  const jobId = randomUUID();
  ctx.jobs.set(jobId, {
    kind: 'screen',
    job: startScreenJob({
      appName: await readAppName(root),
      layoutSource,
      request,
      target: screenTarget,
      ask: ctx.ask,
      ...jobLogHooks(ctx.log, 'screen'),
    }),
    request,
    screenTarget,
    target,
    homeFile,
    homeTarget: await resolveInsideRoot(root, homeFile),
  });
  sendJson(res, 200, { jobId });
}

// The link (or React Navigation registration) is planned from the file as it
// is now, so edits made to it while the versions were generating are kept
// rather than refused.
async function planScreenHomeLink(
  root: string,
  entry: ScreenJobEntry,
): Promise<{ outcome: HomeLinkOutcome; edits: ParamFileEdit[] }> {
  const { homeFile, homeTarget } = entry;
  const skip = (reason: string) => ({ outcome: { file: homeFile, ok: false as const, reason }, edits: [] });
  if (!homeTarget || (await resolveInsideRoot(root, homeFile)) !== homeTarget) return skip(`${homeFile} must be inside the project root`);
  const navigation = entry.screenTarget.kind === 'react-navigation';
  let homeSource: string;
  try {
    homeSource = await readFile(homeTarget, 'utf8');
  } catch {
    return skip(navigation ? `${homeFile} could not be read` : `no ${homeFile} home route`);
  }
  const plan: NavigationRegistrationPlan = navigation
    ? planNavigationRegistration({
        layoutFile: homeFile,
        layoutSource: homeSource,
        screenName: entry.request.componentName,
        route: entry.request.route,
      })
    : planHomeLink({ homeFile, homeSource, route: entry.request.route });
  if (!plan.ok) return skip(plan.reason);
  const paramFile = plan.paramList
    ? await planParamFile({
        root,
        layoutFile: homeFile,
        paramList: plan.paramList,
        routeName: navigationRouteName(entry.request.route),
      })
    : {};
  const note = paramFile.note ?? plan.note;
  return {
    outcome: { file: homeFile, ok: true, ...(note ? { note } : {}) },
    edits: [
      { relativeFile: homeFile, target: homeTarget, content: plan.source },
      ...(paramFile.edit ? [paramFile.edit] : []),
    ],
  };
}

function readExisting(path: string): string | null {
  return existsSync(path) ? readFileSync(path, 'utf8') : null;
}

// Creates the screen and edits the other files, or leaves them all as they were.
async function writeScreen(target: string, content: string, edits: readonly ParamFileEdit[]): Promise<NewFileResult> {
  const created = await createNewFile(target, content);
  if (!created.ok) return created;
  const edited = await writeFilesWithRollback(
    edits.map((edit) => ({ path: edit.target, content: edit.content })),
    { readFile: readExisting, writeFile: writeResolvedFile, removeFile: unlink },
  );
  if (edited.ok) return created;
  await created.undo();
  const undo = edited.rollbackErrors.length > 0 ? `. Could not undo: ${edited.rollbackErrors.join('; ')}` : '';
  return { ok: false, conflict: false, error: `${edited.error}${undo}` };
}

// Called by /keep once it has found a screen job and checked the version index.
export async function keepScreen(
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  entry: ScreenJobEntry,
  versionIndex: number,
): Promise<void> {
  const { root } = ctx;
  const version = entry.job.snapshot().versions[versionIndex];
  const { relativeFile } = entry.request;
  if ((await resolveInsideRoot(root, relativeFile)) !== entry.target) {
    sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
    return;
  }
  if (await pathExists(entry.target)) {
    sendJson(res, 409, { error: `${relativeFile} already exists` });
    return;
  }
  const content = withTrailingNewline(version.source);
  const home = entry.request.link === false ? null : await planScreenHomeLink(root, entry);
  const edits = home?.edits ?? [];
  const written = [
    { relativeFile, content },
    ...edits.map((edit) => ({ relativeFile: edit.relativeFile, content: edit.content })),
  ];
  const files = written.map((file) => file.relativeFile);
  const prClean = await ctx.checkPrClean(files);
  const created = await writeScreen(entry.target, content, edits);
  if (!created.ok) {
    if (created.conflict) sendJson(res, 409, { error: `${relativeFile} already exists` });
    else sendJson(res, 500, { error: `writing ${files.join(' and ')} failed: ${created.error}` });
    return;
  }
  const diff = await gitDiff(root, files);
  if (diff) console.log(diff);
  const pr = await ctx.recordPr(prClean, {
    kind: 'app',
    component: entry.request.componentName,
    request: `New screen /${entry.request.route}: ${entry.request.prompt}`,
    style: version.direction,
    files: written,
    ...(ctx.deviceFor(req) ? { device: ctx.deviceFor(req) } : {}),
  });
  sendJson(res, 200, {
    file: relativeFile,
    files,
    diff,
    ...(home ? { link: home.outcome } : {}),
    ...(pr ? { pullRequest: pr } : {}),
  });
}

export const handle = postRoutes({
  '/generate/screen': handleScreen,
});
