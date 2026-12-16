// Names and descriptions of the clock apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const alarmClockMeta: AppMeta = {
  id: 'alarm-clock',
  name: 'Alarm Clock',
  description: 'Set an alarm for a time of day or for a number of minutes from now, and hear it ring in this tab, with snooze. Keep the tab open and the sound on.',
  category: 'utilities',
  keywords: ['online alarm', 'wake me up', 'alarm in 20 minutes', 'set an alarm', 'alarm clock online', 'snooze'],
  features: [
    'Ring at a time of day, or in 1 to 1440 minutes',
    'A time already past today rings tomorrow',
    'Snooze for 5 minutes',
    'Rings every 2 seconds for up to 5 minutes',
    'Live clock, and the time left until the alarm',
    'The clock flashes and the buttons grow while it rings',
    'Alarm time shown in the tab title',
  ],
};

export const intervalTimerMeta: AppMeta = {
  id: 'interval-timer',
  name: 'Interval Timer',
  description: 'A HIIT and Tabata timer: rounds of work and rest of the lengths you set, with a get-ready count, a beep at each change and the round number on screen.',
  category: 'utilities',
  keywords: ['tabata timer', 'hiit timer', 'workout timer', 'round timer', 'emom', 'circuit training', 'work rest'],
  features: [
    'Work 1 to 3600 s, rest 0 to 3600 s, 1 to 100 rounds and a get-ready count of 0 to 300 s',
    'Tabata 20/10 × 8, HIIT 40/20 × 10 and EMOM 60 × 10 presets',
    'Different beeps for work, rest and the end, which can be turned off',
    'Shows the phase, the round and the time left in the whole workout',
    'Pause and resume',
    'Keeps the screen on while running, where the browser allows',
    'Time left shown in the tab title',
  ],
};

export const fullscreenClockMeta: AppMeta = {
  id: 'fullscreen-clock',
  name: 'Fullscreen Clock',
  description: 'A large clock for a spare screen: the time with or without seconds, 12- or 24-hour, with the date, in your zone or any other, and a fullscreen button.',
  category: 'utilities',
  keywords: ['big clock', 'desk clock', 'digital clock', 'flip clock', 'clock screensaver', 'online clock', 'full screen clock'],
  features: [
    '12- or 24-hour, with or without seconds',
    'The full date under the time',
    'Any IANA time zone, named on the clock face',
    'Settings kept in the address, so a saved link opens the same clock',
    'Fullscreen button; the screen stays on while fullscreen',
  ],
};

export const eventCountdownMeta: AppMeta = {
  id: 'event-countdown',
  name: 'Event Countdown',
  description: 'Count down the days, hours, minutes and seconds to an event, and share it as a link: the date and name ride in the part of the address after #, which is never sent to us.',
  category: 'utilities',
  keywords: ['countdown to date', 'countdown clock', 'share countdown', 'days hours minutes until', 'wedding countdown', 'launch countdown'],
  features: [
    'Days, hours, minutes and seconds to an event',
    'Event name, date, time and an optional time zone',
    'Copy a share link that holds the event',
    'The address updates as you type, so the page itself is the link',
    'Countdown shown in the tab title',
    'Says when the event is here, or how long ago it passed',
  ],
};
