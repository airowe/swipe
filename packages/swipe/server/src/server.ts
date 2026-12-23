import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { askNexus, type NexusImage } from './nexus';
import {
  startRedesignJob,
  type AskFn,
  type PromptInspiration,
  type RedesignJob,
  type RedesignRequest,
} from './redesign';
import { generatedPathProblem } from './generateValidation';
import { componentNameForFile, insertComponentIntoParent, relativeImportPath } from './insertComponent';
import {
  applyLuceReference,
  applyOpenUiReference,
  applyReusablesReference,
  createNewFile,
  defaultComponentFile,
  keepInsertFiles,
  startInsertJob,
  type InsertJob,
  type InsertJobRequest,
  type InsertRequest,
} from './insertJob';
import { homeFileFor, planHomeLink } from './homeLink';
import { navigationScreenFile, planNavigationRegistration } from './navigationRegister';
import {
  findScreenTarget,
  ROUTE_SLUG,
  screenAllowedImports,
  screenComponentName,
  startScreenJob,
  type ScreenJob,
  type ScreenJobRequest,
  type ScreenRequest,
  type ScreenTarget,
} from './screenJob';
import { analyzeComponent, applyChanges, buildAdjustPrompt, describeChange } from './adjust';
import { findUsageFile, removeComponentUsages } from './deleteUsage';
import { extractCode, validateVersion } from './extract';
import { writeFileAtomic } from './atomicWrite';
import type { AdjustChange } from '../../shared/adjust';
import { parseInsertOptions } from '../../shared/insertProps';
import {
  NAVIGATION_DIRECTIONS,
  THEME_DIRECTIONS,
  type CandidateFile,
  type CandidateFileBase,
} from '../../shared/app';
import { inspectAppFiles, readInstalledPackages } from './appFiles';
import {
  buildNavigationPrompt,
  buildThemePrompt,
  parseCandidateFiles,
  startAppJob,
  validateExtraFileCode,
  validateLayoutCode,
  validateThemeCode,
  type AppJob,
  type CandidateValidation,
} from './appJobs';
import {
  transcribeAudio,
  TranscribeError,
  type AudioFormat,
  type TranscribeResult,
} from './transcribe';
import {
  screenshotUrl,
  LinkScreenshotError,
  type LinkScreenshotResult,
} from './linkScreenshot';
import type { PullRequestManager, PullRequestOutcome } from './prMode';
import type { PairingStore } from './pairing';
import type { DeviceStore } from './devices';
import { RateLimiter, clientAddress, constantTimeEqual, resolveInsideRoot } from './security';
import {
  buildTokenContext,
  countTokenUsage,
  discoverTokens,
  type TokenContext,
  type TokenModel,
} from './tokens';
import {
  FigmaError,
  fetchFigmaFrame,
  parseFigmaLink,
  type FigmaErrorCode,
  type FigmaFrameResult,
  type FigmaLink,
} from './figma';
import { toInspiration } from './inspiration';
import type { MobbinPlatform, MobbinSearchInput, MobbinService } from './mobbin';
import { MobbinError } from './mobbinMcp';
import {
  createLuceService,
  LuceError,
  type LuceErrorCode,
  type LuceSearchInput,
  type LuceService,
} from './luce';
import {
  createOpenUiService,
  OpenUiError,
  type OpenUiErrorCode,
  type OpenUiSearchInput,
  type OpenUiService,
} from './openUi';
import {
  createReusablesService,
  ReusablesError,
  type ReusablesErrorCode,
  type ReusablesKind,
  type ReusablesSearchInput,
  type ReusablesService,
} from './reusables';

export type PoolStatus = {
  warm: number;
  total: number;
};

export type SwipeServerOptions = {
  root: string;
  ask?: AskFn;
  pollTimeoutMs?: number;
  poolStatus?: () => PoolStatus;
  token?: string;
  transcribe?: (audio: Buffer, format: AudioFormat) => Promise<TranscribeResult>;
  screenshot?: (url: string) => Promise<LinkScreenshotResult>;
  figmaToken?: string;
  figma?: (link: FigmaLink) => Promise<FigmaFrameResult>;
  tokens?: TokenModel;
  tokensPath?: string;
  pullRequest?: PullRequestManager;
  pairing?: PairingStore;
  devices?: DeviceStore;
  remote?: boolean;
  authLimiter?: RateLimiter;
  pairLimiter?: RateLimiter;
  mobbin?: MobbinService;
  openUi?: OpenUiService;
  reusables?: ReusablesService;
  luce?: LuceService;
};

const DEFAULT_POLL_TIMEOUT_MS = 15_000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_REFERENCE_NOTES_CHARS = 8000;
const MAX_MOBBIN_QUERY_CHARS = 200;
const MAX_MOBBIN_LIMIT = 6;
const DEFAULT_MOBBIN_LIMIT = 4;
const MAX_MOBBIN_SCREEN_ID_CHARS = 200;
const DEFAULT_MOBBIN_RETRY_AFTER_SECONDS = 60;
const MOBBIN_PLATFORMS: readonly MobbinPlatform[] = ['ios', 'web'];
const MOBBIN_NOT_ENABLED = 'Mobbin is not enabled. Start the server with --mobbin.';
const MOBBIN_NOT_CONNECTED = "Mobbin is not connected. Run 'npx expo-swipe mobbin login' on the Mac.";
const MOBBIN_RATE_LIMITED = 'Mobbin rate limit reached. Try again later.';
const MAX_OPENUI_QUERY_CHARS = 200;
const MAX_OPENUI_CATEGORY_CHARS = 120;
const DEFAULT_OPENUI_LIMIT = 12;
const MAX_OPENUI_LIMIT = 24;
const OPENUI_SNIPPET_ID = /^\d{3}$/;
const MAX_REUSABLES_QUERY_CHARS = 200;
const DEFAULT_REUSABLES_LIMIT = 12;
const MAX_REUSABLES_LIMIT = 48;
const REUSABLES_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_REUSABLES_NAME_CHARS = 40;
const REUSABLES_KINDS: readonly ReusablesKind[] = ['component', 'block'];
const MAX_LUCE_QUERY_CHARS = 200;
const DEFAULT_LUCE_LIMIT = 12;
const MAX_LUCE_LIMIT = 24;
const LUCE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_LUCE_SLUG_CHARS = 40;
const COMPONENT_NAME = /^[A-Z][A-Za-z0-9]*$/;
const MAX_COMPLAINT_CHARS = 4000;
const MAX_HISTORY_ENTRIES = 50;
const MAX_HISTORY_TEXT_CHARS = 4000;
const MAX_SOURCE_CHARS = 512 * 1024;
const MAX_VERSIONS = 20;
const MAX_ADJUST_CHANGES = 200;
const MAX_RELATIVE_FILE_CHARS = 500;
const MAX_NAME_CHARS = 200;
const MAX_SIGNATURE_CHARS = 2000;
const MAX_ALLOWED_IMPORTS = 200;
const MAX_PAIR_BODY_BYTES = 4096;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const AUDIO_TYPES: Record<string, AudioFormat> = {
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/flac': 'flac',
  'audio/x-flac': 'flac',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
};
const execFileAsync = promisify(execFile);

function figmaStatus(code: FigmaErrorCode): number {
  switch (code) {
    case 'missing-token':
      return 503;
    case 'token-rejected':
      return 401;
    case 'no-access':
      return 403;
    case 'frame-not-found':
      return 404;
    case 'rate-limited':
      return 429;
    case 'timeout':
      return 504;
    case 'invalid-url':
      return 400;
    case 'too-large':
      return 413;
    case 'not-an-image':
    case 'failed':
      return 502;
  }
}

type ComponentJobEntry = {
  kind: 'component';
  job: RedesignJob;
  request: RedesignRequest;
  target: string;
  source: string;
};

type AppJobEntry = {
  kind: 'app';
  job: AppJob;
  mainFile: string;
  target: string;
  source: string;
  name: string;
  request: string;
};

type InsertJobEntry = {
  kind: 'insert';
  job: InsertJob;
  request: InsertJobRequest;
  parentTarget: string;
  parentSource: string;
  componentTarget: string;
};

type ScreenJobEntry = {
  kind: 'screen';
  job: ScreenJob;
  request: ScreenJobRequest;
  screenTarget: ScreenTarget;
  target: string;
  // The file Keep links or registers the new screen in: the Expo Router home
  // route, or the React Navigation layout.
  homeFile: string;
  homeTarget: string | null;
};

