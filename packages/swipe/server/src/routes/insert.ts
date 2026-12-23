import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import {
  gitDiff,
  isDirectory,
  pathExists,
  postRoutes,
  readJsonRequest,
  sendJson,
  withTrailingNewline,
  type InsertJobEntry,
  type ServerContext,
} from '../http';
import { generatedPathProblem } from '../generateValidation';
import { componentNameForFile, insertComponentIntoParent, relativeImportPath } from '../insertComponent';
import {
  applyLuceReference,
  applyOpenUiReference,
  applyReusablesReference,
  defaultComponentFile,
  keepInsertFiles,
  startInsertJob,
  type InsertJobRequest,
  type InsertRequest,
} from '../insertJob';
import { parseInsertOptions } from '../../../shared/insertProps';
import { resolveInsideRoot } from '../security';
import { LuceError } from '../luce';
import { OpenUiError } from '../openUi';
import { ReusablesError } from '../reusables';
import {
  MAX_ALLOWED_IMPORTS,
  MAX_COMPLAINT_CHARS,
  MAX_NAME_CHARS,
  MAX_REFERENCE_NOTES_CHARS,
  MAX_RELATIVE_FILE_CHARS,
  MAX_SIGNATURE_CHARS,
  parseImage,
  parseInspiration,
} from './fields';
import { luceInsertFailure, openUiInsertFailure, reusablesInsertFailure } from './sources';

const OPENUI_SNIPPET_ID = /^\d{3}$/;
const REUSABLES_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_REUSABLES_NAME_CHARS = 40;
const LUCE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_LUCE_SLUG_CHARS = 40;
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;

function parseOpenUiSelection(value: unknown): { id: string } | { error: string } | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'openUi must be an object' };
  const { id } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !OPENUI_SNIPPET_ID.test(id)) {
    return { error: 'openUi.id must be a three-digit Open UI snippet id (for example 119)' };
  }
  return { id };
}

function parseReusablesSelection(value: unknown): { name: string } | { error: string } | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'reusables must be an object' };
  const { name } = value as Record<string, unknown>;
  if (typeof name !== 'string' || name.length > MAX_REUSABLES_NAME_CHARS || !REUSABLES_NAME.test(name)) {
    return { error: 'reusables.name must be a lowercase component name (for example button)' };
  }
  return { name };
}

function parseLuceSelection(value: unknown): { slug: string } | { error: string } | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'luce must be an object' };
  const { slug } = value as Record<string, unknown>;
  if (typeof slug !== 'string' || slug.length > MAX_LUCE_SLUG_CHARS || !LUCE_SLUG.test(slug)) {
    return { error: 'luce.slug must be a lowercase component name (for example stream-text)' };
  }
  return { slug };
}

type ParsedInsertRequest = Omit<InsertRequest, 'openUi' | 'reusables' | 'luce'> & {
  openUiId?: string;
  reusablesName?: string;
  luceSlug?: string;
};

