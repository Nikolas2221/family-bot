export interface RateLimiterOptions {
  maxRequests: number;
  windowMs: number;
}

export class RateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private timestamps: number[] = [];
  private queue: Array<() => void> = [];
  private timer?: ReturnType<typeof setTimeout>;

  constructor(options: RateLimiterOptions) {
    this.maxRequests = Math.max(1, Number(options.maxRequests) || 1);
    this.windowMs = Math.max(1000, Number(options.windowMs) || 60000);
  }

  async acquire(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.queue.length >= 10) throw Error('Majestic API queue is full');
    return new Promise((resolve, reject) => {
      const admit = () => {
        signal.removeEventListener('abort', abort);
        resolve();
      };
      const abort = () => {
        const index = this.queue.indexOf(admit);
        if (index !== -1) this.queue.splice(index, 1);
        if (!this.queue.length && this.timer) {
          clearTimeout(this.timer);
          this.timer = undefined;
        }
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      this.queue.push(admit);
      if (!this.timer) this.tick();
    });
  }

  private tick(): void {
    this.timer = undefined;
    const now = Date.now();
    this.timestamps = this.timestamps.filter(timestamp => now - timestamp < this.windowMs);
    while (this.queue.length && this.timestamps.length < this.maxRequests) {
      this.timestamps.push(now);
      this.queue.shift()!();
    }
    if (this.queue.length) this.timer = setTimeout(() => this.tick(), Math.max(1, this.timestamps[0]! + this.windowMs - now));
  }
}