type HomeLinkOutcome = { file: string; ok: true } | { file: string; ok: false; reason: string };

type JobEntry = ComponentJobEntry | AppJobEntry | InsertJobEntry | ScreenJobEntry;

async function pathExists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
}

function withTrailingNewline(source: string): string {
  return source.endsWith('\n') ? source : `${source}\n`;
}

async function gitDiff(root: string, relativeFiles: string | string[]): Promise<string> {
  const files = Array.isArray(relativeFiles) ? relativeFiles : [relativeFiles];
  const untracked: string[] = [];
  for (const file of files) {
    try {
      await execFileAsync('git', ['-C', root, 'ls-files', '--error-unmatch', '--', file]);
    } catch {
      untracked.push(file);
    }
  }
  if (untracked.length > 0) {
    try {
      await execFileAsync('git', ['-C', root, 'add', '-N', '--', ...untracked]);
    } catch {
      // fall through: the diff will omit new files
    }
  }
  try {
    const { stdout } = await execFileAsync(
      'git',
      ['-C', root, 'diff', '--no-color', '--', ...files],
      { maxBuffer: 4 * 1024 * 1024 },
    );
    return stdout;
  } catch {
    return '';
  } finally {
    if (untracked.length > 0) {
      await execFileAsync('git', ['-C', root, 'reset', '-q', '--', ...untracked]).catch(() => {});
    }
  }
}

async function captureBaseSources(root: string, files: CandidateFile[]): Promise<CandidateFileBase[]> {
  const result: CandidateFileBase[] = [];
  for (const file of files) {
    const target = await resolveInsideRoot(root, file.relativeFile);
    let baseSource: string | null = null;
    if (target) {
      try {
        baseSource = await readFile(target, 'utf8');
      } catch {
        baseSource = null;
      }
    }
    result.push({ relativeFile: file.relativeFile, source: file.source, baseSource });
  }
  return result;
}

function parseAppThemeRequest(body: unknown): { relativeFile: string } | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  return { relativeFile: record.relativeFile };
}

function parseAppNavigationRequest(body: unknown): {
  relativeFile: string;
  name: string;
  allowedImports: string[];
} | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  if (typeof record.name !== 'string' || !record.name) return 'name must be a string';
  if (record.name.length > MAX_NAME_CHARS) return 'name is too long';
  if (
    !Array.isArray(record.allowedImports) ||
    record.allowedImports.length > MAX_ALLOWED_IMPORTS ||
    !record.allowedImports.every((item) => typeof item === 'string' && item.length <= MAX_RELATIVE_FILE_CHARS)
  ) {
    return 'allowedImports must contain strings';
  }
  return {
    relativeFile: record.relativeFile,
    name: record.name,
    allowedImports: record.allowedImports as string[],
  };
}

type AdjustBaseRequest = {
  relativeFile: string;
  name: string;
  signature: string;
  allowedImports: string[];
  changes: AdjustChange[];
  baseSource?: string;
};

function parseAdjustInspect(body: unknown): { relativeFile: string; name: string } | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  if (typeof record.name !== 'string' || !record.name) return 'name must be a string';
  if (record.name.length > MAX_NAME_CHARS) return 'name is too long';
  return { relativeFile: record.relativeFile, name: record.name };
}

function parseAdjustChanges(value: unknown): AdjustChange[] | string {
  if (!Array.isArray(value)) return 'changes must be an array';
  if (value.length > MAX_ADJUST_CHANGES) return `changes is too long (max ${MAX_ADJUST_CHANGES})`;
  const changes: AdjustChange[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return 'changes entries must be objects';
    const record = entry as Record<string, unknown>;
    if (record.kind === 'style') {
      if (typeof record.styleName !== 'string' || !record.styleName) return 'styleName must be a string';
      if (record.styleName.length > MAX_NAME_CHARS) return 'styleName is too long';
      if (typeof record.property !== 'string' || !record.property) return 'property must be a string';
      if (record.property.length > MAX_NAME_CHARS) return 'property is too long';
      if (typeof record.value !== 'string' && typeof record.value !== 'number') {
        return 'value must be a string or number';
      }
      if (typeof record.value === 'string' && record.value.length > 1000) return 'value is too long';
      changes.push({
        kind: 'style',
        styleName: record.styleName,
        property: record.property,
        value: record.value,
      });
    } else if (record.kind === 'reorder') {
      if (
        !Array.isArray(record.order) ||
        !record.order.every((value) => typeof value === 'number' && Number.isInteger(value))
      ) {
        return 'order must be an array of integers';
      }
      if (record.order.length > 1000) return 'order is too long';
      changes.push({ kind: 'reorder', order: record.order as number[] });
    } else {
      return 'change kind must be style or reorder';
    }
  }
  return changes;
}

function parseAdjustRequest(body: unknown): AdjustBaseRequest | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.relativeFile !== 'string' || !record.relativeFile) return 'relativeFile must be a string';
  if (record.relativeFile.length > MAX_RELATIVE_FILE_CHARS) return 'relativeFile is too long';
  if (typeof record.name !== 'string' || !record.name) return 'name must be a string';
  if (record.name.length > MAX_NAME_CHARS) return 'name is too long';
  if (typeof record.signature !== 'string') return 'signature must be a string';
  if (record.signature.length > MAX_SIGNATURE_CHARS) return 'signature is too long';
  if (
    !Array.isArray(record.allowedImports) ||
    record.allowedImports.length > MAX_ALLOWED_IMPORTS ||
    !record.allowedImports.every((item) => typeof item === 'string' && item.length <= MAX_RELATIVE_FILE_CHARS)
  ) {
    return 'allowedImports must contain strings';
  }
  const changes = parseAdjustChanges(record.changes);
  if (typeof changes === 'string') return changes;
  if (record.baseSource !== undefined && typeof record.baseSource !== 'string') {
    return 'baseSource must be a string';
  }
  if (typeof record.baseSource === 'string' && record.baseSource.length > MAX_SOURCE_CHARS) {
    return `baseSource is too long (max ${MAX_SOURCE_CHARS} characters)`;
  }
  return {
    relativeFile: record.relativeFile,
    name: record.name,
    signature: record.signature,
    allowedImports: record.allowedImports as string[],
    changes,
    ...(typeof record.baseSource === 'string' ? { baseSource: record.baseSource } : {}),
  };
}

function parseKeepRequest(body: unknown): { jobId: string; versionIndex: number } | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  if (typeof record.jobId !== 'string' || !record.jobId) return 'jobId must be a string';
  if (record.jobId.length > 200) return 'jobId is too long';
  if (typeof record.versionIndex !== 'number' || !Number.isInteger(record.versionIndex)) {
    return 'versionIndex must be an integer';
  }
  if (record.versionIndex < 0) return 'versionIndex must not be negative';
  return { jobId: record.jobId, versionIndex: record.versionIndex };
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

class BodyTooLargeError extends Error {}

