import type { Sight, Thing } from "./types";

type Pending = { resolve(v: unknown): void; reject(e: Error): void; progress?: (p: number) => void };

/** Main-thread handle on the vision worker. One per page; models stay loaded between screens. */
class Vision {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private next = 1;
  private loading: Promise<void> | null = null;
  private listeners = new Set<(p: number) => void>();
  progress = 0;
  ready = false;
  backend = "";

  load(onProgress?: (p: number) => void): Promise<void> {
    if (onProgress) {
      this.listeners.add(onProgress);
      onProgress(this.progress);
    }
    this.loading ??= (async () => {
      let rewind = () => {};
      this.worker = new Worker(new URL("./vision.worker.ts", import.meta.url), {
        type: "module",
        // ?cpu on any page forces the no-GPU path, for testing.
        name: new URLSearchParams(location.search).has("cpu") ? "cpu" : "gpu",
      });
      this.worker.onmessage = ({ data }) => {
        const p = this.pending.get(data.id);
        if (!p) return;
        if ("progress" in data) return p.progress?.(data.progress);
        this.pending.delete(data.id);
        if ("error" in data) p.reject(new Error(data.error));
        else p.resolve(data.result);
      };
      this.worker.onerror = (e) => {
        for (const p of this.pending.values()) p.reject(new Error(e.message || "The vision worker stopped"));
        this.pending.clear();
      };
      // Nobody should be left standing in a lobby with a frozen loading bar.
      let watch: ReturnType<typeof setTimeout> | undefined;
      const info = (await Promise.race([
        this.ask({ kind: "load" }, [], (p) => {
          this.progress = p;
          this.listeners.forEach((l) => l(p));
          rewind();
        }),
        new Promise((_, reject) => {
          rewind = () => {
            clearTimeout(watch);
            watch = setTimeout(() => reject(new Error("Wander couldn't finish loading. Check your connection, then start again.")), 45_000);
          };
          rewind();
        }),
      ]).finally(() => clearTimeout(watch))) as { backend: string };
      this.backend = info.backend;
      this.ready = true;
    })().catch((e) => {
      this.loading = null;
      this.worker?.terminate();
      this.worker = null;
      throw e;
    });
    return this.loading.finally(() => {
      if (onProgress) this.listeners.delete(onProgress);
    });
  }

  /** Start over with a fresh worker: phones can take the graphics chip away mid-walk. */
  async restart() {
    this.worker?.terminate();
    for (const p of this.pending.values()) p.reject(new Error("Vision restarted"));
    this.pending.clear();
    this.worker = null;
    this.loading = null;
    this.ready = false;
    await this.load();
  }

  private ask(message: object, transfer: Transferable[] = [], progress?: (p: number) => void) {
    return new Promise((resolve, reject) => {
      const id = this.next++;
      this.pending.set(id, { resolve, reject, progress });
      this.worker!.postMessage({ id, ...message }, transfer);
    });
  }

  async look(source: ImageBitmapSource): Promise<Sight> {
    const at = performance.now();
    const frame = await createImageBitmap(source);
    return (await this.ask({ kind: "look", frame, at }, [frame])) as Sight;
  }

  async name(source: ImageBitmapSource): Promise<Thing[]> {
    const frame = await createImageBitmap(source);
    return (await this.ask({ kind: "name", frame }, [frame])) as Thing[];
  }
}

export const vision = new Vision();
