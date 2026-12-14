// Audio effects and arranging: equaliser, echo and reverb, voice effects,
// rotating "8D" stereo, mixing two tracks, splitting into parts and editing tags.
// As in audio.ts, every filter option is a number formatted here or a fixed word;
// tag text goes to FFmpeg inside an ffmetadata file, never on its command line.
import { ToolError, type Engine, type FileData } from '../../registry.ts';
import { describe, fileOf, filtered, inputParam, load, outOf, result, round3, size } from './audio.ts';
import { AUDIO_ACCEPT, atempoChain, checkInputs, checkNumber, CLEAN, clock, ffmpeg, input, jobName, MEDIA_PARAM, num, only, parseTime, stem } from './core.ts';
import { probe } from './info.ts';
import { audioCodec, audioOutParams } from './pcm.ts';

const signed = (value: number) => `${value > 0 ? '+' : ''}${num(value)}`;

// Equaliser

const EQ_PRESETS: Record<string, { bass: number; mid: number; treble: number; label: string }> = {
  custom: { bass: 0, mid: 0, treble: 0, label: 'custom' },
  'bass-boost': { bass: 8, mid: 0, treble: 0, label: 'bass boost' },
  'bass-cut': { bass: -10, mid: 0, treble: 0, label: 'bass cut' },
  'treble-boost': { bass: 0, mid: 0, treble: 6, label: 'treble boost' },
  vocal: { bass: -3, mid: 4, treble: 2, label: 'clear voice' },
  loudness: { bass: 6, mid: -2, treble: 4, label: 'loudness (smile curve)' },
};

/** "60:+4, 1000:-3" as peaking bands. */
function parseBands(text: string): { hz: number; db: number }[] {
  const parts = text.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 10) throw new ToolError('At most 10 bands');
  return parts.map((part) => {
    const match = /^(\d+(?:\.\d+)?)\s*(?:hz)?\s*[:=]\s*([+-]?\d+(?:\.\d+)?)\s*(?:db)?$/i.exec(part);
    if (!match) throw new ToolError(`Bands are "frequency:gain" pairs such as "60:+4, 1000:-3", not "${part}"`);
    const hz = checkNumber(Number(match[1]), 20, 20000, 'band frequency');
    return { hz, db: checkNumber(Number(match[2]), -24, 24, 'band gain') };
  });
}