async function readRawBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new BodyTooLargeError('request body too large');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) throw new BodyTooLargeError('request body too large');
    chunks.push(buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

type JsonReadResult = { ok: true; body: unknown } | { ok: false };

async function readJsonRequest(
  req: IncomingMessage,
  res: ServerResponse,
  limit = MAX_BODY_BYTES,
): Promise<JsonReadResult> {
  try {
    return { ok: true, body: await readJsonBody(req, limit) };
  } catch (error) {
    if (error instanceof BodyTooLargeError) {
      sendJson(res, 413, { error: 'request body too large' });
    } else {
      sendJson(res, 400, { error: `invalid JSON: ${(error as Error).message}` });
    }
    return { ok: false };
  }
}

function parseRequest(body: unknown): RedesignRequest | string {
  if (typeof body !== 'object' || body === null) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const strings = ['componentId', 'relativeFile', 'name', 'signature', 'complaint'] as const;
  for (const key of strings) {
    if (typeof record[key] !== 'string') return `${key} must be a string`;
  }
  if (!record.complaint || !(record.complaint as string).trim()) return 'complaint is required';
  const limits: Record<(typeof strings)[number], number> = {
    componentId: MAX_RELATIVE_FILE_CHARS,
    relativeFile: MAX_RELATIVE_FILE_CHARS,
    name: MAX_NAME_CHARS,
    signature: MAX_SIGNATURE_CHARS,
    complaint: MAX_COMPLAINT_CHARS,
  };
  for (const key of strings) {
    const limit = limits[key];
    if ((record[key] as string).length > limit) {
      return `${key} is too long (max ${limit} characters)`;
    }
  }
  if (!Array.isArray(record.allowedImports)) return 'allowedImports must be an array';
  if (record.allowedImports.length > MAX_ALLOWED_IMPORTS) {
    return `allowedImports is too long (max ${MAX_ALLOWED_IMPORTS})`;
  }
  if (!record.allowedImports.every((item) => typeof item === 'string' && item.length <= MAX_RELATIVE_FILE_CHARS)) {
    return 'allowedImports must contain strings';
  }
  if (record.baseSource !== undefined && typeof record.baseSource !== 'string') {
    return 'baseSource must be a string';
  }
  if (typeof record.baseSource === 'string' && record.baseSource.length > MAX_SOURCE_CHARS) {
    return `baseSource is too long (max ${MAX_SOURCE_CHARS} characters)`;
  }
  const history = parseHistory(record.history);
  if (typeof history === 'string') return history;
  const versions = parseVersions(record.versions);
  if (typeof versions === 'string') return versions;
  const image = parseImage(record.image);
  if (typeof image === 'string') return image;
  if (record.addImage !== undefined && typeof record.addImage !== 'boolean') {
    return 'addImage must be a boolean';
  }
  if (record.referenceNotes !== undefined && typeof record.referenceNotes !== 'string') {
    return 'referenceNotes must be a string';
  }
  const referenceNotes =
    typeof record.referenceNotes === 'string' ? record.referenceNotes.trim() : undefined;
  if (referenceNotes && referenceNotes.length > MAX_REFERENCE_NOTES_CHARS) {
    return `referenceNotes is too long (max ${MAX_REFERENCE_NOTES_CHARS} characters)`;
  }
  const inspiration = parseInspiration(record.inspiration);
  if (typeof inspiration === 'string') return inspiration;
  if (inspiration && !image) return 'inspiration requires an image';
  if (inspiration && record.addImage === true) return 'inspiration cannot be combined with addImage';
  return {
    componentId: record.componentId as string,
    relativeFile: record.relativeFile as string,
    name: record.name as string,
    signature: record.signature as string,
    allowedImports: record.allowedImports as string[],
    complaint: (record.complaint as string).trim(),
    ...(typeof record.baseSource === 'string' ? { baseSource: record.baseSource } : {}),
    ...(history.length > 0 ? { history } : {}),
    ...(versions.length > 0 ? { versions } : {}),
    ...(image ? { image } : {}),
    ...(record.addImage === true ? { addImage: true } : {}),
    ...(referenceNotes ? { referenceNotes } : {}),
    ...(inspiration ? { inspiration } : {}),
  };
}

function parseInspiration(value: unknown): PromptInspiration | null | string {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return 'inspiration must be an object';
  const record = value as Record<string, unknown>;
  return toInspiration(record.appName, record.mobbinUrl);
}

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

function parseMobbinSearch(body: unknown): MobbinSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = typeof record.query === 'string' ? record.query.trim() : '';
  if (!query) return 'query must be a non-empty string';
  if (query.length > MAX_MOBBIN_QUERY_CHARS) {
    return `query is too long (max ${MAX_MOBBIN_QUERY_CHARS} characters)`;
  }
  const platform = MOBBIN_PLATFORMS.find((candidate) => candidate === record.platform);
  if (!platform) return 'platform must be ios or web';
  const limit = record.limit ?? DEFAULT_MOBBIN_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_MOBBIN_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_MOBBIN_LIMIT}`;
  }
  return { query, platform, limit };
}

function parseMobbinImage(body: unknown): { screenId: string } | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const { screenId } = body as Record<string, unknown>;
  if (typeof screenId !== 'string' || !screenId || screenId.length > MAX_MOBBIN_SCREEN_ID_CHARS) {
    return `screenId must be a string of 1 to ${MAX_MOBBIN_SCREEN_ID_CHARS} characters`;
  }
  return { screenId };
}

function optionalText(record: Record<string, unknown>, key: string, max: number): string | undefined | { error: string } {
  const value = record[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return { error: `${key} must be a string` };
  const text = value.trim();
  if (text.length > max) return { error: `${key} is too long (max ${max} characters)` };
  return text || undefined;
}

function parseOpenUiSearch(body: unknown): OpenUiSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = optionalText(record, 'query', MAX_OPENUI_QUERY_CHARS);
  if (typeof query === 'object') return query.error;
  const category = optionalText(record, 'category', MAX_OPENUI_CATEGORY_CHARS);
  if (typeof category === 'object') return category.error;
  const limit = record.limit ?? DEFAULT_OPENUI_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_OPENUI_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_OPENUI_LIMIT}`;
  }
  return { ...(query ? { query } : {}), ...(category ? { category } : {}), limit };
}

