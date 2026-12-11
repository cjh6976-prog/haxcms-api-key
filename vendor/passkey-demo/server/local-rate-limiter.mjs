export function createLocalRateLimiter(now) {
  const windows = new Map();
  let nextSweep = 0;

  return (key, limit, lifetime) => {
    const timestamp = now();
    if (timestamp >= nextSweep) {
      for (const [id, window] of windows) {
        if (window.expiresAt <= timestamp) windows.delete(id);
      }
      nextSweep = timestamp + 60_000;
    }

    let window = windows.get(key);
    if (!window || window.expiresAt <= timestamp) {
      window = { attempts: 0, expiresAt: timestamp + lifetime };
      windows.set(key, window);
    }

    window.attempts += 1;
    return window.attempts > limit ? window.expiresAt - timestamp : 0;
  };
}

