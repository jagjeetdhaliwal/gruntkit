// The Node side of the `media` capability: the system ffmpeg and ffprobe, found
// on PATH (or named by GRUNTKIT_FFMPEG and GRUNTKIT_FFPROBE). Gruntkit does not
// ship FFmpeg. Each job runs in a fresh temporary directory, with arguments
// passed as an array (never through a shell), and a time limit.
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ToolError, UnsupportedError } from '../errors.ts';
import { probeArgs } from '../engines/media/core.ts';
import type { Media, MediaFile, MediaJob } from '../platform.ts';

/** Longest one ffmpeg command may run. */
const COMMAND_TIMEOUT_MS = 10 * 60_000;
/** Largest total output read back from one job. */
const MAX_OUTPUT_BYTES = 1024 * 1024 * 1024;
const LOG_TAIL = 4000;

const INSTALL_HINT = 'Install FFmpeg (macOS: brew install ffmpeg; Debian or Ubuntu: sudo apt install ffmpeg; Windows and others: https://ffmpeg.org/download.html), '
  + 'or set GRUNTKIT_FFMPEG and GRUNTKIT_FFPROBE to the programs\' paths.';

const program = (name: 'ffmpeg' | 'ffprobe') => process.env[name === 'ffmpeg' ? 'GRUNTKIT_FFMPEG' : 'GRUNTKIT_FFPROBE'] || name;

interface Exit { code: number | null; stdout: string; stderr: string }

function exec(name: 'ffmpeg' | 'ffprobe', args: string[], cwd: string): Promise<Exit> {
  return new Promise((resolve, reject) => {
    const child = spawn(program(name), args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => { if (stdout.length < 64 * 1024 * 1024) stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-LOG_TAIL); });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, COMMAND_TIMEOUT_MS);
    child.on('error', (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(error.code === 'ENOENT' ? new UnsupportedError(`This tool needs ${name}, which was not found. ${INSTALL_HINT}`) : error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new ToolError(`${name} took longer than ${COMMAND_TIMEOUT_MS / 60_000} minutes and was stopped`));
      else resolve({ code, stdout, stderr });
    });
  });
}

/** The last useful lines of ffmpeg's error output, for the message. */
export function failure(name: string, stderr: string): ToolError {
  const lines = stderr.trim().split('\n').map((line) => line.trim()).filter(Boolean).slice(-3).join(' | ');
  return new ToolError(`${name} could not process this file${lines ? `: ${lines}` : ''}`);
}

async function inDirectory<T>(inputs: MediaFile[], work: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'gruntkit-media-'));
  try {
    for (const file of inputs) await writeFile(join(dir, file.name), file.bytes);
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const safeName = (name: string) => /^[A-Za-z0-9._-]+$/.test(name) && !name.startsWith('.');

export function nodeMedia(): Media {
  return {
    async run(job: MediaJob) {
      for (const file of job.inputs) if (!safeName(file.name)) throw new Error(`unsafe job file name: ${file.name}`);
      return inDirectory(job.inputs, async (dir) => {
        for (const args of job.commands) {
          const result = await exec('ffmpeg', args, dir);
          if (result.code !== 0) throw failure('ffmpeg', result.stderr);
        }
        const given = new Set(job.inputs.map((file) => file.name));
        const names = (await readdir(dir)).filter((name) => !given.has(name)).sort();
        let total = 0;
        for (const name of names) total += (await stat(join(dir, name))).size;
        if (total > MAX_OUTPUT_BYTES) throw new ToolError(`The result would be over ${MAX_OUTPUT_BYTES / 1024 / 1024} MB`);
        return Promise.all(names.map(async (name) => ({ name, bytes: new Uint8Array(await readFile(join(dir, name))) })));
      });
    },
    async probe(file, options) {
      if (!safeName(file.name)) throw new Error(`unsafe job file name: ${file.name}`);
      return inDirectory([file], async (dir) => {
        const result = await exec('ffprobe', [...probeArgs(options?.countFrames), file.name], dir);
        if (result.code !== 0) throw failure('ffprobe', result.stderr);
        try {
          return JSON.parse(result.stdout) as unknown;
        } catch {
          throw new ToolError('ffprobe gave output that could not be read');
        }
      });
    },
  };
}
