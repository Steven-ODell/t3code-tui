import { cpus, freemem, hostname, totalmem } from "node:os";
import { statfs } from "node:fs/promises";
import { useEffect, useState } from "react";

export function useHostHealth(path: string | undefined) {
  const [health, setHealth] = useState<{ text: string; pressure: boolean }>();
  useEffect(() => {
    setHealth(undefined);
    if (!path) return;
    let active = true;
    const cpu = () =>
      cpus().reduce(
        ([idle, total], { times }) =>
          [
            idle + times.idle,
            total + Object.values(times).reduce((a, b) => a + b, 0),
          ] as [number, number],
        [0, 0] as [number, number],
      );
    let previous: [number, number] | undefined;
    const sample = async () => {
      const current = cpu();
      const total = previous ? current[1] - previous[1] : 0;
      const percent = previous && total
        ? Math.round(100 * (1 - (current[0] - previous[0]) / total))
        : undefined;
      previous = current;
      const disk = await statfs(path).catch(() => undefined);
      if (!active) return;
      const gib = (n: number) => (n / 2 ** 30).toFixed(1);
      const ram = totalmem(),
        free = freemem();
      const available = disk && disk.bavail * disk.bsize;
      const text = [
        hostname(),
        "CPU " + (percent === undefined ? "sampling…" : percent + "%"),
        "RAM " + gib(ram - free) + "/" + gib(ram) + " GiB",
        available === undefined
          ? "Disk unavailable"
          : gib(available) + " GiB disk free",
      ].join(" · ");
      setHealth({
        text,
        pressure:
          (percent ?? 0) >= 95 ||
          free / ram < 0.05 ||
          (available !== undefined && available < 2 ** 31),
      });
    };
    void sample();
    const timer = setInterval(() => void sample(), 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [path]);
  return health;
}
