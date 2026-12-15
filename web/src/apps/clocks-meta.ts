// Names and descriptions of the clock apps, kept apart from their code (see index.ts).
import type { AppMeta } from './types.ts';

export const alarmClockMeta: AppMeta = {
  id: 'alarm-clock',
  name: 'Alarm Clock',
  description: 'Set an alarm for a time of day or for a number of minutes from now, and hear it ring in this tab, with snooze. Keep the tab open and the sound on.',
  category: 'utilities',
  keywords: ['online alarm', 'wake me up', 'alarm in 20 minutes', 'set an alarm', 'alarm clock online', 'snooze'],
};

export const intervalTimerMeta: AppMeta = {
  id: 'interval-timer',
  name: 'Interval Timer',
  description: 'A HIIT and Tabata timer: rounds of work and rest of the lengths you set, with a get-ready count, a beep at each change and the round number on screen.',
  category: 'utilities',
  keywords: ['tabata timer', 'hiit timer', 'workout timer', 'round timer', 'emom', 'circuit training', 'work rest'],
};

export const fullscreenClockMeta: AppMeta = {
  id: 'fullscreen-clock',
  name: 'Fullscreen Clock',
  description: 'A large clock for a spare screen: the time with or without seconds, 12- or 24-hour, with the date, in your zone or any other, and a fullscreen button.',
  category: 'utilities',
  keywords: ['big clock', 'desk clock', 'digital clock', 'flip clock', 'clock screensaver', 'online clock', 'full screen clock'],
};

export const eventCountdownMeta: AppMeta = {
  id: 'event-countdown',
  name: 'Event Countdown',
  description: 'Count down the days, hours, minutes and seconds to an event, and share it as a link: the date and name ride in the part of the address after #, which is never sent to us.',
  category: 'utilities',
  keywords: ['countdown to date', 'countdown clock', 'share countdown', 'days hours minutes until', 'wedding countdown', 'launch countdown'],
};
