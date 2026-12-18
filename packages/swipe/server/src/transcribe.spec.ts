import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, describe, expect, it } from 'bun:test';
import {
  findWhisperModel,
  TranscribeError,
  transcribeAudio,
  type WhisperRunner,
} from './transcribe';

const tempDirs: string[] = [];

async function makeModelsDir(files: string[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'swipe-whisper-test-'));
  tempDirs.push(dir);
  for (const file of files) await writeFile(join(dir, file), 'model');
  return dir;
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

describe('findWhisperModel', () => {
  it('prefers the small English model when present', async () => {
    const dir = await makeModelsDir(['ggml-medium.en.bin', 'ggml-small.en.bin']);
    expect(basename((await findWhisperModel(dir)) ?? '')).toBe('ggml-small.en.bin');
  });

  it('falls back to the medium English model', async () => {
    const dir = await makeModelsDir(['ggml-medium.en.bin']);
    expect(basename((await findWhisperModel(dir)) ?? '')).toBe('ggml-medium.en.bin');
  });

  it('returns null when the directory has no usable model', async () => {
    const dir = await makeModelsDir(['notes.txt']);
    expect(await findWhisperModel(dir)).toBeNull();
  });
});

describe('transcribeAudio', () => {
  const audio = Buffer.from('RIFF....WAVE');

  it('runs whisper-cli on a temp wav and returns the trimmed transcript', async () => {
    const dir = await makeModelsDir(['ggml-small.en.bin']);
    const calls: Array<{ cli: string; args: string[] }> = [];
    const run: WhisperRunner = async (input) => {
      calls.push({ cli: input.cli, args: input.args });
      return '  Make the card warmer.\n';
    };
    let tick = 100;
    const result = await transcribeAudio({
      audio,
      format: 'wav',
      modelsDir: dir,
      cli: 'whisper-cli',
      run,
      now: () => (tick += 25),
    });
    expect(result.text).toBe('Make the card warmer.');
    expect(result.model).toBe('ggml-small.en.bin');
    expect(result.durationMs).toBe(25);
    expect(calls).toHaveLength(1);
    expect(calls[0].cli).toBe('whisper-cli');
    expect(calls[0].args.slice(0, 2)).toEqual(['-m', join(dir, 'ggml-small.en.bin')]);
    expect(calls[0].args[2]).toBe('-f');
    expect(calls[0].args[3].endsWith('.wav')).toBe(true);
    expect(calls[0].args).toContain('-nt');
  });

  it('logs the transcription time and model', async () => {
    const dir = await makeModelsDir(['ggml-small.en.bin']);
    const lines: string[] = [];
    let tick = 0;
    await transcribeAudio({
      audio,
      format: 'wav',
      modelsDir: dir,
      run: async () => 'hello',
      now: () => (tick += 400),
      log: (line) => lines.push(line),
    });
    expect(lines).toEqual([
      '[swipe] whisper: transcribe=400ms model=ggml-small.en.bin audio=12B',
    ]);
  });

  it('reports a clear error when whisper-cli is missing', async () => {
    const dir = await makeModelsDir(['ggml-small.en.bin']);
    const missing = Object.assign(new Error('spawn whisper-cli ENOENT'), { code: 'ENOENT' });
    const run: WhisperRunner = async () => {
      throw missing;
    };
    const error = await transcribeAudio({ audio, format: 'wav', modelsDir: dir, run }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TranscribeError);
    expect((error as TranscribeError).code).toBe('missing-cli');
    expect((error as Error).message).toContain('whisper-cli');
  });

  it('reports a clear error when no model is installed', async () => {
    const dir = await makeModelsDir([]);
    const run: WhisperRunner = async () => 'never called';
    const error = await transcribeAudio({ audio, format: 'wav', modelsDir: dir, run }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(TranscribeError);
    expect((error as TranscribeError).code).toBe('missing-model');
  });

  it('reports a timeout', async () => {
    const dir = await makeModelsDir(['ggml-small.en.bin']);
    const run: WhisperRunner = async () => {
      throw Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' });
    };
    const error = await transcribeAudio({
      audio,
      format: 'wav',
      modelsDir: dir,
      run,
      timeoutMs: 5000,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(TranscribeError);
    expect((error as TranscribeError).code).toBe('timeout');
    expect((error as Error).message).toContain('5s');
  });
});
