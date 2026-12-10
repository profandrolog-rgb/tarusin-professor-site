import { describe, expect, it } from "vitest";
import { installSessionLockRecovery, type LockManagerLike } from "@/lib/sessionLockRecovery";

/** Упрощённый менеджер замков: один держатель, очередь, signal и steal. */
function fakeLocks() {
  type Waiter = { start: () => void; cancel: (e: unknown) => void };
  const held = new Map<string, { release: (e?: unknown) => void }>();
  const queue = new Map<string, Waiter[]>();
  const abortError = () => Object.assign(new Error("signal is aborted without reason"), { name: "AbortError" });
  const steals: string[] = [];
  const manager: LockManagerLike = {
    request(name, optionsOrCallback, callback) {
      const options = typeof optionsOrCallback === "function" ? {} : optionsOrCallback;
      const fn = (typeof optionsOrCallback === "function" ? optionsOrCallback : callback)!;
      return new Promise((resolve, reject) => {
        const start = () => {
          let done = false;
          held.set(name, { release: (e) => { if (!done) { done = true; reject(e); } } });
          Promise.resolve().then(() => fn({ name })).then(
            (v) => { if (done) return; done = true; held.delete(name); resolve(v); queue.get(name)?.shift()?.start(); },
            (e) => { if (done) return; done = true; held.delete(name); reject(e); queue.get(name)?.shift()?.start(); },
          );
        };
        if (options.steal) {
          steals.push(name);
          held.get(name)?.release(abortError());
          start();
          return;
        }
        if (!held.has(name)) return start();
        const waiter: Waiter = { start, cancel: reject };
        queue.set(name, [...(queue.get(name) ?? []), waiter]);
        options.signal?.addEventListener("abort", () => {
          const list = queue.get(name) ?? [];
          if (!list.includes(waiter)) return;
          queue.set(name, list.filter((w) => w !== waiter));
          reject(abortError());
        });
      });
    },
  };
  return { manager, steals };
}

const LOCK = "lock:sb-api2-auth-token";

describe("замок сессии между вкладками", () => {
  it("свободный замок берётся сразу, без отбора", async () => {
    const { manager, steals } = fakeLocks();
    installSessionLockRecovery(manager, 30);
    await expect(manager.request(LOCK, { mode: "exclusive", signal: new AbortController().signal }, async () => "ok")).resolves.toBe("ok");
    expect(steals).toEqual([]);
  });

  it("зависшая вкладка не блокирует вход: замок забирается после ожидания", async () => {
    const { manager, steals } = fakeLocks();
    // «Зависшая вкладка» взяла замок до установки защиты и не отпускает его.
    void manager.request(LOCK, () => new Promise(() => {})).catch(() => {});
    installSessionLockRecovery(manager, 30);
    let runs = 0;
    const result = await manager.request(LOCK, { mode: "exclusive", signal: new AbortController().signal }, async () => { runs++; return "вошёл"; });
    expect(result).toBe("вошёл");
    expect(runs).toBe(1);
    expect(steals).toEqual([LOCK]);
  });

  it("короткая занятость замка пережидается без отбора", async () => {
    const { manager, steals } = fakeLocks();
    installSessionLockRecovery(manager, 200);
    const first = manager.request(LOCK, {}, () => new Promise((r) => setTimeout(() => r("первый"), 20)));
    const second = manager.request(LOCK, {}, async () => "второй");
    await expect(first).resolves.toBe("первый");
    await expect(second).resolves.toBe("второй");
    expect(steals).toEqual([]);
  });

  it("если замок отобрали у идущей операции, её результат не теряется", async () => {
    const { manager } = fakeLocks();
    installSessionLockRecovery(manager, 1000);
    const slow = manager.request(LOCK, {}, () => new Promise((r) => setTimeout(() => r("доделано"), 30)));
    await Promise.resolve();
    void manager.request(LOCK, { steal: true }, async () => "чужой").catch(() => {});
    await expect(slow).resolves.toBe("доделано");
  });

  it("чужие замки и запросы ifAvailable не затрагиваются", async () => {
    const { manager, steals } = fakeLocks();
    void manager.request("other-lock", () => new Promise(() => {})).catch(() => {});
    installSessionLockRecovery(manager, 20);
    const ctrl = new AbortController();
    const waiting = manager.request("other-lock", { signal: ctrl.signal }, async () => "x");
    setTimeout(() => ctrl.abort(), 50);
    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    expect(steals).toEqual([]);
  });
});
