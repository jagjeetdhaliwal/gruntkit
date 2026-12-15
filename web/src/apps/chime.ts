// The alarm sound and the time in the tab title, for the timers, the clocks and the game clocks: a file of its own,
// so that an app in one of those files brings none of the others' code with it.
import type { Scope } from './dom.ts';
import { namedPageTitle } from '../dom.ts';

/** A short alarm. `arm` must be called from a button press so the browser allows sound later. */
export function makeChime(scope: Scope) {
  let ctx: AudioContext | undefined;
  scope.add(() => { void ctx?.close(); });
  return {
    arm() {
      ctx ??= new AudioContext();
      ctx.resume().catch(() => {}); // rejects if the app closes before it completes
    },
    play(beeps = 3) {
      if (!ctx) return;
      const start = ctx.currentTime + 0.03;
      for (let i = 0; i < beeps; i++) {
        const at = start + i * 0.32;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.25, at + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.24);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.26);
      }
    },
    /** A soft struck bell that fades over about four seconds: a low tone and two quieter overtones, struck `strikes` times. */
    bell(strikes = 1) {
      if (!ctx) return;
      const start = ctx.currentTime + 0.03;
      for (let i = 0; i < strikes; i++) {
        const at = start + i * 2.5;
        for (const [ratio, level] of [[1, 0.18], [2.76, 0.05], [5.4, 0.02]] as const) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = 432 * ratio;
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(level, at + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 4 / ratio);
          osc.connect(gain).connect(ctx.destination);
          osc.start(at);
          osc.stop(at + 4 / ratio + 0.05);
        }
      }
    },
  };
}

/** Show the time in the tab title while an app is open, and put the title back afterwards. */
export function titleKeeper(scope: Scope) {
  const original = document.title;
  // The time goes in front of the page's name, not of the longer title written for search results.
  const named = namedPageTitle();
  scope.add(() => { document.title = original; });
  return (prefix: string | null) => { document.title = prefix === null ? original : `${prefix} · ${named}`; };
}
