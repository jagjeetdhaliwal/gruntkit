// The AI audio jobs as the heavy worker runs them (engines/heavy/jobs.ts hands them here). Loaded
// only inside the worker, and only when one of these jobs first runs.
import { JobError, type HeavyJob, type HeavyResults } from '../heavy/jobs.ts';
import { KOKORO_VOICES } from './models.ts';
import type { AudioAiLibs } from './onnx.ts';
import { separate } from './separate.ts';
import { speak } from './speak.ts';
import { hear } from './transcribe.ts';

type AiJob = Extract<HeavyJob, { kind: 'separate' | 'transcribe' | 'speak' }>;

export async function runAudioAi(job: AiJob, libs: AudioAiLibs): Promise<HeavyResults[AiJob['kind']]> {
  switch (job.kind) {
    case 'separate': {
      const [left, right] = job.channels;
      if (!left?.length) throw new JobError('There is no sound to separate');
      return separate(left, right ?? left, libs);
    }
    case 'transcribe':
      if (!job.samples.length) throw new JobError('There is no sound to listen to');
      return hear(job.samples, libs);
    case 'speak':
      if (!(job.voice in KOKORO_VOICES)) throw new JobError(`Unknown voice ${job.voice}`);
      return speak(job.text, job.voice, job.speed, libs);
  }
}
