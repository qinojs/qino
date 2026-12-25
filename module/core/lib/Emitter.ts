import type { StandardSchema } from "./StandardSchema.ts";

type Listener<T> = (data: T) => void | Promise<void>;

/** An emitter's events by name: what each means and its payload. ai only considers described ones. */
export type EventDecls = Record<string, { description?: string; data: StandardSchema<unknown> }>;

/** Payload types of declared events; undeclared (module) events stay untyped. */
// deno-lint-ignore no-explicit-any
export type EventsOf<D extends EventDecls> = { [K in keyof D]: D[K]["data"] extends StandardSchema<infer T> ? T : never } & { [name: string]: any };

/** Typed event hub: `fire` awaits listeners in order. By default a throwing listener stops the chain —
 * modules throw `Output`/`Redirect` to answer a request. */
export class Emitter<Events extends Record<string, unknown>> {
    /** The events this class fires. */
    static events: EventDecls = {};

    #events: { [K in keyof Events]?: Listener<Events[K]>[] } = {};

    // `signal`: abort removes the listener (used on module unlink).
    on<K extends string & keyof Events>(name: K, fn: Listener<Events[K]>, opts?: { signal?: AbortSignal }): void {
        const signal = opts?.signal;
        if (signal?.aborted) return;
        (this.#events[name] ??= []).push(fn);
        signal?.addEventListener("abort", () => {
            const list = this.#events[name]!, i = list.indexOf(fn);
            if (i !== -1) this.#events[name] = list.toSpliced(i, 1); // a copy: fire() may be walking the list
        }, { once: true });
    }

    /** Fire listeners in order and return the (possibly changed) event.
     * With onError, report each listener failure and continue with the next listener. */
    async fire<K extends string & keyof Events>(
        name: K, data: Events[K] = {} as Events[K], opts?: { onError?: (error: unknown) => void },
    ): Promise<Events[K]> {
        const list = this.#events[name];
        if (list) for (const fn of list) {
            try {
                const r = fn(data);
                if (r) await r; // sync listeners cost no tick
            } catch (error) {
                if (!opts?.onError) throw error;
                await opts.onError(error);
            }
        }
        return data;
    }
}
