import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';

export type AudioFormat = 'wav' | 'flac' | 'mp3' | 'ogg';

export type TranscribeResult = {
  text: string;
  durationMs: number;
  model: string;
};

export type TranscribeErrorCode = 'missing-cli' | 'missing-model' | 'timeout' | 'failed';

export class TranscribeError extends Error {
  readonly code: TranscribeErrorCode;

  constructor(code: TranscribeErrorCode, message: string) {
    super(message);
    this.name = 'TranscribeError';
    this.code = code;
  }
}

export type WhisperRunnerInput = { cli: string; args: string[]; timeoutMs: number };
export type WhisperRunner = (input: WhisperRunnerInput) => Promise<string>;

export type TranscribeInput = {
  audio: Buffer;
  format: AudioFormat;
  cli?: string;
  modelsDir?: string;
  timeoutMs?: number;
  run?: WhisperRunner;
  now?: () => number;
  log?: (line: string) => void;
};

export const DEFAULT_MODELS_DIR = join(homedir(), '.cache', 'hyperframes', 'whisper', 'models');
export const PREFERRED_MODELS = ['ggml-small.en.bin', 'ggml-medium.en.bin'];
const DEFAULT_TIMEOUT_MS = 60_000;

export async function findWhisperModel(modelsDir: string): Promise<string | null> {
  let files: string[];
  try {
    files = await readdir(modelsDir);
  } catch {
    return null;
  }
  for (const name of PREFERRED_MODELS) {
    if (files.includes(name)) return join(modelsDir, name);
  }
  return null;
}

function tail(text: string, max = 200): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `…${trimmed.slice(-max)}` : trimmed;
}

const defaultRunner: WhisperRunner = ({ cli, args, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const child = spawn(cli, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }));
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `whisper-cli exited with code ${code}`));
    });
  });

export async function transcribeAudio(input: TranscribeInput): Promise<TranscribeResult> {
  const cli = input.cli ?? process.env.SWIPE_WHISPER_CLI ?? 'whisper-cli';
  const modelsDir =
    input.modelsDir ?? process.env.SWIPE_WHISPER_MODELS_DIR ?? DEFAULT_MODELS_DIR;
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const run = input.run ?? defaultRunner;
  const now = input.now ?? Date.now;

  const modelPath =
    process.env.SWIPE_WHISPER_MODEL && input.modelsDir === undefined
      ? process.env.SWIPE_WHISPER_MODEL
      : await findWhisperModel(modelsDir);
  if (!modelPath) {
    throw new TranscribeError(
      'missing-model',
      `No whisper model found in ${modelsDir} (expected ${PREFERRED_MODELS.join(' or ')}).`,
    );
  }

  const dir = await mkdtemp(join(tmpdir(), 'swipe-voice-'));
  const audioFile = join(dir, `clip.${input.format}`);
  const started = now();
  try {
    await writeFile(audioFile, input.audio);
    let stdout: string;
    try {
      stdout = await run({ cli, args: ['-m', modelPath, '-f', audioFile, '-nt'], timeoutMs });
    } catch (error) {
      const caught = error as NodeJS.ErrnoException;
      if (caught.code === 'ENOENT') {
        throw new TranscribeError(
          'missing-cli',
          'whisper-cli is not installed or not on PATH. Install whisper.cpp (brew install whisper-cpp) so `whisper-cli` is available, then try again.',
        );
      }
      if (caught.code === 'ETIMEDOUT') {
        throw new TranscribeError(
          'timeout',
          `Transcription timed out after ${Math.round(timeoutMs / 1000)}s.`,
        );
      }
      throw new TranscribeError('failed', `whisper-cli failed: ${tail(caught.message)}`);
    }
    const text = stdout.replace(/\s+/g, ' ').trim();
    const durationMs = Math.max(0, now() - started);
    input.log?.(
      `[swipe] whisper: transcribe=${durationMs}ms model=${basename(modelPath)} audio=${input.audio.length}B`,
    );
    return { text, durationMs, model: basename(modelPath) };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
