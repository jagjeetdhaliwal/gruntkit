// Screen, webcam and voice recorders, and a webcam still camera. Permission is
// requested only from a button press; recordings stay in the page as blobs and
// every track is stopped when recording ends or the app is unmounted.
import type { WebApp } from './types.ts';
import { Scope, button, check, clock, downloadLink, fileStamp, formatBytes, h, note, row, setStatus, statusLine } from './dom.ts';

type Mode = 'screen' | 'webcam' | 'voice';

function explain(error: unknown, mode: Mode | 'photo'): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotSupportedError') return mode === 'screen' ? 'This browser cannot record the screen. Desktop Chrome, Edge, Firefox and Safari can.' : 'This browser cannot use a camera or microphone here.';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Permission was not given. Allow it in the browser prompt or in the site settings, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No suitable camera or microphone was found.';
  if (name === 'NotReadableError' || name === 'AbortError') return 'The device could not be opened. Another program may be using it.';
  return `Could not start: ${error instanceof Error ? error.message : String(error)}`;
}

/** Whole seconds already passed (a countdown rounds up; a recording length rounds down). */
/** Smaller than any playable recording: a container header alone is larger. */
const MIN_TAKE_BYTES = 64;
const elapsedText = (ms: number) => clock(ms, true).slice(0, -3);

const stopTracks = (stream: MediaStream | undefined) => stream?.getTracks().forEach((track) => track.stop());