function parseInsertRequest(body: unknown): ParsedInsertRequest | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const limits = {
    relativeFile: MAX_RELATIVE_FILE_CHARS,
    name: MAX_NAME_CHARS,
    signature: MAX_SIGNATURE_CHARS,
    complaint: MAX_COMPLAINT_CHARS,
    componentName: MAX_NAME_CHARS,
  } as const;
  for (const [key, limit] of Object.entries(limits)) {
    const value = record[key];
    if (typeof value !== 'string') return `${key} must be a string`;
    if (value.length > limit) return `${key} is too long (max ${limit} characters)`;
  }
  const complaint = (record.complaint as string).trim();
  if (!complaint) return 'complaint is required';
  const componentName = record.componentName as string;
  if (!COMPONENT_NAME.test(componentName)) {
    return 'componentName must start with a capital letter and use only letters and digits (for example PromoBanner)';
  }
  if (
    !Array.isArray(record.allowedImports) ||
    record.allowedImports.length > MAX_ALLOWED_IMPORTS ||
    !record.allowedImports.every((item) => typeof item === 'string' && item.length <= MAX_RELATIVE_FILE_CHARS)
  ) {
    return 'allowedImports must contain strings';
  }
  if (record.componentFile !== undefined) {
    if (typeof record.componentFile !== 'string' || !record.componentFile) return 'componentFile must be a string';
    if (record.componentFile.length > MAX_RELATIVE_FILE_CHARS) return 'componentFile is too long';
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
  const openUi = parseOpenUiSelection(record.openUi);
  if (openUi && 'error' in openUi) return openUi.error;
  const reusables = parseReusablesSelection(record.reusables);
  if (reusables && 'error' in reusables) return reusables.error;
  const luce = parseLuceSelection(record.luce);
  if (luce && 'error' in luce) return luce.error;
  if ([openUi, reusables, luce].filter(Boolean).length > 1) return 'choose one reference: openUi, reusables or luce';
  const options = parseInsertOptions(record);
  if (typeof options === 'string') return options;
  return {
    ...options,
    relativeFile: record.relativeFile as string,
    name: record.name as string,
    signature: record.signature as string,
    allowedImports: record.allowedImports as string[],
    complaint,
    componentName,
    ...(typeof record.componentFile === 'string' ? { componentFile: record.componentFile } : {}),
    ...(image ? { image } : {}),
    ...(referenceNotes ? { referenceNotes } : {}),
    ...(inspiration ? { inspiration } : {}),
    ...(openUi ? { openUiId: openUi.id } : {}),
    ...(reusables ? { reusablesName: reusables.name } : {}),
    ...(luce ? { luceSlug: luce.slug } : {}),
  };
}

function componentFileProblem(componentFile: string, componentName: string): string | null {
  const pathIssue = generatedPathProblem(componentFile);
  if (pathIssue) return `componentFile: ${pathIssue}`;
  let fileComponent: string | null;
  try {
    fileComponent = componentNameForFile(componentFile);
  } catch {
    fileComponent = null;
  }
  if (!componentFile.endsWith('.tsx') || fileComponent !== componentName) {
    return `componentFile must be named ${componentName}.tsx`;
  }
  return null;
}

async function handleInsert(ctx: ServerContext, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { root } = ctx;
  const read = await readJsonRequest(req, res);
  if (!read.ok) return;
  const parsed = parseInsertRequest(read.body);
  if (typeof parsed === 'string') {
    sendJson(res, 400, { error: parsed });
    return;
  }
  const { openUiId, reusablesName, luceSlug, ...insertRequest } = parsed;
  const request: InsertJobRequest = {
    ...insertRequest,
    componentFile:
      insertRequest.componentFile ??
      defaultComponentFile(insertRequest.componentName, {
        parentFile: insertRequest.relativeFile,
        hasSrcDir: await isDirectory(resolve(root, 'src')),
      }),
  };
  const fileProblem = componentFileProblem(request.componentFile, request.componentName);
  if (fileProblem) {
    sendJson(res, 400, { error: fileProblem });
    return;
  }
  const parentTarget = await resolveInsideRoot(root, request.relativeFile);
  if (!parentTarget) {
    sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
    return;
  }
  let parentSource: string;
  try {
    parentSource = await readFile(parentTarget, 'utf8');
  } catch {
    sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
    return;
  }
  const componentTarget = await resolveInsideRoot(root, request.componentFile);
  if (!componentTarget) {
    sendJson(res, 400, { error: 'componentFile must be inside the project root' });
    return;
  }
  if (await pathExists(componentTarget)) {
    sendJson(res, 400, { error: `${request.componentFile} already exists; choose another component name` });
    return;
  }
  const shape = insertComponentIntoParent({
    parentSource,
    parentName: request.name,
    childName: request.componentName,
    importPath: relativeImportPath(request.relativeFile, request.componentFile),
    ...(request.placement ? { placement: request.placement } : {}),
    ...(request.props ? { props: request.props } : {}),
  });
  if (!shape.ok) {
    sendJson(res, 422, { error: `cannot add a component to ${request.name}: ${shape.reason}` });
    return;
  }
  let jobRequest = request;
  if (openUiId) {
    try {
      jobRequest = applyOpenUiReference(request, await ctx.openUi.reference(openUiId));
    } catch (error) {
      if (!(error instanceof OpenUiError)) throw error;
      const failure = openUiInsertFailure(error);
      sendJson(res, failure.status, { error: failure.error });
      return;
    }
  }
  if (reusablesName) {
    try {
      jobRequest = applyReusablesReference(request, await ctx.reusables.reference(reusablesName));
    } catch (error) {
      if (!(error instanceof ReusablesError)) throw error;
      const failure = reusablesInsertFailure(error);
      sendJson(res, failure.status, { error: failure.error });
      return;
    }
  }
  if (luceSlug) {
    try {
      jobRequest = applyLuceReference(request, await ctx.luce.reference(luceSlug));
    } catch (error) {
      if (!(error instanceof LuceError)) throw error;
      const failure = luceInsertFailure(error);
      sendJson(res, failure.status, { error: failure.error });
      return;
    }
  }
  const tokenContext = await ctx.tokenContextFor(request.componentFile);
  const jobId = randomUUID();
  ctx.jobs.set(jobId, {
    kind: 'insert',
    job: startInsertJob({
      parentSource,
      request: jobRequest,
      ask: ctx.ask,
      ...(tokenContext ? { tokens: tokenContext } : {}),
      onDrop: (reason) => ctx.log(`[swipe] insert candidate dropped: ${reason}`),
    }),
    request: jobRequest,
    parentTarget,
    parentSource,
    componentTarget,
  });
  sendJson(res, 200, { jobId });
}