function parseReusablesSearch(body: unknown): ReusablesSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = optionalText(record, 'query', MAX_REUSABLES_QUERY_CHARS);
  if (typeof query === 'object') return query.error;
  const kind = REUSABLES_KINDS.find((candidate) => candidate === record.kind);
  if (record.kind !== undefined && !kind) return 'kind must be component or block';
  const limit = record.limit ?? DEFAULT_REUSABLES_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_REUSABLES_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_REUSABLES_LIMIT}`;
  }
  return { ...(query ? { query } : {}), ...(kind ? { kind } : {}), limit };
}

function parseLuceSearch(body: unknown): LuceSearchInput | string {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return 'body must be a JSON object';
  const record = body as Record<string, unknown>;
  const query = optionalText(record, 'query', MAX_LUCE_QUERY_CHARS);
  if (typeof query === 'object') return query.error;
  const limit = record.limit ?? DEFAULT_LUCE_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LUCE_LIMIT) {
    return `limit must be an integer from 1 to ${MAX_LUCE_LIMIT}`;
  }
  return { ...(query ? { query } : {}), limit };
}

// Messages come from MobbinError, which never carries tokens or signed image URLs.
function sendMobbinError(res: ServerResponse, error: MobbinError): void {
  switch (error.code) {
    case 'not-connected':
      sendJson(res, 503, { error: MOBBIN_NOT_CONNECTED });
      return;
    case 'rate-limited':
      res.setHeader(
        'retry-after',
        String(Math.ceil(error.retryAfterSeconds ?? DEFAULT_MOBBIN_RETRY_AFTER_SECONDS)),
      );
      sendJson(res, 429, { error: MOBBIN_RATE_LIMITED });
      return;
    case 'auth':
    case 'failed':
      sendJson(res, 502, { error: error.message });
      return;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      error.code satisfies never;
      sendJson(res, 502, { error: error.message });
  }
}

function openUiErrorStatus(code: OpenUiErrorCode): number {
  switch (code) {
    case 'network':
    case 'invalid':
      return 502;
    case 'timeout':
      return 504;
    case 'not-found':
      return 404;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      code satisfies never;
      return 502;
  }
}

// An unknown snippet id is a bad request to /insert, not a missing route.
function openUiInsertFailure(error: OpenUiError): { status: number; error: string } {
  if (error.code === 'not-found') return { status: 400, error: 'unknown Open UI snippet' };
  return { status: openUiErrorStatus(error.code), error: error.message };
}

function reusablesErrorStatus(code: ReusablesErrorCode): number {
  switch (code) {
    case 'network':
    case 'invalid':
      return 502;
    case 'timeout':
      return 504;
    case 'not-found':
      return 404;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      code satisfies never;
      return 502;
  }
}

// An unknown component name is a bad request to /insert, not a missing route.
function reusablesInsertFailure(error: ReusablesError): { status: number; error: string } {
  if (error.code === 'not-found') return { status: 400, error: 'unknown React Native Reusables component' };
  return { status: reusablesErrorStatus(error.code), error: error.message };
}

function luceErrorStatus(code: LuceErrorCode): number {
  switch (code) {
    case 'network':
    case 'invalid':
      return 502;
    case 'timeout':
      return 504;
    case 'not-found':
      return 404;
    default:
      // A code added without a mapping fails to compile here, and still gets an answer at runtime.
      code satisfies never;
      return 502;
  }
}

// An unknown slug is a bad request to /insert, not a missing route.
function luceInsertFailure(error: LuceError): { status: number; error: string } {
  if (error.code === 'not-found') return { status: 400, error: 'unknown Luce component' };
  return { status: luceErrorStatus(error.code), error: error.message };
}

function parseHistory(value: unknown): NonNullable<RedesignRequest['history']> | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return 'history must be an array';
  if (value.length > MAX_HISTORY_ENTRIES) {
    return `history is too long (max ${MAX_HISTORY_ENTRIES} entries)`;
  }
  const entries: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return 'history entries must be objects';
    const record = entry as Record<string, unknown>;
    if (record.role !== 'user' && record.role !== 'assistant') return 'history role must be user or assistant';
    if (typeof record.text !== 'string') return 'history text must be a string';
    if (record.text.length > MAX_HISTORY_TEXT_CHARS) {
      return `history text is too long (max ${MAX_HISTORY_TEXT_CHARS} characters)`;
    }
    entries.push({ role: record.role, text: record.text });
  }
  return entries;
}

function parseVersions(value: unknown): NonNullable<RedesignRequest['versions']> | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return 'versions must be an array';
  if (value.length > MAX_VERSIONS) return `versions is too long (max ${MAX_VERSIONS})`;
  const entries: Array<{ direction: string; source: string }> = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) return 'versions entries must be objects';
    const record = entry as Record<string, unknown>;
    if (typeof record.direction !== 'string' || typeof record.source !== 'string') {
      return 'versions need direction and source strings';
    }
    if (record.direction.length > MAX_NAME_CHARS) return 'version direction is too long';
    if (record.source.length > MAX_SOURCE_CHARS) return `version source is too long (max ${MAX_SOURCE_CHARS} characters)`;
    entries.push({ direction: record.direction, source: record.source });
  }
  return entries;
}

function parseImage(value: unknown): NexusImage | null | string {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') return 'image must be an object';
  const record = value as Record<string, unknown>;
  if (typeof record.base64 !== 'string' || !record.base64) return 'image base64 must be a string';
  if (typeof record.mimeType !== 'string' || !ALLOWED_IMAGE_TYPES.has(record.mimeType)) {
    return `image type must be one of ${Array.from(ALLOWED_IMAGE_TYPES).join(', ')}`;
  }
  if (record.base64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8) {
    return 'image too large (max 4 MB after downscaling)';
  }
  if (Buffer.byteLength(record.base64, 'base64') > MAX_IMAGE_BYTES) {
    return 'image too large (max 4 MB after downscaling)';
  }
  return { base64: record.base64, mimeType: record.mimeType };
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

function parseScreenRequest(body: unknown): ScreenRequest | string {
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
  return {
    prompt,
    route: record.route,
    ...(image ? { image } : {}),
    ...(referenceNotes ? { referenceNotes } : {}),
    ...(inspiration ? { inspiration } : {}),
    ...(record.link === false ? { link: false } : {}),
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

const NOT_EXPO_ROUTER =
  'New screen needs an Expo Router app (app/_layout.tsx or src/app/_layout.tsx) or a React Navigation root layout that renders a navigator such as <Stack.Navigator>. This project has neither, so no screen was generated.';

export function createSwipeServer(options: SwipeServerOptions): Server {
  const { root } = options;
  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
  const poolStatus = options.poolStatus ?? (() => ({ warm: 0, total: 0 }));
  const ask: AskFn = options.ask ?? ((prompt) => askNexus(prompt, { cwd: root }));
  const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
  const transcribe =
    options.transcribe ??
    ((audio: Buffer, format: AudioFormat) => transcribeAudio({ audio, format, log }));
  const screenshot =
    options.screenshot ?? ((url: string) => screenshotUrl({ url, log }));
  const figma =
    options.figma ??
    ((link: FigmaLink) => fetchFigmaFrame({ link, token: options.figmaToken, log }));
  let tokenModelPromise: Promise<TokenModel> | null = null;
  const loadTokenModel = (): Promise<TokenModel> => {
    if (!tokenModelPromise) {
      if (options.tokens) {
        tokenModelPromise = Promise.resolve(options.tokens);
      } else {
        tokenModelPromise = discoverTokens({ root, tokensPath: options.tokensPath }).then((model) => {
          log(`[swipe] tokens: source=${model.source ?? 'none'} tokens=${model.tokens.length} skipped=${model.skipped}`);
          return model;
        });
      }
    }
    return tokenModelPromise;
  };
  const tokenContextFor = async (relativeFile: string): Promise<TokenContext | null> => {
    const model = await loadTokenModel();
    if (model.tokens.length === 0) return null;
    return buildTokenContext(model, relativeFile, root);
  };
  const jobs = new Map<string, JobEntry>();
  const pullRequest = options.pullRequest;
  const openUi = options.openUi ?? createOpenUiService();
  const reusables = options.reusables ?? createReusablesService();
  const luce = options.luce ?? createLuceService();
  const deviceByRequest = new WeakMap<IncomingMessage, string>();
  const deviceFor = (req: IncomingMessage): string | undefined => deviceByRequest.get(req);
  type PrCheck = { ok: true } | { ok: false; error: string };
  const checkPrClean = async (relativeFiles: string[]): Promise<PrCheck | null> => {
    if (!pullRequest) return null;
    try {
      const check = await pullRequest.checkClean(relativeFiles);
      if (check.clean) return { ok: true };
      return {
        ok: false,
        error: `Skipped the pull request commit because ${check.file} already had uncommitted changes.`,
      };
    } catch (error) {
      const detail = String((error as Error).message ?? error).replace(/\s+/g, ' ').trim().slice(0, 120);
      return {
        ok: false,
        error: `Could not check for uncommitted changes before the pull request commit${detail ? `: ${detail}` : ''}.`,
      };
    }
  };
  const recordPr = async (
    check: PrCheck | null,
    input: Parameters<PullRequestManager['recordKeep']>[0],
  ): Promise<PullRequestOutcome | undefined> => {
    if (!pullRequest || !check) return undefined;
    if (!check.ok) return { ok: false, error: check.error };
    try {
      return await pullRequest.recordKeep(input);
    } catch (error) {
      const detail = String((error as Error).message ?? error).replace(/\s+/g, ' ').trim().slice(0, 120);
      return {
        ok: false,
        error: `Could not update the pull request: ${detail || 'unexpected error'}.`,
      };
    }
  };

  const handleRedesign = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const request = parseRequest(body);
    if (typeof request === 'string') {
      sendJson(res, 400, { error: request });
      return;
    }
    const target = await resolveInsideRoot(root, request.relativeFile);
    if (!target) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
      return;
    }
    const jobId = randomUUID();
    let effectiveRequest = request;
    if (request.addImage && request.image) {
      const assetName = `swipe-image-${jobId.slice(0, 8)}.jpg`;
      const assetPath = resolve(root, 'assets', assetName);
      let requirePath = relative(dirname(target), assetPath).split(sep).join('/');
      if (!requirePath.startsWith('.')) requirePath = `./${requirePath}`;
      effectiveRequest = {
        ...request,
        allowedImports: [...request.allowedImports, requirePath],
        asset: { relativePath: `assets/${assetName}`, requirePath },
      };
    }
    const tokenContext = await tokenContextFor(request.relativeFile);
    jobs.set(jobId, {
      kind: 'component',
      job: startRedesignJob({
        source,
        request: effectiveRequest,
        ask,
        ...(tokenContext ? { tokens: tokenContext } : {}),
        onDrop: (reason) => log(`[swipe] redesign candidate dropped: ${reason}`),
      }),
      request: effectiveRequest,
      target,
      source,
    });
    sendJson(res, 200, { jobId });
  };

  const handleInsert = async (req: IncomingMessage, res: ServerResponse) => {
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
        jobRequest = applyOpenUiReference(request, await openUi.reference(openUiId));
      } catch (error) {
        if (!(error instanceof OpenUiError)) throw error;
        const failure = openUiInsertFailure(error);
        sendJson(res, failure.status, { error: failure.error });
        return;
      }
    }
    if (reusablesName) {
      try {
        jobRequest = applyReusablesReference(request, await reusables.reference(reusablesName));
      } catch (error) {
        if (!(error instanceof ReusablesError)) throw error;
        const failure = reusablesInsertFailure(error);
        sendJson(res, failure.status, { error: failure.error });
        return;
      }
    }
    if (luceSlug) {
      try {
        jobRequest = applyLuceReference(request, await luce.reference(luceSlug));
      } catch (error) {
        if (!(error instanceof LuceError)) throw error;
        const failure = luceInsertFailure(error);
        sendJson(res, failure.status, { error: failure.error });
        return;
      }
    }
    const tokenContext = await tokenContextFor(request.componentFile);
    const jobId = randomUUID();
    jobs.set(jobId, {
      kind: 'insert',
      job: startInsertJob({
        parentSource,
        request: jobRequest,
        ask,
        ...(tokenContext ? { tokens: tokenContext } : {}),
        onDrop: (reason) => log(`[swipe] insert candidate dropped: ${reason}`),
      }),
      request: jobRequest,
      parentTarget,
      parentSource,
      componentTarget,
    });
    sendJson(res, 200, { jobId });
  };

  const handleInsertKeep = async (
    req: IncomingMessage,
    res: ServerResponse,
    entry: InsertJobEntry,
    versionIndex: number,
  ) => {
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
    const prClean = await checkPrClean(files);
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
    const pr = await recordPr(prClean, {
      kind: 'component',
      component: entry.request.name,
      request: `Add ${entry.request.componentName}: ${entry.request.complaint}`,
      style: version.direction,
      files: [
        { relativeFile: parentFile, content: parentContent },
        { relativeFile: addedFile, content: componentContent },
      ],
      ...(deviceFor(req) ? { device: deviceFor(req) } : {}),
    });
    sendJson(res, 200, { file: parentFile, files, diff, ...(pr ? { pullRequest: pr } : {}) });
  };

  const handleScreen = async (req: IncomingMessage, res: ServerResponse) => {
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
    const request: ScreenJobRequest = {
      ...parsed,
      relativeFile,
      componentName,
      allowedImports: screenAllowedImports(layoutSource),
    };
    const jobId = randomUUID();
    jobs.set(jobId, {
      kind: 'screen',
      job: startScreenJob({
        appName: await readAppName(root),
        layoutSource,
        request,
        target: screenTarget,
        ask,
        onDrop: (reason) => log(`[swipe] screen candidate dropped: ${reason}`),
      }),
      request,
      screenTarget,
      target,
      homeFile,
      homeTarget: await resolveInsideRoot(root, homeFile),
    });
    sendJson(res, 200, { jobId });
  };

  // The link (or React Navigation registration) is planned from the file as it
  // is now, so edits made to it while the versions were generating are kept
  // rather than refused.
  const planScreenHomeLink = async (
    entry: ScreenJobEntry,
  ): Promise<{ outcome: HomeLinkOutcome; content?: string }> => {
    const { homeFile, homeTarget } = entry;
    const skip = (reason: string) => ({ outcome: { file: homeFile, ok: false as const, reason } });
    if (!homeTarget) return skip(`${homeFile} must be inside the project root`);
    const navigation = entry.screenTarget.kind === 'react-navigation';
    let homeSource: string;
    try {
      homeSource = await readFile(homeTarget, 'utf8');
    } catch {
      return skip(navigation ? `${homeFile} could not be read` : `no ${homeFile} home route`);
    }
    const plan = navigation
      ? planNavigationRegistration({
          layoutFile: homeFile,
          layoutSource: homeSource,
          screenName: entry.request.componentName,
          route: entry.request.route,
        })
      : planHomeLink({ homeFile, homeSource, route: entry.request.route });
    if (!plan.ok) return skip(plan.reason);
    return { outcome: { file: homeFile, ok: true }, content: withTrailingNewline(plan.source) };
  };

  const handleScreenKeep = async (
    req: IncomingMessage,
    res: ServerResponse,
    entry: ScreenJobEntry,
    versionIndex: number,
  ) => {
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
    const home = entry.request.link === false ? null : await planScreenHomeLink(entry);
    const homeContent = home?.content;
    const written: Array<{ relativeFile: string; content: string }> = [{ relativeFile, content }];
    if (homeContent !== undefined) written.push({ relativeFile: entry.homeFile, content: homeContent });
    const files = written.map((file) => file.relativeFile);
    const prClean = await checkPrClean(files);
    const created =
      homeContent !== undefined && entry.homeTarget
        ? await keepInsertFiles({
            componentTarget: entry.target,
            componentContent: content,
            parentTarget: entry.homeTarget,
            parentContent: homeContent,
          })
        : await createNewFile(entry.target, content);
    if (!created.ok) {
      if (created.conflict) sendJson(res, 409, { error: `${relativeFile} already exists` });
      else sendJson(res, 500, { error: `writing ${files.join(' and ')} failed: ${created.error}` });
      return;
    }
    const diff = await gitDiff(root, files);
    if (diff) console.log(diff);
    const pr = await recordPr(prClean, {
      kind: 'app',
      component: entry.request.componentName,
      request: `New screen /${entry.request.route}: ${entry.request.prompt}`,
      style: version.direction,
      files: written,
      ...(deviceFor(req) ? { device: deviceFor(req) } : {}),
    });
    sendJson(res, 200, {
      file: relativeFile,
      files,
      diff,
      ...(home ? { link: home.outcome } : {}),
      ...(pr ? { pullRequest: pr } : {}),
    });
  };

  const handleKeep = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const parsed = parseKeepRequest(body);
    if (typeof parsed === 'string') {
      sendJson(res, 400, { error: parsed });
      return;
    }
    const entry = jobs.get(parsed.jobId);
    if (!entry) {
      sendJson(res, 404, { error: 'unknown job' });
      return;
    }
    const version = entry.job.snapshot().versions[parsed.versionIndex] as
      | (typeof entry.job.snapshot extends () => infer Snapshot
          ? Snapshot extends { versions: Array<infer Version> }
            ? Version
            : never
          : never)
      | undefined;
    if (!version) {
      sendJson(res, 400, { error: `unknown version index: ${parsed.versionIndex}` });
      return;
    }
    if (entry.kind === 'insert') {
      await handleInsertKeep(req, res, entry, parsed.versionIndex);
      return;
    }
    if (entry.kind === 'screen') {
      await handleScreenKeep(req, res, entry, parsed.versionIndex);
      return;
    }
    if (entry.kind === 'component') {
      const safeTarget = await resolveInsideRoot(root, entry.request.relativeFile);
      if (!safeTarget || safeTarget !== entry.target) {
        sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
        return;
      }
      const current = await readFile(entry.target, 'utf8');
      if (current !== entry.source) {
        sendJson(res, 409, {
          error: `${entry.request.relativeFile} changed since the versions were made`,
        });
        return;
      }
      const assetBytes =
        entry.request.asset && entry.request.image
          ? Buffer.from(entry.request.image.base64, 'base64')
          : null;
      const prClean = await checkPrClean([
        entry.request.relativeFile,
        ...(entry.request.asset && assetBytes ? [entry.request.asset.relativePath] : []),
      ]);
      const content = version.source.endsWith('\n') ? version.source : `${version.source}\n`;
      let asset: string | undefined;
      let assetTarget: string | undefined;
      if (entry.request.asset && assetBytes) {
        assetTarget = resolve(root, entry.request.asset.relativePath);
        await mkdir(dirname(assetTarget), { recursive: true });
        await writeFileAtomic(assetTarget, assetBytes);
        asset = entry.request.asset.relativePath;
      }
      try {
        await writeFileAtomic(entry.target, content);
      } catch (error) {
        if (assetTarget) await unlink(assetTarget).catch(() => {});
        sendJson(res, 500, { error: `writing ${entry.request.relativeFile} failed: ${(error as Error).message}` });
        return;
      }
      const diff = await gitDiff(root, entry.request.relativeFile);
      if (diff) console.log(diff);
      const keepTokens = await tokenContextFor(entry.request.relativeFile);
      const tokenUsage = keepTokens ? countTokenUsage(version.source, keepTokens) : undefined;
      const pr = await recordPr(prClean, {
        kind: 'component',
        component: entry.request.name,
        request: entry.request.complaint,
        style: version.direction,
        files: [
          { relativeFile: entry.request.relativeFile, content },
          ...(asset && assetBytes ? [{ relativeFile: asset, content: assetBytes }] : []),
        ],
        ...(tokenUsage ? { tokenUsage } : {}),
        ...(deviceFor(req) ? { device: deviceFor(req) } : {}),
      });
      sendJson(res, 200, {
        file: entry.request.relativeFile,
        diff,
        ...(asset ? { asset } : {}),
        ...(tokenUsage ? { tokenUsage } : {}),
        ...(pr ? { pullRequest: pr } : {}),
      });
      return;
    }
    const versionFiles = (version as { files?: CandidateFileBase[] }).files;
    const files: CandidateFileBase[] =
      versionFiles && versionFiles.length > 0
        ? versionFiles
        : [{ relativeFile: entry.mainFile, source: version.source, baseSource: entry.source }];
    const targets: Array<{ relativeFile: string; source: string; baseSource: string | null; target: string }> = [];
    for (const file of files) {
      const target = await resolveInsideRoot(root, file.relativeFile);
      if (!target) {
        sendJson(res, 400, { error: `candidate file must be inside the project root: ${file.relativeFile}` });
        return;
      }
      targets.push({ ...file, target });
    }
    for (const file of targets) {
      let current: string | null = null;
      try {
        current = await readFile(file.target, 'utf8');
      } catch {
        current = null;
      }
      if (current !== file.baseSource) {
        sendJson(res, 409, {
          error: `${file.relativeFile} changed since the versions were made`,
        });
        return;
      }
    }
    const prClean = await checkPrClean(targets.map((file) => file.relativeFile));
    const temps: string[] = [];
    try {
      for (const file of targets) {
        const content = file.source.endsWith('\n') ? file.source : `${file.source}\n`;
        const temp = `${file.target}.swipe-tmp-${randomUUID()}`;
        await writeFile(temp, content, 'utf8');
        temps.push(temp);
      }
    } catch (error) {
      await Promise.all(temps.map((temp) => unlink(temp).catch(() => {})));
      sendJson(res, 500, { error: `writing files failed: ${(error as Error).message}` });
      return;
    }
    const written: typeof targets = [];
    try {
      for (let index = 0; index < targets.length; index += 1) {
        await rename(temps[index], targets[index].target);
        written.push(targets[index]);
      }
    } catch (error) {
      for (const file of written) {
        if (file.baseSource === null) await unlink(file.target).catch(() => {});
        else await writeFile(file.target, file.baseSource, 'utf8').catch(() => {});
      }
      await Promise.all(temps.map((temp) => unlink(temp).catch(() => {})));
      sendJson(res, 500, { error: `writing files failed: ${(error as Error).message}` });
      return;
    }
    const relativeFiles = targets.map((file) => file.relativeFile);
    const diff = await gitDiff(root, relativeFiles);
    if (diff) console.log(diff);
    const pr = await recordPr(prClean, {
      kind: 'app',
      component: entry.name,
      request: entry.request,
      style: version.direction,
      files: targets.map((file) => ({
        relativeFile: file.relativeFile,
        content: file.source.endsWith('\n') ? file.source : `${file.source}\n`,
      })),
      ...(deviceFor(req) ? { device: deviceFor(req) } : {}),
    });
    sendJson(res, 200, {
      file: relativeFiles[0],
      files: relativeFiles,
      diff,
      ...(pr ? { pullRequest: pr } : {}),
    });
  };

  const handleAppInspect = async (req: IncomingMessage, res: ServerResponse) => {
    if (!(await readJsonRequest(req, res)).ok) return;
    const files = await inspectAppFiles(root);
    sendJson(res, 200, {
      theme: files.theme ? { relativeFile: files.theme.relativeFile } : null,
      layout: files.layout ? { relativeFile: files.layout.relativeFile, name: files.layout.name } : null,
    });
  };

  const handleAppTheme = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const parsed = parseAppThemeRequest(body);
    if (typeof parsed === 'string') {
      sendJson(res, 400, { error: parsed });
      return;
    }
    const target = await resolveInsideRoot(root, parsed.relativeFile);
    if (!target) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${parsed.relativeFile}` });
      return;
    }
    const job = startAppJob({
      name: 'theme',
      directions: THEME_DIRECTIONS,
      ask,
      buildPrompt: (direction) =>
        buildThemePrompt({ source, direction, filename: parsed.relativeFile }),
      validate: async (reply): Promise<CandidateValidation> => {
        const fail = (reason: string): CandidateValidation => {
          console.log(`[swipe] app candidate dropped: ${reason}`);
          return { ok: false, reason };
        };
        const files = parseCandidateFiles(reply, parsed.relativeFile);
        if (typeof files === 'string') return fail(files);
        for (const file of files) {
          if (!(await resolveInsideRoot(root, file.relativeFile))) {
            return fail(`file must be inside the project root: ${file.relativeFile}`);
          }
        }
        const main = files.find((file) => file.relativeFile === parsed.relativeFile);
        if (!main) return fail(`reply must include ${parsed.relativeFile}`);
        const extraFiles = files
          .filter((file) => file.relativeFile !== parsed.relativeFile)
          .map((file) => file.relativeFile);
        const check = validateThemeCode({
          code: main.source,
          originalSource: source,
          filename: parsed.relativeFile,
          extraFiles,
        });
        if (!check.ok) return fail(check.reason);
        for (const file of files) {
          if (file.relativeFile === parsed.relativeFile) continue;
          const extra = validateExtraFileCode({
            code: file.source,
            filename: file.relativeFile,
            extraFiles,
            allowedPackages: ['react', 'react-native'],
            installed: [],
          });
          if (!extra.ok) return fail(`${file.relativeFile}: ${extra.reason}`);
        }
        return { ok: true, code: check.compiled, source: main.source, files: await captureBaseSources(root, files) };
      },
    });
    const jobId = randomUUID();
    jobs.set(jobId, {
      kind: 'app',
      job,
      mainFile: parsed.relativeFile,
      target,
      source,
      name: 'theme',
      request: 'Whole-app theme',
    });
    sendJson(res, 200, { jobId });
  };

  const handleAppNavigation = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const parsed = parseAppNavigationRequest(body);
    if (typeof parsed === 'string') {
      sendJson(res, 400, { error: parsed });
      return;
    }
    const target = await resolveInsideRoot(root, parsed.relativeFile);
    if (!target) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${parsed.relativeFile}` });
      return;
    }
    const installed = await readInstalledPackages(root);
    const job = startAppJob({
      name: parsed.name,
      directions: NAVIGATION_DIRECTIONS,
      ask,
      buildPrompt: (direction) =>
        buildNavigationPrompt({
          name: parsed.name,
          source,
          direction,
          filename: parsed.relativeFile,
          allowedImports: parsed.allowedImports,
          installed,
        }),
      validate: async (reply): Promise<CandidateValidation> => {
        const fail = (reason: string): CandidateValidation => {
          console.log(`[swipe] app candidate dropped: ${reason}`);
          return { ok: false, reason };
        };
        const files = parseCandidateFiles(reply, parsed.relativeFile);
        if (typeof files === 'string') return fail(files);
        for (const file of files) {
          if (!(await resolveInsideRoot(root, file.relativeFile))) {
            return fail(`file must be inside the project root: ${file.relativeFile}`);
          }
        }
        const main = files.find((file) => file.relativeFile === parsed.relativeFile);
        if (!main) return fail(`reply must include ${parsed.relativeFile}`);
        const extraFiles = files
          .filter((file) => file.relativeFile !== parsed.relativeFile)
          .map((file) => file.relativeFile);
        const check = validateLayoutCode({
          code: main.source,
          name: parsed.name,
          allowedImports: parsed.allowedImports,
          installed,
          filename: parsed.relativeFile,
          extraFiles,
          originalSource: source,
        });
        if (!check.ok) return fail(check.reason);
        for (const file of files) {
          if (file.relativeFile === parsed.relativeFile) continue;
          const extra = validateLayoutCode({
            code: file.source,
            name: parsed.name,
            allowedImports: parsed.allowedImports,
            installed,
            filename: file.relativeFile,
            extraFiles,
            requireComponent: false,
          });
          if (!extra.ok) return fail(`${file.relativeFile}: ${extra.reason}`);
        }
        return { ok: true, code: check.compiled, source: main.source, files: await captureBaseSources(root, files) };
      },
    });
    const jobId = randomUUID();
    jobs.set(jobId, {
      kind: 'app',
      job,
      mainFile: parsed.relativeFile,
      target,
      source,
      name: parsed.name,
      request: 'Whole-app navigation',
    });
    sendJson(res, 200, { jobId });
  };

  const handleAdjustInspect = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const parsed = parseAdjustInspect(body);
    if (typeof parsed === 'string') {
      sendJson(res, 400, { error: parsed });
      return;
    }
    const target = await resolveInsideRoot(root, parsed.relativeFile);
    if (!target) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${parsed.relativeFile}` });
      return;
    }
    const inspectTokens = await tokenContextFor(parsed.relativeFile);
    sendJson(res, 200, {
      model: analyzeComponent(source, parsed.name, inspectTokens ?? undefined),
    });
  };

  const handleAdjustPreview = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const request = parseAdjustRequest(body);
    if (typeof request === 'string') {
      sendJson(res, 400, { error: request });
      return;
    }
    const target = await resolveInsideRoot(root, request.relativeFile);
    if (!target) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
      return;
    }
    const previewTokens = await tokenContextFor(request.relativeFile);
    const previewAllowed = previewTokens
      ? [...request.allowedImports, previewTokens.importPath]
      : request.allowedImports;
    const result = applyChanges(source, request.name, request.changes, previewTokens ?? undefined);
    if (result.applied.length === 0) {
      sendJson(res, 200, {
        ok: false,
        baseSource: source,
        source,
        code: null,
        applied: result.applied,
        unsupported: result.unsupported,
      });
      return;
    }
    const check = validateVersion({
      code: result.source,
      name: request.name,
      allowedImports: previewAllowed,
      expectedSignature: request.signature,
      filename: request.relativeFile,
      originalSource: source,
      ...(previewTokens ? { tokenContext: previewTokens } : {}),
    });
    if (!check.ok) {
      sendJson(res, 422, { error: `edit failed checks: ${check.reason}` });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      baseSource: source,
      source: result.source,
      code: check.compiled,
      applied: result.applied,
      unsupported: result.unsupported,
      ...(previewTokens
        ? { tokenModule: { source: previewTokens.importPath, module: previewTokens.module } }
        : {}),
    });
  };

  const handleDelete = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const record = (body ?? {}) as { relativeFile?: unknown; name?: unknown };
    if (typeof record.relativeFile !== 'string' || typeof record.name !== 'string') {
      sendJson(res, 400, { error: 'relativeFile and name are required' });
      return;
    }
    if (!(await resolveInsideRoot(root, record.relativeFile))) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    const usageFile = await findUsageFile(root, record.relativeFile, record.name);
    if (!usageFile) {
      sendJson(res, 422, { error: `No parent file renders <${record.name}>.` });
      return;
    }
    const target = await resolveInsideRoot(root, usageFile);
    if (!target) {
      sendJson(res, 400, { error: 'usage file must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${usageFile}` });
      return;
    }
    const result = removeComponentUsages(source, record.name);
    if (!result.ok) {
      sendJson(res, 422, { error: result.reason });
      return;
    }
    const prClean = await checkPrClean([usageFile]);
    const content = result.source.endsWith('\n') ? result.source : `${result.source}\n`;
    try {
      await writeFileAtomic(target, content);
    } catch (error) {
      sendJson(res, 500, { error: `writing ${usageFile} failed: ${(error as Error).message}` });
      return;
    }
    const diff = await gitDiff(root, usageFile);
    if (diff) console.log(diff);
    const pr = await recordPr(prClean, {
      kind: 'delete',
      component: record.name,
      request: 'Delete component usages',
      style: 'Delete',
      files: [{ relativeFile: usageFile, content }],
      ...(deviceFor(req) ? { device: deviceFor(req) } : {}),
    });
    sendJson(res, 200, { file: usageFile, diff, ...(pr ? { pullRequest: pr } : {}) });
  };

  const handleAdjustKeep = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    const request = parseAdjustRequest(body);
    if (typeof request === 'string') {
      sendJson(res, 400, { error: request });
      return;
    }
    const target = await resolveInsideRoot(root, request.relativeFile);
    if (!target) {
      sendJson(res, 400, { error: 'relativeFile must be inside the project root' });
      return;
    }
    let source: string;
    try {
      source = await readFile(target, 'utf8');
    } catch {
      sendJson(res, 404, { error: `source file not found: ${request.relativeFile}` });
      return;
    }
    if (request.baseSource !== undefined && source !== request.baseSource) {
      sendJson(res, 409, { error: `${request.relativeFile} changed since the preview` });
      return;
    }
    const keepTokens = await tokenContextFor(request.relativeFile);
    const keepAllowed = keepTokens
      ? [...request.allowedImports, keepTokens.importPath]
      : request.allowedImports;
    const deterministic = applyChanges(source, request.name, request.changes, keepTokens ?? undefined);
    let finalSource = deterministic.source;
    let method: 'ast' | 'nexus' = 'ast';
    if (deterministic.unsupported.length > 0) {
      method = 'nexus';
      const prompt = buildAdjustPrompt({
        name: request.name,
        source: finalSource,
        changes: deterministic.unsupported.map((entry) => entry.change),
        signature: request.signature,
        allowedImports: keepAllowed,
        ...(keepTokens ? { tokenExpressions: keepTokens.expressions } : {}),
      });
      let reply: string;
      try {
        reply = await ask(prompt, 'adjust');
      } catch (error) {
        sendJson(res, 502, { error: `The model request failed: ${(error as Error).message}` });
        return;
      }
      const code = extractCode(reply);
      const check = validateVersion({
        code,
        name: request.name,
        allowedImports: keepAllowed,
        expectedSignature: request.signature,
        filename: request.relativeFile,
        originalSource: source,
        ...(keepTokens ? { tokenContext: keepTokens } : {}),
      });
      if (!check.ok) {
        sendJson(res, 422, { error: `The model's edit failed checks: ${check.reason}` });
        return;
      }
      finalSource = check.source;
    } else {
      const check = validateVersion({
        code: finalSource,
        name: request.name,
        allowedImports: keepAllowed,
        expectedSignature: request.signature,
        filename: request.relativeFile,
        originalSource: source,
        ...(keepTokens ? { tokenContext: keepTokens } : {}),
      });
      if (!check.ok) {
        sendJson(res, 422, { error: `edit failed checks: ${check.reason}` });
        return;
      }
      finalSource = check.source;
    }
    const prClean = await checkPrClean([request.relativeFile]);
    const content = finalSource.endsWith('\n') ? finalSource : `${finalSource}\n`;
    try {
      await writeFileAtomic(target, content);
    } catch (error) {
      sendJson(res, 500, { error: `writing ${request.relativeFile} failed: ${(error as Error).message}` });
      return;
    }
    const diff = await gitDiff(root, request.relativeFile);
    if (diff) console.log(diff);
    const tokenUsage = keepTokens ? countTokenUsage(finalSource, keepTokens) : undefined;
    const pr = await recordPr(prClean, {
      kind: 'adjust',
      component: request.name,
      request: `Style edit: ${request.changes.map((change) => describeChange(change)).join('; ')}`,
      style: 'Style',
      files: [{ relativeFile: request.relativeFile, content }],
      ...(tokenUsage ? { tokenUsage } : {}),
      ...(deviceFor(req) ? { device: deviceFor(req) } : {}),
    });
    sendJson(res, 200, {
      file: request.relativeFile,
      diff,
      method,
      ...(tokenUsage ? { tokenUsage } : {}),
      ...(pr ? { pullRequest: pr } : {}),
    });
  };

  const handleTranscribe = async (req: IncomingMessage, res: ServerResponse) => {
    const contentType = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    const format = AUDIO_TYPES[contentType];
    if (!format) {
      sendJson(res, 400, {
        error: `audio content-type must be one of ${Object.keys(AUDIO_TYPES).join(', ')}`,
      });
      return;
    }
    let audio: Buffer;
    try {
      audio = await readRawBody(req, MAX_AUDIO_BYTES);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        sendJson(res, 413, { error: 'audio too large (max 10 MB)' });
        return;
      }
      throw error;
    }
    if (audio.length === 0) {
      sendJson(res, 400, { error: 'audio body is empty' });
      return;
    }
    try {
      const result = await transcribe(audio, format);
      sendJson(res, 200, result);
    } catch (error) {
      if (error instanceof TranscribeError) {
        const status =
          error.code === 'missing-cli' || error.code === 'missing-model'
            ? 503
            : error.code === 'timeout'
              ? 504
              : 500;
        sendJson(res, status, { error: error.message });
        return;
      }
      throw error;
    }
  };

  const handleScreenshot = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const body = read.body;
    if (typeof body !== 'object' || body === null) {
      sendJson(res, 400, { error: 'body must be a JSON object' });
      return;
    }
    const url = (body as Record<string, unknown>).url;
    if (typeof url !== 'string' || !url.trim()) {
      sendJson(res, 400, { error: 'url must be a string' });
      return;
    }
    const trimmedUrl = url.trim();
    const figmaLink = parseFigmaLink(trimmedUrl);
    if (figmaLink && !figmaLink.ok) {
      sendJson(res, 400, { error: figmaLink.message });
      return;
    }
    try {
      const result: LinkScreenshotResult | FigmaFrameResult = figmaLink
        ? await figma(figmaLink.link)
        : await screenshot(trimmedUrl);
      const notes = 'notes' in result && result.notes ? { notes: result.notes } : {};
      sendJson(res, 200, {
        image: {
          base64: result.base64,
          mimeType: result.mimeType,
          width: result.width,
          height: result.height,
        },
        url: result.url,
        durationMs: result.durationMs,
        ...notes,
      });
    } catch (error) {
      if (error instanceof FigmaError) {
        sendJson(res, figmaStatus(error.code), { error: error.message });
        return;
      }
      if (error instanceof LinkScreenshotError) {
        const status =
          error.code === 'invalid-url' || error.code === 'blocked-address'
            ? 400
            : error.code === 'missing-chrome'
              ? 503
              : error.code === 'timeout'
                ? 504
                : 502;
        sendJson(res, status, { error: error.message });
        return;
      }
      throw error;
    }
  };

  const mobbin = options.mobbin;

  const withMobbin = async (
    req: IncomingMessage,
    res: ServerResponse,
    run: (service: MobbinService, body: unknown) => Promise<void>,
  ) => {
    if (!mobbin) {
      req.resume();
      sendJson(res, 503, { error: MOBBIN_NOT_ENABLED });
      return;
    }
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    try {
      await run(mobbin, read.body);
    } catch (error) {
      if (error instanceof MobbinError) {
        sendMobbinError(res, error);
        return;
      }
      throw error;
    }
  };

  const handleMobbinSearch = (req: IncomingMessage, res: ServerResponse) =>
    withMobbin(req, res, async (service, body) => {
      const input = parseMobbinSearch(body);
      if (typeof input === 'string') {
        sendJson(res, 400, { error: input });
        return;
      }
      const screens = await service.search(input);
      sendJson(res, 200, { screens });
    });

  const handleMobbinImage = (req: IncomingMessage, res: ServerResponse) =>
    withMobbin(req, res, async (service, body) => {
      const input = parseMobbinImage(body);
      if (typeof input === 'string') {
        sendJson(res, 400, { error: input });
        return;
      }
      const result = await service.image(input.screenId);
      if (!result) {
        sendJson(res, 404, { error: 'unknown Mobbin screen' });
        return;
      }
      const { image, screen } = result;
      sendJson(res, 200, {
        image: { base64: image.base64, mimeType: image.mimeType, width: image.width, height: image.height },
        inspiration: { appName: screen.appName, mobbinUrl: screen.mobbinUrl },
        ...(screen.title ? { title: screen.title } : {}),
      });
    });

  const handleOpenUiSearch = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const input = parseOpenUiSearch(read.body);
    if (typeof input === 'string') {
      sendJson(res, 400, { error: input });
      return;
    }
    try {
      const entries = await openUi.search(input);
      sendJson(res, 200, { entries });
    } catch (error) {
      if (!(error instanceof OpenUiError)) throw error;
      sendJson(res, openUiErrorStatus(error.code), { error: error.message });
    }
  };

  const handleReusablesSearch = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const input = parseReusablesSearch(read.body);
    if (typeof input === 'string') {
      sendJson(res, 400, { error: input });
      return;
    }
    try {
      const entries = await reusables.search(input);
      sendJson(res, 200, { entries });
    } catch (error) {
      if (!(error instanceof ReusablesError)) throw error;
      sendJson(res, reusablesErrorStatus(error.code), { error: error.message });
    }
  };

  const handleLuceSearch = async (req: IncomingMessage, res: ServerResponse) => {
    const read = await readJsonRequest(req, res);
    if (!read.ok) return;
    const input = parseLuceSearch(read.body);
    if (typeof input === 'string') {
      sendJson(res, 400, { error: input });
      return;
    }
    try {
      const entries = await luce.search(input);
      sendJson(res, 200, { entries });
    } catch (error) {
      if (!(error instanceof LuceError)) throw error;
      sendJson(res, luceErrorStatus(error.code), { error: error.message });
    }
  };

  const handleJob = async (jobId: string, since: number, res: ServerResponse) => {
    const entry = jobs.get(jobId);
    if (!entry) {
      sendJson(res, 404, { error: 'unknown job' });
      return;
    }
    const snapshot = await entry.job.waitForVersions(since, pollTimeoutMs);
    sendJson(res, 200, { ...snapshot, versions: snapshot.versions.slice(since) });
  };

  const authLimiter = options.authLimiter ?? new RateLimiter();
  const pairLimiter = options.pairLimiter ?? new RateLimiter();
  const token = options.token;

  return createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method === 'GET' && url.pathname === '/healthz') {
          sendJson(res, 200, { ok: true });
          return;
        }
        const address = clientAddress(req.headers, req.socket.remoteAddress, {
          trustProxy: options.remote === true,
        });
        const pairingEnabled = options.devices !== undefined || (options.pairing !== undefined && token !== undefined);
        if (req.method === 'POST' && url.pathname === '/pair/exchange' && pairingEnabled) {
          const limit = pairLimiter.check(address);
          if (!limit.allowed) {
            res.setHeader('retry-after', String(Math.ceil(limit.retryAfterMs / 1000)));
            sendJson(res, 429, { error: 'too many failed attempts' });
            return;
          }
          const read = await readJsonRequest(req, res, MAX_PAIR_BODY_BYTES);
          if (!read.ok) return;
          const record = read.body as { code?: unknown } | null;
          const code = record && typeof record.code === 'string' ? record.code : '';
          if (options.devices) {
            const device = code ? options.devices.redeem(code) : null;
            if (!device) {
              pairLimiter.fail(address);
              sendJson(res, 401, { error: 'pairing code is invalid or expired' });
              return;
            }
            pairLimiter.reset(address);
            log(`[swipe] paired a device: ${device.id} (${device.label})`);
            sendJson(res, 200, { token: device.token, device: device.label, expiresAt: device.expiresAt });
            return;
          }
          if (!code || !options.pairing || !options.pairing.redeem(code)) {
            pairLimiter.fail(address);
            sendJson(res, 401, { error: 'pairing code is invalid or expired' });
            return;
          }
          pairLimiter.reset(address);
          log('[swipe] paired a device');
          sendJson(res, 200, { token });
          return;
        }
        if (token !== undefined || options.devices) {
          const limit = authLimiter.check(address);
          if (!limit.allowed) {
            res.setHeader('retry-after', String(Math.ceil(limit.retryAfterMs / 1000)));
            sendJson(res, 429, { error: 'too many failed attempts' });
            return;
          }
          const header = req.headers['x-swipe-token'];
          const provided = Array.isArray(header) ? header[0] : header;
          let device: ReturnType<DeviceStore['authenticate']> = null;
          const globalMatch = token !== undefined && constantTimeEqual(token, provided);
          if (!globalMatch && options.devices) device = options.devices.authenticate(provided);
          if (!globalMatch && !device) {
            authLimiter.fail(address);
            sendJson(res, 401, { error: 'unauthorized' });
            return;
          }
          authLimiter.reset(address);
          if (device) deviceByRequest.set(req, device.label);
        }
        if (req.method === 'GET' && url.pathname === '/health') {
          const { warm, total } = poolStatus();
          sendJson(res, 200, {
            ok: true,
            ready: total === 0 || warm >= total,
            warm,
            total,
            ...(mobbin ? { mobbin: true } : {}),
          });
          return;
        }
        if (req.method === 'POST' && url.pathname === '/redesign') {
          await handleRedesign(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/insert') {
          await handleInsert(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/generate/screen') {
          await handleScreen(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/keep') {
          await handleKeep(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/app/inspect') {
          await handleAppInspect(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/app/theme') {
          await handleAppTheme(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/app/navigation') {
          await handleAppNavigation(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/adjust/inspect') {
          await handleAdjustInspect(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/adjust/preview') {
          await handleAdjustPreview(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/adjust/keep') {
          await handleAdjustKeep(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/delete') {
          await handleDelete(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/transcribe') {
          await handleTranscribe(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/screenshot') {
          await handleScreenshot(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/mobbin/search') {
          await handleMobbinSearch(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/mobbin/image') {
          await handleMobbinImage(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/openui/search') {
          await handleOpenUiSearch(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/reusables/search') {
          await handleReusablesSearch(req, res);
          return;
        }
        if (req.method === 'POST' && url.pathname === '/luce/search') {
          await handleLuceSearch(req, res);
          return;
        }
        const jobMatch = /^\/jobs\/([^/]+)$/.exec(url.pathname);
        if (req.method === 'GET' && jobMatch) {
          const since = Math.max(0, Number.parseInt(url.searchParams.get('since') ?? '0', 10) || 0);
          await handleJob(decodeURIComponent(jobMatch[1]), since, res);
          return;
        }
        sendJson(res, 404, { error: 'not found' });
      } catch (error) {
        if (!res.headersSent) sendJson(res, 500, { error: (error as Error).message });
        else res.end();
      }
    })();
  });
}
