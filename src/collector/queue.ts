/** Consumer queue: callbacks never await disk access and errors never escape. */
export class Queue {
  private pending = Promise.resolve();
  private accepting = true;
  constructor(private readonly warn: (code: string) => void) {}
  add(work: () => Promise<void>) {
    if (!this.accepting) return;
    this.pending = this.pending.then(work).catch(() => { this.warn("observation-processing-failed"); });
  }
  async close() { this.accepting = false; await this.pending; }
}