// Called by /keep once it has found an insert job and checked the version index.
export async function keepInsert(
  ctx: ServerContext,
  req: IncomingMessage,
  res: ServerResponse,
  entry: InsertJobEntry,
  versionIndex: number,
): Promise<void> {
  const { root } = ctx;
  const version = entry.job.snapshot().versions[versionIndex];
  const parentFile = entry.request.relativeFile;
  const addedFile = entry.request.componentFile;
  const safeParent = await resolveInsideRoot(root, parentFile);
  const safeComponent = await resolveInsideRoot(root, addedFile);
  if (safeParent !== entry.parentTarget || safeComponent !== entry.componentTarget) {
    sendJson(res, 400, { error: 'files must be inside the project root' });
    return;
  }
  let current: string | null;
  try {
    current = await readFile(entry.parentTarget, 'utf8');
  } catch {
    current = null;
  }
  if (current !== entry.parentSource) {
    sendJson(res, 409, { error: `${parentFile} changed since the versions were made` });
    return;
  }
  if (await pathExists(entry.componentTarget)) {
    sendJson(res, 409, { error: `${addedFile} already exists` });
    return;
  }
  const files = [parentFile, addedFile];
  const prClean = await ctx.checkPrClean(files);
  const parentContent = withTrailingNewline(version.source);
  const componentContent = withTrailingNewline(version.added.source);
  const written = await keepInsertFiles({
    componentTarget: entry.componentTarget,
    componentContent,
    parentTarget: entry.parentTarget,
    parentContent,
  });
  if (!written.ok) {
    if (written.conflict) sendJson(res, 409, { error: `${addedFile} already exists` });
    else sendJson(res, 500, { error: `writing ${parentFile} and ${addedFile} failed: ${written.error}` });
    return;
  }
  const diff = await gitDiff(root, files);
  if (diff) console.log(diff);
  const pr = await ctx.recordPr(prClean, {
    kind: 'component',
    component: entry.request.name,
    request: `Add ${entry.request.componentName}: ${entry.request.complaint}`,
    style: version.direction,
    files: [
      { relativeFile: parentFile, content: parentContent },
      { relativeFile: addedFile, content: componentContent },
    ],
    ...(ctx.deviceFor(req) ? { device: ctx.deviceFor(req) } : {}),
  });
  sendJson(res, 200, { file: parentFile, files, diff, ...(pr ? { pullRequest: pr } : {}) });
}

export const handle = postRoutes({
  '/insert': handleInsert,
});
