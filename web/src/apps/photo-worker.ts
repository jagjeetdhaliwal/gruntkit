// Runs the photo editor's edit stack off the main thread, so sliders stay
// responsive and a full-size export does not freeze the page.
import { createPhotoHost, type Request } from './photo-stack.ts';

const handle = createPhotoHost((reply, transfer) => self.postMessage(reply, { transfer }));
self.onmessage = (event: MessageEvent<Request>) => { void handle(event.data); };
