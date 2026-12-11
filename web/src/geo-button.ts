// "Use my location" for the sun tools. The browser asks for the position only
// when the button is pressed; the coordinates go into the place box, rounded to
// four decimals (about 10 m), and are used on this device only.
import { h } from './dom.ts';

export function geoButton(place: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement): HTMLElement {
  const note = h('span', { className: 'hint', attrs: { role: 'status' } });
  const button = h('button', { type: 'button', className: 'btn', textContent: 'Use my location' });
  button.addEventListener('click', () => {
    if (!('geolocation' in navigator)) { note.textContent = 'This browser cannot share its location; type coordinates instead.'; return; }
    note.textContent = 'Asking the browser for your location…';
    navigator.geolocation.getCurrentPosition((position) => {
      place.value = `${position.coords.latitude.toFixed(4)}, ${position.coords.longitude.toFixed(4)}`;
      place.dispatchEvent(new Event('input', { bubbles: true }));
      note.textContent = 'Filled in from your device. It is not sent anywhere.';
    }, (error) => {
      note.textContent = error.code === error.PERMISSION_DENIED ? 'Location was not allowed; type a city or coordinates instead.' : 'Your location could not be found; type a city or coordinates instead.';
    }, { enableHighAccuracy: false, timeout: 15_000, maximumAge: 600_000 });
  });
  return h('div', { className: 'field' }, button, note);
}