function pickType(video: boolean): string | undefined {
  const candidates = video
    ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
    : ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

/**
 * Browsers write WebM recordings as a live stream, with no length in the header, so players show
 * no length and cannot seek. This adds a Duration element to the header's Segment Info, set to the
 * measured length. Anything unexpected leaves the file as it was.
 */
async function withDuration(blob: Blob, ms: number): Promise<Blob> {
  if (!blob.type.includes('webm') || !(ms > 0)) return blob;
  const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
  // EBML numbers: the count of leading zero bits in the first byte gives their length.
  const width = (pos: number) => { const first = head[pos] ?? 0; for (let i = 0; i < 8; i++) if (first & (0x80 >> i)) return i + 1; return 0; };
  const element = (pos: number) => {
    const idLength = width(pos);
    if (idLength === 0 || idLength > 4) return undefined;
    let id = 0;
    for (let i = 0; i < idLength; i++) id = id * 256 + head[pos + i]!;
    const at = pos + idLength;
    const sizeLength = width(at);
    if (sizeLength === 0 || at + sizeLength > head.length) return undefined;
    let size = head[at]! & (0xff >> sizeLength);
    let unknown = size === 0xff >> sizeLength;
    for (let i = 1; i < sizeLength; i++) { size = size * 256 + head[at + i]!; unknown &&= head[at + i] === 0xff; }
    return { id, start: pos, data: at + sizeLength, end: unknown ? Infinity : at + sizeLength + size };
  };
  const header = element(0);
  const segment = header?.id === 0x1a45dfa3 ? element(header.end) : undefined;
  if (!segment || segment.id !== 0x18538067) return blob;
  let info: ReturnType<typeof element>;
  for (let pos = segment.data; pos < head.length && !info;) {
    const el = element(pos);
    // A SeekHead holds positions that the longer Info would shift; a Cluster means no Info came first.
    if (!el || el.id === 0x114d9b74 || el.id === 0x1f43b675) return blob;
    if (el.id === 0x1549a966) info = el;
    pos = el.end;
  }
  if (!info || info.end > head.length) return blob;
  let scale = 1_000_000; // nanoseconds per tick
  for (let pos = info.data; pos < info.end;) {
    const el = element(pos);
    if (!el || el.end > info.end || el.id === 0x4489) return blob; // already has a length
    if (el.id === 0x2ad7b1) { scale = 0; for (let i = el.data; i < el.end; i++) scale = scale * 256 + head[i]!; }
    pos = el.end;
  }
  if (!scale) return blob;
  const duration = new Uint8Array(11);
  duration.set([0x44, 0x89, 0x88]);
  new DataView(duration.buffer).setFloat64(3, (ms * 1_000_000) / scale);
  // The new Info size is written as an 8-byte EBML number, which any size fits.
  const size = info.end - info.data + duration.length;
  const infoHead = new Uint8Array(12);
  infoHead.set([0x15, 0x49, 0xa9, 0x66, 0x01]);
  for (let i = 0, rest = size; i < 7; i++, rest = Math.floor(rest / 256)) infoHead[11 - i] = rest % 256;
  return new Blob([blob.slice(0, info.start), infoHead, head.slice(info.data, info.end), duration, blob.slice(info.end)], { type: blob.type });
}

const extension = (type: string) => (type.includes('mp4') ? (type.startsWith('audio') ? 'm4a' : 'mp4') : type.includes('ogg') ? 'ogg' : 'webm');

function recorderApp(mode: Mode, meta: Omit<WebApp, 'category' | 'mount'>): WebApp {
  return {
    ...meta,
    category: 'media',
    mount(root) {
      const scope = new Scope();
      const media = navigator.mediaDevices;
      const supported = Boolean(media) && typeof MediaRecorder !== 'undefined' && (mode !== 'screen' || typeof media.getDisplayMedia === 'function');
      if (!supported) {
        root.append(h('p', { className: 'wa-status', textContent: mode === 'screen' ? 'This browser cannot record the screen. Desktop Chrome, Edge, Firefox and Safari can.' : 'This browser cannot record from a camera or microphone here. The page must be served over HTTPS.', attrs: { role: 'status', 'data-state': 'error' } }));
        return scope.dispose;
      }
      const isVideo = mode !== 'voice';
      const status = statusLine('Nothing is recorded until you press the button.');
      const elapsed = h('p', { className: 'wa-value', textContent: '00:00', attrs: { role: 'timer', 'aria-label': 'Recording length' } });
      const preview = h('video', { muted: true, playsInline: true, hidden: true });
      preview.setAttribute('aria-label', 'Live preview');
      const meterFill = h('span');
      const meter = h('div', { className: 'wa-meter', hidden: true, attrs: { 'aria-hidden': 'true' } }, meterFill);
      const takes = h('ul', { className: 'wa-takes', attrs: { 'aria-label': 'Recordings' } });
      const sharedAudio = check('Include sound from the shared tab or screen', true);
      const mic = check(mode === 'screen' ? 'Include my microphone' : 'Record sound', mode !== 'screen');

      let streams: MediaStream[] = [];
      let recorder: MediaRecorder | undefined;
      let audioCtx: AudioContext | undefined;
      let stopClock: (() => void) | undefined;
      let banked = 0;
      let since = 0;
      let count = 0;

      const releaseDevices = () => {
        stopClock?.();
        stopClock = undefined;
        streams.forEach(stopTracks);
        streams = [];
        void audioCtx?.close();
        audioCtx = undefined;
        preview.srcObject = null;
        preview.hidden = true;
        meter.hidden = true;
      };
      scope.add(() => {
        if (recorder && recorder.state !== 'inactive') {
          recorder.ondataavailable = recorder.onstop = null;
          recorder.stop();
        }
        releaseDevices();
      });

      const length = () => banked + (recorder?.state === 'recording' ? performance.now() - since : 0);

      async function start() {
        startButton.disabled = true;
        setStatus(status, 'Waiting for permission…');
        try {
          if (mode === 'screen') {
            streams.push(await media.getDisplayMedia({ video: true, audio: sharedAudio.input.checked }));
            if (mic.input.checked && !scope.done) streams.push(await media.getUserMedia({ audio: true }));
          } else {
            // Without a size Chrome picks 640 x 480; ask for HD and take what the camera has.
            streams.push(await media.getUserMedia(mode === 'webcam' ? { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: mic.input.checked } : { audio: true }));
          }
        } catch (error) {
          releaseDevices();
          setStatus(status, explain(error, mode), 'error');
          sync();
          return;
        }
        // The user may have left the page while the permission prompt was open.
        if (scope.done) return releaseDevices();

        const video = streams.flatMap((s) => s.getVideoTracks());
        const audio = streams.flatMap((s) => s.getAudioTracks());
        let audioOut = audio;
        if (audio.length > 1 || (mode === 'voice' && audio.length > 0)) {
          audioCtx = new AudioContext();
          audioCtx.resume().catch(() => {}); // rejects if stopped before it completes
        }
        if (audioCtx && audio.length > 1) {
          // A recorder keeps one audio track, so several sources are mixed into one first.
          const mix = audioCtx.createMediaStreamDestination();
          for (const track of audio) audioCtx.createMediaStreamSource(new MediaStream([track])).connect(mix);
          audioOut = mix.stream.getAudioTracks();
        }
        if (audioCtx && mode === 'voice') {
          const analyser = audioCtx.createAnalyser();
          analyser.fftSize = 1024;
          audioCtx.createMediaStreamSource(streams[0]!).connect(analyser);
          const samples = new Uint8Array(analyser.fftSize);
          meter.hidden = false;
          const stopMeter = scope.interval(() => {
            if (!audioCtx) return stopMeter();
            analyser.getByteTimeDomainData(samples);
            let peak = 0;
            for (const sample of samples) peak = Math.max(peak, Math.abs(sample - 128) / 128);
            meterFill.style.width = `${Math.min(100, Math.round(peak * 140))}%`;
          }, 80);
        }
        if (isVideo) {
          preview.srcObject = new MediaStream(video);
          preview.hidden = false;
          void preview.play().catch(() => {});
        }
        const settings = video[0]?.getSettings();
        const size = settings?.width && settings.height ? `${settings.width} × ${settings.height}` : '';
        const type = pickType(isVideo);
        const active = new MediaRecorder(new MediaStream([...video, ...audioOut]), type ? { mimeType: type } : undefined);
        recorder = active;
        const chunks: Blob[] = [];
        active.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
        active.onstop = () => {
          const total = length();
          recorder = undefined;
          releaseDevices();
          const blobType = active.mimeType || type || (isVideo ? 'video/webm' : 'audio/webm');
          const blob = new Blob(chunks, { type: blobType });
          sync();
          void withDuration(blob, total).catch(() => blob).then((fixed) => { if (!scope.done) addTake(fixed, total, size); });
        };
        active.onerror = () => { setStatus(status, 'The recorder stopped because of an error.', 'error'); stop(); };
        // Sharing can be ended from the browser's own bar; treat that as Stop.
        for (const track of video) track.addEventListener('ended', stop);
        banked = 0;
        since = performance.now();
        active.start(1000);
        stopClock = scope.interval(() => { elapsed.textContent = elapsedText(length()); }, 250);
        setStatus(status, 'Recording.');
        sync();
      }

      function stop() {
        if (!recorder || recorder.state === 'inactive') return;
        // Bank the running time first: once stopped, length() no longer counts it.
        banked = length();
        recorder.stop();
      }

      function addTake(blob: Blob, ms: number, size: string) {
        // Some browsers hand back only the first bytes of a file header when no
        // sound or picture arrived; that would not play, so it is not offered.
        if (blob.size < MIN_TAKE_BYTES) return setStatus(status, 'Nothing was recorded: the browser received no sound or picture. Try again.', 'error');
        const url = URL.createObjectURL(blob);
        const name = `gruntkit-${mode}-${fileStamp()}.${extension(blob.type)}`;
        const player = h(isVideo ? 'video' : 'audio', { controls: true, src: url, preload: 'metadata' });
        player.setAttribute('aria-label', `Recording ${++count}`);
        const item = h('li', {}, player,
          h('span', { className: 'wa-note', textContent: [name, size, elapsedText(ms), formatBytes(blob.size)].filter(Boolean).join(' · ') }),
          row(downloadLink(url, name), button('Delete', () => { item.remove(); URL.revokeObjectURL(url); setStatus(status, 'Recording deleted.'); })));
        scope.add(() => URL.revokeObjectURL(url));
        takes.prepend(item);
        setStatus(status, `Recording saved in this page (${formatBytes(blob.size)}). Download it to keep it.`, 'ok');
      }

      const startButton = button(mode === 'screen' ? 'Choose what to share and record' : mode === 'webcam' ? 'Turn on camera and record' : 'Turn on microphone and record', () => void start(), 'primary');
      const pauseButton = button('Pause', () => {
        if (!recorder) return;
        if (recorder.state === 'recording') {
          banked = length();
          recorder.pause();
          setStatus(status, 'Paused.');
        } else if (recorder.state === 'paused') {
          recorder.resume();
          since = performance.now();
          setStatus(status, 'Recording.');
        }
        sync();
      });
      const stopButton = button('Stop', stop);
      function sync() {
        const busy = recorder !== undefined;
        startButton.disabled = busy;
        pauseButton.disabled = stopButton.disabled = !busy;
        pauseButton.textContent = recorder?.state === 'paused' ? 'Resume' : 'Pause';
        sharedAudio.input.disabled = mic.input.disabled = busy;
      }
      sync();
      root.append(
        row(mode === 'screen' && sharedAudio.el, mode !== 'voice' && mic.el),
        row(startButton, pauseButton, stopButton),
        elapsed, status, meter, preview,
        note('The recording is held in this page only; nothing is uploaded. It is lost when you leave or reload unless you download it.'),
        takes,
      );
      return scope.dispose;
    },
  };
}

export const screenRecorder = recorderApp('screen', {
  id: 'screen-recorder',
  name: 'Screen Recorder',
  description: 'Record a screen, window or browser tab to a video file, with optional tab sound and microphone.',
  keywords: ['screen capture', 'screencast', 'record tab', 'record window', 'video'],
  features: [
    "Record a screen, window or tab picked in the browser's share dialog",
    'Optional sound from the shared tab or screen',
    'Optional microphone, mixed with the shared sound into one track',
    'Pause and resume',
    'Live preview and running length',
    "Stops when sharing is ended from the browser's own bar",
    'Writes the length into WebM files so players can show it and seek',
    'Each take is listed to play, download or delete',
  ],
  saves: ['WebM', 'MP4'],
});

export const webcamRecorder = recorderApp('webcam', {
  id: 'webcam-recorder',
  name: 'Webcam Recorder',
  description: 'Record video from your camera, with or without sound, and download the file.',
  keywords: ['camera', 'video recording', 'record myself', 'webcam video'],
  features: [
    'Asks the camera for 1280 × 720 and takes what it offers',
    'Sound on or off',
    'Pause and resume',
    'Live preview and running length',
    'Each take shows its picture size, length and file size',
    'Writes the length into WebM files so players can show it and seek',
    'Each take is listed to play, download or delete',
  ],
  saves: ['WebM', 'MP4'],
});

export const voiceRecorder = recorderApp('voice', {
  id: 'voice-recorder',
  name: 'Voice Recorder',
  description: 'Record sound from your microphone and download it as an audio file.',
  keywords: ['microphone', 'audio recording', 'memo', 'dictation', 'record audio'],
  features: [
    'Live input level meter',
    'Pause and resume',
    'Running length while recording',
    'Writes the length into WebM files so players can show it and seek',
    'Each take is listed to play, download or delete',
  ],
  saves: ['WebM', 'M4A', 'OGG'],
});

export const webcamPhoto: WebApp = {
  id: 'webcam-photo',
  name: 'Webcam Photo',
  description: 'Take still photos with your camera and download them as PNG files.',
  category: 'media',
  keywords: ['camera', 'snapshot', 'selfie', 'picture', 'still'],
  features: [
    'Asks the camera for 1920 × 1080',
    'Mirror the preview and the photo, on at the start',
    'Optional 3-second countdown before the photo',
    'Turn the camera on and off with one button',
    'Each photo is listed with its size, to download or delete',
  ],
  saves: ['PNG'],
  mount(root) {
    const scope = new Scope();
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      root.append(h('p', { className: 'wa-status', textContent: 'This browser cannot open a camera here. The page must be served over HTTPS.', attrs: { role: 'status', 'data-state': 'error' } }));
      return scope.dispose;
    }
    const status = statusLine('The camera stays off until you press the button.');
    const preview = h('video', { muted: true, playsInline: true, hidden: true });
    preview.setAttribute('aria-label', 'Camera preview');
    const mirror = check('Mirror the picture', true);
    const delay = check('Wait 3 seconds before the photo', false);
    const takes = h('ul', { className: 'wa-takes', attrs: { 'aria-label': 'Photos' } });
    let stream: MediaStream | undefined;
    let waiting = 0;
    let count = 0;
    const off = () => {
      clearTimeout(waiting);
      stopTracks(stream);
      stream = undefined;
      preview.srcObject = null;
      preview.hidden = true;
    };
    scope.add(off);
    mirror.input.addEventListener('change', () => preview.classList.toggle('wa-mirror', mirror.input.checked));
    preview.classList.add('wa-mirror');

    const power = button('Turn on camera', async () => {
      if (stream) {
        off();
        setStatus(status, 'Camera off.');
        return sync();
      }
      power.disabled = true;
      setStatus(status, 'Waiting for permission…');
      try {
        const opened = await media.getUserMedia({ video: { width: { ideal: 1920 }, height: { ideal: 1080 } } });
        if (scope.done) return stopTracks(opened);
        stream = opened;
        preview.srcObject = opened;
        preview.hidden = false;
        await preview.play().catch(() => {});
        setStatus(status, 'Camera on.');
      } catch (error) {
        off();
        setStatus(status, explain(error, 'photo'), 'error');
      }
      sync();
    }, 'primary');

    const capture = () => {
      if (!stream || preview.videoWidth === 0) return setStatus(status, 'The camera is not ready yet.', 'error');
      const canvas = h('canvas', { width: preview.videoWidth, height: preview.videoHeight });
      const context = canvas.getContext('2d')!;
      if (mirror.input.checked) {
        context.translate(canvas.width, 0);
        context.scale(-1, 1);
      }
      context.drawImage(preview, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob || scope.done) return;
        const url = scope.url(blob);
        const name = `gruntkit-photo-${fileStamp()}-${++count}.png`;
        const item = h('li', {},
          h('img', { src: url, alt: `Photo ${count}, ${canvas.width} by ${canvas.height} pixels` }),
          h('span', { className: 'wa-note', textContent: `${name} · ${canvas.width} × ${canvas.height} · ${formatBytes(blob.size)}` }),
          row(downloadLink(url, name), button('Delete', () => { item.remove(); URL.revokeObjectURL(url); })));
        takes.prepend(item);
        setStatus(status, `Photo ${count} taken. Download it to keep it.`, 'ok');
      }, 'image/png');
    };
    const shoot = button('Take photo', () => {
      clearTimeout(waiting);
      if (!delay.input.checked) return capture();
      let left = 3;
      const step = () => {
        if (left === 0) return capture();
        setStatus(status, `Photo in ${left}…`);
        left--;
        waiting = window.setTimeout(step, 1000);
      };
      step();
    });
    function sync() {
      power.disabled = false;
      power.textContent = stream ? 'Turn off camera' : 'Turn on camera';
      shoot.disabled = !stream;
    }
    sync();
    root.append(
      row(power, shoot), row(mirror.el, delay.el), status, preview,
      note('Photos are held in this page only; nothing is uploaded.'),
      takes,
    );
    return scope.dispose;
  },
};
