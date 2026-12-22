/** Worker of steady-tick.ts: posts a message every given number of milliseconds. */
self.onmessage = (event: MessageEvent<number>) => {
	setInterval(() => self.postMessage(0), event.data)
}
