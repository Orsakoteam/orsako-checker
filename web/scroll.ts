// Motion that follows the scroll position, and loops that run only while their place is on the screen.
import { calm } from "./motion.ts";

export const clamp = (n: number, low = 0, high = 1) => Math.min(Math.max(n, low), high);
/** The part of the way between two points, from 0 to 1. */
export const part = (p: number, from: number, to: number) => clamp((p - from) / (to - from));
export const ease = (t: number) => 1 - (1 - t) ** 3;

/** `p` goes from 0 to 1. `speed` is in pixels per frame. Return true to be called again without scrolling. */
type Run = (p: number, speed: number, dt: number) => boolean | void;
type Track = { box: HTMLElement; run: Run; at: number | undefined; near: boolean };
const tracks: Track[] = [];
let speed = 0, last = 0, frame = 0, before = 0;

const watch = new IntersectionObserver((entries) => {
  for (const e of entries) for (const t of tracks) if (t.box === e.target) t.near = e.isIntersecting;
  wake();
}, { rootMargin: "15% 0px" });

function tick(now: number) {
  const dt = Math.min(Math.max((now - before) / 1000, 1 / 240), 0.05), steps = dt * 60, follow = (k: number) => 1 - (1 - k) ** steps;
  before = now;
  speed += ((scrollY - last) / steps - speed) * follow(0.25);
  last = scrollY;
  const live = tracks.filter((t) => t.near), h = innerHeight;
  // All measuring comes before all changes, so the browser lays the page out once.
  const boxes = live.map((t) => t.box.getBoundingClientRect());
  let busy = Math.abs(speed) > 0.02;
  live.forEach((t, i) => {
    const r = boxes[i]!, pinned = t.box.classList.contains("pin");
    const want = clamp(pinned ? -r.top / Math.max(r.height - h, 1) : (h - r.top) / (h + r.height));
    t.at ??= want;
    t.at = Math.abs(want - t.at) < 0.0004 ? want : t.at + (want - t.at) * follow(0.2);
    if (t.run(t.at, speed, dt) || t.at !== want) busy = true;
  });
  frame = busy ? requestAnimationFrame(tick) : 0;
}
function wake() {
  if (frame) return;
  before = performance.now();
  last = scrollY;
  frame = requestAnimationFrame(tick);
}
addEventListener("scroll", wake, { passive: true });
addEventListener("resize", wake);

/** With reduced motion nothing follows the scroll: the scene is shown once, finished. */
export function scrub(box: HTMLElement, run: Run) {
  if (calm.matches) return void run(1, 0, 1 / 60);
  tracks.push({ box, run, at: undefined, near: false });
  watch.observe(box);
}

/** Calls `step` for every frame while the box is on the screen. Returns a switch to pause it. */
export function whileSeen(box: Element, step: (dt: number) => void) {
  let seen = false, on = true, id = 0, was = 0;
  const loop = (now: number) => {
    step(Math.min((now - was) / 1000, 0.05));
    was = now;
    id = requestAnimationFrame(loop);
  };
  const update = () => {
    const run = seen && on && !calm.matches;
    if (run && !id) {
      was = performance.now();
      id = requestAnimationFrame(loop);
    } else if (!run) {
      cancelAnimationFrame(id);
      id = 0;
    }
  };
  new IntersectionObserver((e) => {
    seen = e.at(-1)!.isIntersecting;
    update();
  }).observe(box);
  return (next: boolean) => {
    on = next;
    update();
  };
}

/** Something that hangs and swings back to rest. */
export function pendulum(stiff = 60, loss = 3.2) {
  let a = 0, v = 0;
  return {
    push: (by: number) => void (v += by),
    step(dt: number, pull = 0) {
      v += (-a * stiff - v * loss + pull) * dt;
      a = clamp(a + v * dt, -1.1, 1.1);
      return a;
    },
    moving: () => Math.abs(a) + Math.abs(v) > 0.004,
  };
}