export const audioEqualizer: Engine = {
  id: 'audio-equalizer',
  outputsFiles: true,
  params: {
    input: inputParam,
    preset: { type: 'enum', values: Object.keys(EQ_PRESETS), default: 'bass-boost', description: 'A starting curve: bass-boost (+8 dB lows), bass-cut, treble-boost, vocal (clearer speech), loudness, or custom (flat). A bass, mid or treble you set (not 0) is used in place of the preset\'s value for it.' },
    bass: { type: 'number', default: 0, description: 'Low shelf at 100 Hz, in dB (-24 to 24). 0 keeps the preset\'s bass; any other value replaces it.' },
    mid: { type: 'number', default: 0, description: 'Bell at 1 kHz, one octave wide, in dB (-24 to 24). 0 keeps the preset\'s mid; any other value replaces it.' },
    treble: { type: 'number', default: 0, description: 'High shelf at 8 kHz, in dB (-24 to 24). 0 keeps the preset\'s treble; any other value replaces it.' },
    bands: { type: 'string', default: '', description: 'Extra bell bands, one octave wide, as "frequency:gain" pairs: "60:+4, 3000:-2.5" (up to 10).' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const preset = EQ_PRESETS[args.preset]!;
    // A value you set replaces the preset's for that control; 0 leaves the preset's.
    const own = { bass: checkNumber(args.bass, -24, 24, 'bass'), mid: checkNumber(args.mid, -24, 24, 'mid'), treble: checkNumber(args.treble, -24, 24, 'treble') };
    const bass = own.bass || preset.bass, mid = own.mid || preset.mid, treble = own.treble || preset.treble;
    const replaced = (['bass', 'mid', 'treble'] as const).filter((k) => own[k] && preset[k] && own[k] !== preset[k]);
    const bands = parseBands(String(args.bands));
    const filters: string[] = [];
    if (bass) filters.push(`bass=g=${num(bass)}:f=100:t=s:w=0.7`);
    if (mid) filters.push(`equalizer=f=1000:t=o:w=1:g=${num(mid)}`);
    if (treble) filters.push(`treble=g=${num(treble)}:f=8000:t=s:w=0.7`);
    for (const band of bands) if (band.db) filters.push(`equalizer=f=${num(band.hz)}:t=o:w=1:g=${num(band.db)}`);
    if (filters.length === 0) throw new ToolError('Every gain is 0, so nothing would change');
    const made = await filtered(platform, src, filters, outOf(args));
    const file = fileOf(src, 'eq', made);
    const parts = [bass && `bass ${signed(bass)} dB`, mid && `mid ${signed(mid)} dB`, treble && `treble ${signed(treble)} dB`, ...bands.filter((b) => b.db).map((b) => `${num(b.hz)} Hz ${signed(b.db)} dB`)].filter(Boolean);
    const boost = Math.max(bass, mid, treble, ...bands.map((b) => b.db));
    const note = replaced.length ? [`Your ${replaced.join(' and ')} replaced the preset's (${replaced.map((k) => `${k} ${signed(preset[k])} dB`).join(', ')}).`] : [];
    return result(file, made.label, [`Equalised (${preset.label}): ${parts.join(', ')}.`, ...note, ...(boost > 0 ? [`Boosting can make loud audio clip; lower the volume by about ${num(boost)} dB first if it distorts.`] : [])],
      { format: args.format, bass, mid, treble, bands });
  },
};

// Echo and reverb

/** Reflections as [delay ms, level]: a few early ones and a tail, sized like the room. */
const ROOMS: Record<string, { delays: number[]; decays: number[]; tail: number; label: string }> = {
  room: { delays: [23, 37, 53, 71], decays: [0.32, 0.26, 0.2, 0.14], tail: 0.4, label: 'small room' },
  hall: { delays: [41, 67, 97, 131, 173, 229], decays: [0.4, 0.34, 0.28, 0.23, 0.18, 0.13], tail: 1.2, label: 'concert hall' },
  cathedral: { delays: [83, 127, 191, 263, 347, 449, 571], decays: [0.45, 0.4, 0.35, 0.3, 0.26, 0.22, 0.18], tail: 3, label: 'cathedral' },
};

export const audioReverb: Engine = {
  id: 'audio-reverb',
  outputsFiles: true,
  params: {
    input: inputParam,
    effect: { type: 'enum', values: ['echo', 'room', 'hall', 'cathedral'], default: 'echo', description: 'echo repeats the sound after delayMs, each repeat quieter; room, hall and cathedral add reverberation of growing size.' },
    delayMs: { type: 'number', default: 400, description: 'For echo: time between repeats in milliseconds (20 to 2000).' },
    decay: { type: 'number', default: 0.5, description: 'For echo: level of each repeat against the one before (0.05 to 0.9).' },
    mix: { type: 'number', default: 0.5, description: 'How strong the effect is against the dry sound, 0.05 to 1.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const mix = checkNumber(args.mix, 0.05, 1, 'mix');
    let delays: number[], decays: number[], tail: number, label: string;
    if (args.effect === 'echo') {
      const delay = checkNumber(args.delayMs, 20, 2000, 'delayMs');
      const decay = checkNumber(args.decay, 0.05, 0.9, 'decay');
      // Repeats until they fall below about -40 dB, at most 8.
      const repeats = Math.min(8, Math.max(1, Math.ceil(Math.log(0.01) / Math.log(decay))));
      delays = Array.from({ length: repeats }, (_, i) => delay * (i + 1));
      decays = Array.from({ length: repeats }, (_, i) => decay ** (i + 1));
      tail = (delay * repeats) / 1000;
      label = `echo every ${num(delay)} ms, each repeat x${num(decay)}`;
    } else {
      const room = ROOMS[args.effect]!;
      ({ delays, decays, tail } = room);
      label = `${room.label} reverb`;
    }
    // The input is padded with silence first, so the echoes ring out past the end instead of being cut off.
    // The dry sound passes at full level; mix scales only the reflections.
    const wet = decays.map((d) => num(Math.max(1e-4, Math.round(d * mix * 1e4) / 1e4)));
    const filters = [`apad=pad_dur=${num(tail)}`, `aecho=1:1:${delays.map((d) => num(Math.round(d))).join('|')}:${wet.join('|')}`, `atrim=end=${num(round3(src.duration + tail))}`];
    const made = await filtered(platform, src, filters, outOf(args));
    const file = fileOf(src, args.effect, made);
    return result(file, made.label, [`Added ${label} at ${Math.round(mix * 100)}% strength; ${num(tail)} s of silence was added so the effect can fade out.`],
      { format: args.format, effect: args.effect, delays: delays.map(Math.round), duration: round3(src.duration + tail) });
  },
};

// Voice changer

const VOICES: Record<string, string> = {
  chipmunk: 'high and fast-sounding: pitch up 7 semitones, length kept',
  helium: 'higher: pitch up 4 semitones, length kept',
  deep: 'deep: pitch down 5 semitones, length kept',
  monster: 'very deep with a growl: pitch down 9 semitones and a short echo',
  robot: 'robotic: the phase of every frequency is flattened, giving a flat, buzzing voice',
  telephone: 'telephone: only 300 to 3400 Hz, as a phone line carries',
  radio: 'old radio: a narrow 500 to 2600 Hz band, slightly overdriven',
  alien: 'alien: pitch up 3 semitones with a fast wobble',
  cave: 'in a cave: long, dark echoes',
};

export const voiceChanger: Engine = {
  id: 'voice-changer',
  outputsFiles: true,
  params: {
    input: inputParam,
    voice: { type: 'enum', values: Object.keys(VOICES), default: 'chipmunk', description: `The effect: ${Object.entries(VOICES).map(([k, v]) => `${k} (${v})`).join('; ')}.` },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const pitch = (semitones: number) => {
      const relabelled = Math.round(src.rate * 2 ** (semitones / 12));
      return [`asetrate=${relabelled}`, `aresample=${src.rate}`, ...atempoChain(src.rate / relabelled)];
    };
    const filters: string[] = {
      chipmunk: () => pitch(7),
      helium: () => pitch(4),
      deep: () => pitch(-5),
      // The echoes keep the overall level (out gain 1, light repeats); both echo voices are cut back to the input's length.
      monster: () => [...pitch(-9), 'aecho=1:1:60|120:0.3|0.2', `atrim=end=${num(round3(src.duration))}`],
      // Robot: keep every bin's strength, throw away its phase.
      robot: () => ['afftfilt=real=\'hypot(re,im)\':imag=\'0\':win_size=512:overlap=0.75'],
      telephone: () => ['highpass=f=300:poles=2', 'highpass=f=300:poles=2', 'lowpass=f=3400:poles=2', 'lowpass=f=3400:poles=2'],
      radio: () => ['highpass=f=500:poles=2', 'lowpass=f=2600:poles=2', 'volume=6dB', 'asoftclip=type=tanh', 'volume=-3dB'],
      alien: () => [...pitch(3), 'vibrato=f=9:d=0.35'],
      cave: () => ['lowpass=f=5000', 'aecho=1:0.7:180|370|560:0.45|0.3|0.2', `atrim=end=${num(round3(src.duration))}`],
    }[args.voice as 'chipmunk']();
    const made = await filtered(platform, src, filters, outOf(args));
    const file = fileOf(src, args.voice, made);
    return result(file, made.label, [`Voice: ${VOICES[args.voice]}.`], { format: args.format, voice: args.voice });
  },
};

// 8D audio

export const audio8d: Engine = {
  id: 'audio-8d',
  outputsFiles: true,
  params: {
    input: inputParam,
    seconds: { type: 'number', default: 8, description: 'Time for one full turn around your head, in seconds (1 to 60).' },
    depth: { type: 'number', default: 0.8, description: 'How far the sound swings from side to side, 0.1 to 1 (1 goes fully into each ear).' },
    space: { type: 'boolean', default: true, description: 'Add a little reverberation, which makes the movement feel wider.' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const src = await load(platform, args.input);
    const period = checkNumber(args.seconds, 1, 60, 'seconds');
    const depth = checkNumber(args.depth, 0.1, 1, 'depth');
    // Everything is folded to one centred signal on both sides first (a stereo part panned to one ear
    // would otherwise only throb there), then a slow sine pan: left and right levels move in opposite directions.
    const filters = [
      src.channels === 1 ? 'pan=stereo|c0=c0|c1=c0' : src.channels === 2 ? 'pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1' : 'pan=stereo|c0=0.25*c0+0.25*c1+0.5*c2|c1=0.25*c0+0.25*c1+0.5*c2',
      `apulsator=mode=sine:hz=${num(Math.round((1 / period) * 1e5) / 1e5)}:amount=${num(depth)}:offset_l=0:offset_r=0.5`,
      ...(args.space ? ['aecho=1:0.3:37|61:0.25|0.18'] : []),
      // The echo would otherwise add a few milliseconds at the end.
      `atrim=end=${num(src.duration)}`,
    ];
    const made = await filtered(platform, src, filters, outOf(args));
    const file = fileOf(src, '8d', made);
    return result(file, made.label, [`8D: the sound circles from ear to ear every ${num(period)} s at ${Math.round(depth * 100)}% depth${args.space ? ', with a little room sound' : ''}. Listen with headphones.`],
      { format: args.format, seconds: period, depth, channels: 2 });
  },
};

// Mix two tracks

export const audioMix: Engine = {
  id: 'audio-mix',
  outputsFiles: true,
  params: {
    input: MEDIA_PARAM('The main track, such as a voice-over. Its sample rate is used for the result.', AUDIO_ACCEPT),
    background: MEDIA_PARAM('The track to lay under it, such as music.', AUDIO_ACCEPT),
    inputDb: { type: 'number', default: 0, description: 'Gain on the main track in dB (-40 to 20).' },
    backgroundDb: { type: 'number', default: -12, description: 'Gain on the background in dB (-60 to 20); -12 keeps music well under speech.' },
    length: { type: 'enum', values: ['main', 'longest', 'shortest'], default: 'main', description: 'How long the result is: as the main track, the longer or the shorter of the two.' },
    delay: { type: 'number', default: 0, description: 'Start the main track this many seconds after the background (0 to 600).' },
    fadeOut: { type: 'number', default: 2, description: 'Fade the end of the mix out over this many seconds (0 for none).' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const main = await load(platform, args.input);
    const back = await load(platform, args.background);
    checkInputs([main.file, back.file]);
    const gainA = checkNumber(args.inputDb, -40, 20, 'inputDb');
    const gainB = checkNumber(args.backgroundDb, -60, 20, 'backgroundDb');
    const delay = checkNumber(args.delay, 0, 600, 'delay');
    const channels = Math.max(Math.min(main.channels, 2), Math.min(back.channels, 2));
    const layout = channels === 1 ? 'mono' : 'stereo';
    const lengthA = main.duration + delay;
    const duration = args.length === 'main' ? lengthA : args.length === 'longest' ? Math.max(lengthA, back.duration) : Math.min(lengthA, back.duration);
    // A fade longer than half the mix is shortened to half.
    const fade = round3(Math.min(checkNumber(args.fadeOut, 0, 60, 'fadeOut'), duration / 2));
    // A mono track is copied to both sides at full level; aformat's own upmix would lower it by 3 dB.
    const fit = (track: { channels: number }) => `${track.channels === 1 && channels === 2 ? 'pan=stereo|c0=c0|c1=c0,' : ''}aresample=${main.rate},aformat=sample_fmts=fltp:channel_layouts=${layout}`;
    const delayed = delay > 0 ? `,adelay=delays=${Math.round(delay * 1000)}:all=1` : '';
    const graph = [
      `[0:a:0]${fit(main)},volume=${num(gainA)}dB${delayed}[a]`,
      `[1:a:0]${fit(back)},volume=${num(gainB)}dB[b]`,
      // normalize=0 keeps each track at the gain asked for; without it amix halves both.
      `[a][b]amix=inputs=2:duration=longest:normalize=0,atrim=end=${num(duration)}${fade > 0 ? `,afade=t=out:st=${num(Math.max(0, duration - fade))}:d=${num(fade)}` : ''}[out]`,
    ].join(';');
    const codec = audioCodec(outOf(args), main.rate);
    const out = `out.${codec.ext}`;
    const nameB = jobName(back.file, 1);
    const files = await ffmpeg(platform, [{ name: main.name, bytes: main.file.bytes }, { name: nameB, bytes: back.file.bytes }], [
      [...input(main.name), ...input(nameB), '-filter_complex', graph, '-map', '[out]', ...codec.args, ...CLEAN, out],
    ]);
    const file: FileData = { name: `${stem(main.file.name)}-mix.${codec.ext}`, type: codec.mime, bytes: only(files, out) };
    return result(file, codec.label, [
      `${main.file.name} at ${signed(gainA)} dB${delay ? `, starting at ${num(delay)} s` : ''}, over ${back.file.name} at ${signed(gainB)} dB; ${num(round3(duration))} s, ${layout}${fade ? `, fading out over the last ${num(fade)} s` : ''}.`,
      'Loud parts can clip when two tracks add up; lower a gain if you hear distortion.',
    ], { format: args.format, duration: round3(duration), channels, inputDb: gainA, backgroundDb: gainB });
  },
};

// Split

export const audioSplit: Engine = {
  id: 'audio-split',
  outputsFiles: true,
  params: {
    input: inputParam,
    every: { type: 'number', default: 0, description: 'Cut into parts of this many seconds (the last may be shorter), at most 200 parts.' },
    at: { type: 'string', default: '', description: 'Or cut at these times: seconds or time codes, comma-separated ("1:30, 4:05.5").' },
    parts: { type: 'number', default: 0, description: 'Or cut into this many equal parts (2 to 200).' },
    ...audioOutParams,
  },
  async run(args, platform) {
    const atText = String(args.at ?? '').trim();
    const given = [Number(args.every) !== 0 && 'every', atText && 'at', Number(args.parts) !== 0 && 'parts'].filter(Boolean);
    if (given.length > 1) throw new ToolError(`Give only one of every, at and parts (got ${given.join(' and ')}): they are different ways to choose the cuts`);
    const src = await load(platform, args.input);
    let cuts: number[];
    if (atText) {
      cuts = atText.split(',').map((p) => p.trim()).filter(Boolean).map((p) => parseTime(p, 'at'));
      for (const t of cuts) if (t <= 0 || t >= src.duration) throw new ToolError(`${clock(t)} is not inside the ${clock(src.duration)} recording`);
      cuts = [...new Set(cuts)].sort((a, b) => a - b);
    } else if (Number(args.parts) > 0) {
      const n = Math.round(checkNumber(args.parts, 2, 200, 'parts'));
      cuts = Array.from({ length: n - 1 }, (_, i) => round3((src.duration * (i + 1)) / n));
    } else {
      const every = checkNumber(args.every, 0, 86400, 'every');
      if (!every) throw new ToolError('Give every (seconds per part), at (times to cut at) or parts (how many equal parts)');
      const n = Math.ceil(src.duration / every - 1e-6);
      if (n > 200) throw new ToolError(`Every ${num(every)} s gives ${n} parts; the limit is 200`);
      cuts = Array.from({ length: n - 1 }, (_, i) => round3(every * (i + 1)));
    }
    if (cuts.length === 0) throw new ToolError(`The recording is only ${num(round3(src.duration))} s, so there is nothing to split`);
    const bounds = [0, ...cuts, src.duration];
    const codec = audioCodec(outOf(args), src.rate);
    const names = bounds.slice(1).map((_, i) => `part-${String(i + 1).padStart(3, '0')}.${codec.ext}`);
    const commands = names.map((name, i) => [
      ...input(src.name), '-map', '0:a:0', '-af', `atrim=start=${num(bounds[i]!)}:end=${num(bounds[i + 1]!)},asetpts=PTS-STARTPTS`, ...codec.args, ...CLEAN, name,
    ]);
    const made = await ffmpeg(platform, [{ name: src.name, bytes: src.file.bytes }], commands);
    const base = stem(src.file.name);
    const files: FileData[] = names.map((name, i) => ({ name: `${base}-part${String(i + 1).padStart(2, '0')}.${codec.ext}`, type: codec.mime, bytes: only(made, name) }));
    const parts = files.map((f, i) => ({ name: f.name, start: round3(bounds[i]!), end: round3(bounds[i + 1]!), duration: round3(bounds[i + 1]! - bounds[i]!) }));
    return {
      text: [`${files.length} parts of ${src.file.name} (${describe(src)}), ${codec.label}:`, ...parts.map((p, i) => `${p.name}: ${clock(p.start)} to ${clock(p.end)} (${num(p.duration)} s), ${size(files[i]!.bytes.length)}`)].join('\n'),
      data: { format: args.format, parts },
      files,
    };
  },
};

// Tags and cover

const TAGS = ['title', 'artist', 'album', 'album_artist', 'date', 'track', 'genre', 'composer', 'comment'] as const;
const TAG_PARAMS: Record<(typeof TAGS)[number], string> = {
  title: 'title', artist: 'artist', album: 'album', album_artist: 'albumArtist', date: 'year', track: 'track', genre: 'genre', composer: 'composer', comment: 'comment',
};
/** Characters an ffmetadata value must escape with a backslash. */
const metaValue = (text: string) => text.replace(/[\\=;#\n]/g, (ch) => `\\${ch}`);
const COVER_CONTAINERS = new Set(['mp3', 'm4a', 'flac']);

export const audioMetadata: Engine = {
  id: 'audio-metadata',
  outputsFiles: true,
  params: {
    input: MEDIA_PARAM('An MP3, M4A, FLAC, Ogg, Opus or WAV file. The sound is copied, not re-encoded.', ['audio/*', '.mp3', '.m4a', '.flac', '.ogg', '.opus', '.wav']),
    title: { type: 'string', default: '', description: 'Song title. Empty leaves it as it is.' },
    artist: { type: 'string', default: '', description: 'Artist.' },
    album: { type: 'string', default: '', description: 'Album.' },
    albumArtist: { type: 'string', default: '', description: 'Album artist.' },
    year: { type: 'string', default: '', description: 'Year or date, such as 2024.' },
    track: { type: 'string', default: '', description: 'Track number, such as 3 or 3/12.' },
    genre: { type: 'string', default: '', description: 'Genre.' },
    composer: { type: 'string', default: '', description: 'Composer.' },
    comment: { type: 'string', default: '', description: 'Comment.' },
    cover: { type: 'file', accept: ['image/jpeg', 'image/png', '.jpg', '.jpeg', '.png'], description: 'Album art (JPEG or PNG) to embed, replacing any already there. MP3, M4A and FLAC only.' },
    clear: { type: 'boolean', default: false, description: 'Remove every existing tag (and the cover) before writing the ones given.' },
  },
  async run(args, platform) {
    const file = args.input as FileData;
    checkInputs(args.cover ? [file, args.cover] : [file]);
    const info = await probe(platform, file);
    if (!info.audio) throw new ToolError(`${file.name} has no audio stream`);
    const container = info.container.split(',');
    const ext = container.includes('mp3') ? 'mp3' : container.includes('flac') ? 'flac' : container.includes('wav') ? 'wav' : container.includes('ogg') ? (info.audio.codec === 'opus' ? 'opus' : 'ogg') : container.includes('mp4') || container.includes('mov') ? 'm4a' : '';
    if (!ext) throw new ToolError(`${file.name} is ${info.containerName}; tags can be written to MP3, M4A, FLAC, Ogg, Opus and WAV`);
    if (args.cover && !COVER_CONTAINERS.has(ext)) throw new ToolError(`A cover picture can be embedded in MP3, M4A and FLAC files, not ${ext.toUpperCase()}`);
    const given: Record<string, string> = {};
    for (const tag of TAGS) {
      const value = String(args[TAG_PARAMS[tag]] ?? '').trim();
      if (value.length > 1000) throw new ToolError(`${TAG_PARAMS[tag]} is longer than 1000 characters`);
      if (value) given[tag] = value;
    }
    // Existing tags are carried over (unless cleared) and the new ones written over them.
    const lower = Object.fromEntries(Object.entries(info.tags).map(([k, v]) => [k.toLowerCase(), v]));
    const kept = args.clear ? {} : Object.fromEntries(Object.entries(lower).filter(([k]) => !/^(encoder|major_brand|minor_version|compatible_brands|creation_time|handler_name|vendor_id)$/.test(k)));
    const tags = { ...kept, ...given };
    if (Object.keys(given).length === 0 && !args.cover && !args.clear) throw new ToolError('Give at least one tag or a cover picture, or set clear to remove the tags');
    const meta = `;FFMETADATA1\n${Object.entries(tags).filter(([k]) => /^[a-z0-9_]+$/i.test(k)).map(([k, v]) => `${k}=${metaValue(v)}`).join('\n')}\n`;
    const name = jobName(file);
    const inputs = [{ name, bytes: file.bytes }, { name: 'meta.txt', bytes: new TextEncoder().encode(meta) }];
    const metaInput = ['-protocol_whitelist', 'file', '-format_whitelist', 'ffmetadata', '-f', 'ffmetadata', '-i', 'meta.txt'];
    // info.video is a real picture track (cover art is left out of it); only the attached pictures are a cover.
    // A real video is not copied into the audio file: the sound and tags are kept and the result says so.
    const videoDropped = info.video !== null;
    const oldCover = info.streams.find((s) => s.cover);
    const coverArgs: string[] = [];
    let coverName = '';
    if (args.cover) {
      // Judge the picture by its first bytes, not its name: the probe takes a codec from the extension alone.
      const head = args.cover.bytes;
      const jpeg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
      const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b);
      if (!jpeg && !png) throw new ToolError(`${args.cover.name} is not a JPEG or PNG picture (it may be damaged or another kind of file)`);
      let pic;
      try {
        pic = await probe(platform, args.cover);
      } catch {
        throw new ToolError(`${args.cover.name} is not a readable picture: it may be damaged or cut short; use a JPEG or PNG`);
      }
      if (!(pic.video && pic.video.width > 0 && pic.video.height > 0)) throw new ToolError(`${args.cover.name} is not a readable picture: its size could not be read; use a JPEG or PNG`);
      coverName = `cover.${png ? 'png' : 'jpg'}`;
      inputs.push({ name: coverName, bytes: args.cover.bytes });
      coverArgs.push('-map', '2:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic', '-metadata:s:v:0', 'comment=Cover (front)');
    } else if (oldCover && !args.clear) coverArgs.push('-map', `0:${oldCover.index}`, '-c:v', 'copy', '-disposition:v:0', 'attached_pic');
    const out = `out.${ext}`;
    const files = await ffmpeg(platform, inputs, [[
      ...input(name), ...metaInput, ...(coverName ? input(coverName) : []),
      '-map', '0:a:0', ...coverArgs, '-c:a', 'copy', '-map_metadata', '1', '-map_chapters', '-1',
      ...(ext === 'mp3' ? ['-id3v2_version', '3', '-write_id3v1', '1'] : []), ...(ext === 'm4a' ? ['-movflags', '+faststart'] : []), '-fflags', '+bitexact', out,
    ]]);
    const mime = { mp3: 'audio/mpeg', m4a: 'audio/mp4', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav' }[ext]!;
    const result: FileData = { name: `${stem(file.name)}.${ext}`, type: mime, bytes: only(files, out) };
    // Read the tags back from the new file, so the report shows what was really written.
    const check = await probe(platform, result);
    const written = Object.fromEntries(Object.entries(check.tags).map(([k, v]) => [k.toLowerCase(), v] as const).filter(([k]) => !/^(encoder|major_brand|minor_version|compatible_brands)$/.test(k)));
    const coverNow = check.streams.some((s) => s.type === 'video');
    const missing = Object.keys(given).filter((k) => written[k] === undefined && !(k === 'track' && written.tracknumber) && !(k === 'date' && (written.year || written.creation_time)));
    return {
      text: [
        `${result.name}: ${size(result.bytes.length)}, sound copied unchanged.`,
        ...(videoDropped ? [`${file.name} is a video: only its sound was kept, in ${ext.toUpperCase()}; the picture track was left out.`] : []),
        ...Object.entries(written).map(([k, v]) => `${k}: ${v}`),
        `Cover: ${coverNow ? (args.cover ? `embedded ${args.cover.name}` : 'kept') : 'none'}.`,
        ...(missing.length ? [`Not stored by the ${ext.toUpperCase()} format: ${missing.join(', ')}.`] : []),
      ].join('\n'),
      data: { name: result.name, tags: written, cover: coverNow, ...(videoDropped ? { videoDropped: true } : {}) },
      files: [result],
    };
  },
};
