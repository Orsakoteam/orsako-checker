// The larger moving scenes of the normal pages.
import type { Status } from "../src/reasons/types.ts";
import { calm, el, once, play } from "./motion.ts";
import { clamp, ease, part, pendulum, scrub, whileSeen } from "./scroll.ts";
import { LABEL } from "./view.ts";

const NS = "http://www.w3.org/2000/svg";
function path(svg: Element, className: string): SVGPathElement {
  const p = document.createElementNS(NS, "path");
  p.setAttribute("class", className);
  svg.append(p);
  return p;
}
const all = (box: ParentNode, s: string) => [...box.querySelectorAll<HTMLElement>(s)];
const hush = <T extends Element>(n: T): T => {
  n.setAttribute("aria-hidden", "true");
  return n;
};

/** Puts every word in its own element. Spaces stay as text, so copying and reading aloud still work. */
function words(node: HTMLElement): HTMLElement[] {
  const made: HTMLElement[] = [];
  for (const n of [...node.childNodes]) {
    if (n.nodeType !== Node.TEXT_NODE) {
      made.push(...words(n as HTMLElement));
      continue;
    }
    n.replaceWith(...n.textContent!.split(/(\s+)/).filter(Boolean).map((t) => {
      if (!t.trim()) return document.createTextNode(" ");
      const w = el("span", { text: t, className: "w" });
      made.push(w);
      return w;
    }));
  }
  return made;
}

/** Headings swing in word by word, as if hung up. */
export function hangIn(h: HTMLElement) {
  if (calm.matches) return;
  const list = words(h);
  h.classList.add("wait");
  once(h, () => {
    h.classList.remove("wait");
    list.forEach((w, i) => play(w, [
      { transform: "translateY(-0.5em) rotate(-16deg)", opacity: 0 }, { transform: "rotate(9deg)", opacity: 1, offset: 0.35 }, { transform: "rotate(-5deg)", offset: 0.6 }, { transform: "rotate(2deg)", offset: 0.82 }, { transform: "none" },
    ], { duration: 1000, delay: i * 55, easing: "ease-in-out" }));
  }, 0.2);
}

/** Words light up one after the other while you scroll. */
export function lightUp(box: HTMLElement) {
  const list = words(box);
  scrub(box, (p) => {
    const at = part(p, 0.16, 0.6) * (list.length + 4);
    list.forEach((w, i) => (w.style.opacity = String(0.2 + 0.8 * clamp((at - i) / 4))));
  });
}

/** Digits roll to their value like a counter. */
export function rollUp(node: HTMLElement) {
  if (calm.matches) return;
  const text = node.textContent, reels: HTMLElement[] = [];
  node.replaceChildren(el("span", { text, className: "hidden" }), ...[...text].map((c) => {
    if (!/\d/.test(c)) return hush(el("span", { text: c }));
    const reel = el("span", { className: "reel" }, Array.from({ length: 10 + Number(c) + 1 }, (_, n) => el("i", { text: String(n % 10) })));
    reels.push(reel);
    return hush(el("span", { className: "digit" }, [reel]));
  }));
  once(node, () => reels.forEach((d, i) => {
    const far = `translateY(-${((d.childElementCount - 1) / d.childElementCount) * 100}%)`;
    d.style.transform = far;
    play(d, [{ transform: "none" }, { transform: far }], { duration: 1500 + i * 140, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
  }), 0.5);
}

/** Home: a price that never stands still, over a reason whose words come loose and fall. */
export function forget(box: HTMLElement) {
  const svg = box.querySelector<SVGSVGElement>(".price")!, cord = path(svg, "cord"), dot = box.querySelector<HTMLElement>(".dot")!, hold = box.querySelector<HTMLElement>(".hold")!;
  const loose = words(box.querySelector<HTMLElement>(".loose")!), day = box.querySelector<HTMLElement>(".day b")!, after = box.querySelector<HTMLElement>(".after")!;
  const COUNT = 90, y: number[] = [];
  let v = 0.5, hurry = 0, carry = 0;
  const next = () => {
    v = clamp(v + (Math.random() - 0.5) * 0.17 + (0.5 - v) * 0.05, 0.06, 0.94);
    y.push(v);
    if (y.length > COUNT) y.shift();
  };
  for (let i = 0; i < COUNT; i++) next();
  const draw = () => {
    const w = svg.clientWidth, h = svg.clientHeight, end = w * 0.94;
    cord.setAttribute("d", y.map((n, i) => `${i ? "L" : "M"}${((end * (i - carry)) / (COUNT - 1)).toFixed(1)} ${(n * h).toFixed(1)}`).join(""));
    dot.style.transform = `translate(${end - (end * carry) / (COUNT - 1)}px, ${y.at(-1)! * h}px)`;
  };
  new ResizeObserver(draw).observe(svg);
  whileSeen(box, (dt) => {
    for (carry += dt * (14 + hurry * 4); carry >= 1; carry--) next();
    draw();
  });
  if (calm.matches) return;
  scrub(box, (p, speed) => {
    hurry = Math.abs(speed);
    day.textContent = String(Math.round(1 + part(p, 0.06, 0.86) * 364));
    const floor = hold.clientHeight;
    loose.forEach((w, i) => {
      const t = part(p, 0.14 + i * 0.11, 0.42 + i * 0.11), hangs = Math.min(t / 0.45, 1), falls = Math.max((t - 0.45) / 0.55, 0), side = i % 2 ? 1 : -1;
      // First one corner lets go, then the word drops.
      w.style.transformOrigin = side > 0 ? "0 20%" : "100% 20%";
      w.style.transform = `translate(${side * falls * 26}px, ${falls ** 2 * floor}px) rotate(${side * (ease(hangs) * 24 + falls * 50)}deg)`;
    });
    after.style.opacity = String(part(p, 0.7, 0.84));
    after.style.transform = `translateY(${(1 - ease(part(p, 0.7, 0.9))) * 40}px)`;
  });
}

export type Hanging = { ticker: string; need: string; steps: { status: Status; text: string }[] };
/** Tokens on strings. The scroll turns the months, and a reason that dies drops its tag to the floor. */
export function year(box: HTMLElement, list: Hanging[], months: string[]) {
  const yard = box.querySelector<HTMLElement>(".hangers")!, clock = box.querySelector<HTMLElement>(".clock b")!, tally = box.querySelector<HTMLElement>(".clock span")!;
  const long = [0.13, 0.46, 0.22, 0.56, 0.32, 0.5, 0.18], last = months.length - 1;
  const rows = list.map((h, i) => {
    const number = el("span", { className: "n" }), word = el("em"), string = el("i"), tag = el("div", { className: "token" }, [el("b", { text: h.ticker }), number, el("small", { text: h.need }), word]), li = el("li", {}, [hush(string), hush(tag), el("span", { className: "hidden", text: `${h.ticker}: alive in ${months[0]}, ${LABEL[h.steps[last]!.status].toLowerCase()} in ${months[last]}` })]);
    li.style.left = `${2 + ((i + 0.5) / list.length) * 96}%`;
    return { h, li, string, tag, number, word, swing: pendulum(30 + i * 3, 1.7), dies: h.steps.findIndex((s) => s.status === "DEAD"), hang: long[i % long.length]!, tall: 0, was: -1 };
  });
  yard.append(...rows.map((r) => r.li));
  let high = 0, short = 1, now = -1;
  const size = () => {
    // A little room, because a tag lands on one corner.
    high = yard.clientHeight - 16;
    for (const r of rows) r.tall = r.tag.offsetHeight;
    // On a narrow screen a hanging tag has to stay above the fallen ones beside it.
    const tall = Math.max(...rows.map((r) => r.tall)), tight = (yard.clientWidth * 0.96) / rows.length < rows[0]!.tag.offsetWidth * 1.2;
    short = tight ? clamp((high - 2 * tall - 12) / high / Math.max(...rows.map((r) => r.hang)), 0.3) : 1;
  };
  // The tag speeds up, hits the floor and jumps once.
  const drop = (t: number) => (t < 0.62 ? (t / 0.62) ** 2 : 1 - 0.11 * Math.sin((Math.PI * (t - 0.62)) / 0.38));
  scrub(box, (p, speed, dt) => {
    const at = part(p, 0.05, 0.93) * (last + 0.8), step = Math.min(Math.floor(at), last);
    if (step !== now) {
      now = step;
      clock.textContent = months[step]!;
      const count = (s: Status) => list.filter((h) => h.steps[step]!.status === s).length;
      tally.textContent = (["ALIVE", "WEAKENED", "DEAD"] as const).filter(count).map((s) => `${count(s)} ${LABEL[s].toLowerCase()}`).join(", ");
    }
    let more = false;
    rows.forEach((r, i) => {
      const s = r.h.steps[step]!;
      if (r.was !== step) {
        r.number.textContent = s.text;
        r.word.textContent = LABEL[s.status];
        if (r.li.dataset["status"] !== s.status) {
          if (r.was >= 0) r.swing.push((i % 2 ? 2.6 : -2.6) * (short < 1 ? 0.45 : 1));
          r.li.dataset["status"] = s.status;
        }
        r.was = step;
      }
      const fall = r.dies < 0 ? 0 : clamp((at - r.dies) / 0.75), down = drop(fall), top = r.hang * short * high, a = r.swing.step(dt, clamp(speed * 0.05, -3, 3) * (i % 2 ? 1 : -1));
      more ||= r.swing.moving();
      r.string.style.height = `${fall ? top * (1 - 0.45 * Math.min(fall * 4, 1)) : top}px`;
      r.string.style.transform = `rotate(${a * (fall ? 1.8 : 1)}rad)`;
      const swung = fall ? 0 : a;
      r.tag.style.transform = `translate(${-Math.sin(swung) * top}px, ${top * Math.cos(swung) + (high - r.tall - top) * down}px) rotate(${swung + (i % 2 ? 1 : -1) * 0.12 * Math.min(fall * 1.6, 1)}rad)`;
    });
    return more;
  });
  // The font, the texts and the window all change these sizes.
  const seen = new ResizeObserver(() => {
    size();
    dispatchEvent(new Event("scroll"));
  });
  seen.observe(yard);
  for (const r of rows) seen.observe(r.tag);
}

/** A dark sheet that opens from a card to the whole width. */
export function openUp(box: HTMLElement) {
  const wide = () => (innerWidth < 700 ? 12 : innerWidth * 0.07);
  scrub(box, (p) => {
    const t = 1 - ease(part(p, 0.02, 0.26));
    box.style.clipPath = t ? `inset(${t * 60}px ${t * wide()}px 0 round ${t * 44}px)` : "";
  });
}

export type Order = { ticker: string; text: string; status: Status; why: string };
type Moving = Order & { node: HTMLElement; x: number; y: number; v: number; vy: number; a: number; w: number; t: number; state: "in" | "check" | "pass" | "fall" | "rest" };
/** Orders ride along a rope to our gate. The ones whose reason holds go on, the others drop. */
export function gate(box: HTMLElement, orders: Order[]) {
  const belt = box.querySelector<HTMLElement>(".belt")!, door = box.querySelector<HTMLElement>(".door")!, say = box.querySelector<HTMLElement>(".say")!, pause = box.querySelector<HTMLButtonElement>(".pause")!;
  if (calm.matches || !orders.length) {
    box.classList.add("still");
    belt.replaceChildren(el("ul", {}, orders.slice(0, 4).map((o) => {
      const m = el("li", { text: `${o.ticker}: ${LABEL[o.status].toLowerCase()}, ${o.status === "ALIVE" ? "goes on to your approval" : "stopped"}` });
      m.dataset["status"] = o.status;
      return m;
    })));
    return;
  }
  const cord = path(belt.querySelector("svg")!, "cord"), TAG = 108;
  let W = 0, H = 0, wait = 0.2, n = 0, live: Moving[] = [];
  const small = () => W < 640, size = () => (small() ? 0.74 : 1), top = () => (small() ? 46 : 60), dip = () => (small() ? 18 : 33);
  const yAt = (x: number) => {
    const q = clamp(x < W / 2 ? x / (W / 2) : (x - W / 2) / (W / 2));
    return top() + dip() * 4 * q * (1 - q);
  };
  new ResizeObserver(() => {
    W = belt.clientWidth;
    H = belt.clientHeight;
    const low = top() + dip() * 2;
    cord.setAttribute("d", `M-40 ${top()}H0Q${W / 4} ${low} ${W / 2} ${top()}Q${W * 0.75} ${low} ${W} ${top()}H${W + 40}`);
  }).observe(belt);

  function step(dt: number) {
    if (!W) return;
    wait -= dt;
    if (wait <= 0 && !live.some((m) => m.state === "in" && m.x < W * 0.14)) {
      const o = orders[n++ % orders.length]!, node = el("div", { className: "order" }, [el("b", { text: o.ticker }), el("span", { text: o.text })]);
      belt.append(node);
      live.push({ ...o, node, x: -80, y: 0, v: W * 0.3 + 80, vy: 0, a: 0.2, w: 0, t: 0, state: "in" });
      wait = 1.75;
    }
    const full = W * 0.3 + 80;
    for (const m of live) {
      const was = m.v;
      if (m.state === "in") {
        const left = W / 2 - m.x;
        m.v = Math.min(full, Math.max(left * 3.2, 24));
        if (left < 1) {
          [m.state, m.v, m.x] = ["check", 0, W / 2];
          say.textContent = `${m.ticker}: checking the reason.`;
          door.dataset["status"] = "UNKNOWN";
        }
      } else if (m.state === "check") {
        m.t += dt;
        if (m.t > 0.5 && !m.node.dataset["status"]) {
          m.node.dataset["status"] = door.dataset["status"] = m.status;
          m.node.append(el("em", { text: LABEL[m.status] }));
          say.textContent = `${m.ticker} is ${LABEL[m.status].toLowerCase()}. ${m.why}`;
          play(door, [{ transform: "scale(1.09)" }, { transform: "none" }], { duration: 420 });
          m.w += m.status === "ALIVE" ? 1.4 : 2.6;
        }
        if (m.t > 1) [m.state, m.vy, m.t] = [m.status === "ALIVE" ? "pass" : "fall", -90, 0];
      } else if (m.state === "pass") m.v = Math.min(m.v + full * 2.4 * dt, full * 1.25);
      else if (m.state === "fall") {
        m.vy += 1900 * dt;
        m.y += m.vy * dt;
        m.x += m.w * 22 * dt;
        m.a += m.w * dt * 0.9;
        const floor = H - TAG * size() - 2;
        if (m.y > floor) {
          m.y = floor;
          m.vy *= -0.3;
          m.w *= 0.35;
          if (Math.abs(m.vy) < 60) m.state = "rest";
        }
      } else m.t += dt;

      if (m.state === "rest") m.a += ((m.a > 0 ? 0.12 : -0.12) - m.a) * Math.min(dt * 12, 1);
      else if (m.state !== "fall") {
        m.x += m.v * dt;
        m.y = yAt(m.x);
        // Changing speed makes the tag swing.
        m.w += (-m.a * 62 - m.w * 3 + ((m.v - was) / dt) * 0.0075) * dt;
        m.a += m.w * dt;
      }
      m.node.style.transform = `translate(${m.x}px, ${m.y}px) rotate(${m.a}rad) scale(${size()})`;
      if (m.state === "rest") m.node.style.opacity = String(clamp(5 - m.t));
    }
    live = live.filter((m) => {
      const gone = m.x > W + 90 || (m.state === "rest" && m.t > 5);
      if (gone) m.node.remove();
      return !gone;
    });
  }
  const run = whileSeen(belt, step);
  let on = true;
  pause.hidden = false;
  pause.addEventListener("click", () => {
    run((on = !on));
    pause.textContent = on ? "Pause" : "Play";
  });
}

/** Home: our six uses as large tags on one long rope. Scrolling pulls the rope, and the tags swing with it. */
export function line(box: HTMLElement) {
  const view = box.querySelector<HTMLElement>(".view-line")!, track = box.querySelector<HTMLElement>(".track")!, cards = [...track.children] as HTMLElement[];
  if (calm.matches) return;
  const swings = cards.map((_, i) => pendulum(34 + i * 2, 2.1));
  const wide = matchMedia("(min-width: 981px) and (min-height: 620px)");
  let far = 0, x = 0, vx = 0, lastLeft = 0, going = false;
  const size = () => {
    box.classList.toggle("pin", wide.matches);
    far = Math.max(track.scrollWidth - innerWidth, 0);
    box.style.height = wide.matches ? `${innerHeight + far}px` : "";
    if (!wide.matches) track.style.transform = "";
  };
  size();
  addEventListener("resize", size);
  void document.fonts.ready.then(size);

  function swing(dt: number, pull: number) {
    let more = false;
    swings.forEach((s, i) => {
      (cards[i]!.firstElementChild as HTMLElement).style.transform = `rotate(${s.step(dt, pull)}rad)`;
      more ||= s.moving();
    });
    // The tag in the middle plays its own small scene.
    const c = innerWidth / 2, near = cards.map((k) => Math.abs(k.getBoundingClientRect().left + k.offsetWidth / 2 - c)), best = near.indexOf(Math.min(...near));
    cards.forEach((k, i) => k.classList.toggle("on", i === best));
    return more;
  }
  scrub(box, (p, _, dt) => {
    if (!box.classList.contains("pin")) return;
    const to = -far * p, v = (to - x) / dt, pull = clamp((v - vx) * 0.02 + v * 0.0055, -14, 14);
    [x, vx] = [to, v];
    track.style.transform = `translateX(${to}px)`;
    return swing(dt, -pull);
  });
  // On a phone the rope is pulled by hand.
  view.addEventListener("scroll", () => {
    if (box.classList.contains("pin") || going) return;
    going = true;
    let was = performance.now(), v = 0;
    const go = (now: number) => {
      const dt = clamp((now - was) / 1000, 0.004, 0.05), nv = (view.scrollLeft - lastLeft) / dt;
      was = now;
      lastLeft = view.scrollLeft;
      const more = swing(dt, clamp((nv - v) * 0.02 + nv * 0.005, -14, 14));
      v = nv;
      if (more || Math.abs(nv) > 1) requestAnimationFrame(go);
      else going = false;
    };
    requestAnimationFrame(go);
  }, { passive: true });
  // Keyboard users reach every tag: the page scrolls to the one that has the focus.
  track.addEventListener("focusin", (e) => {
    if (!box.classList.contains("pin") || !(e.target as Element).matches(":focus-visible")) return;
    view.scrollLeft = 0;
    const card = (e.target as Element).closest("li")!, left = clamp(card.offsetLeft + card.offsetWidth / 2 - innerWidth / 2, 0, far);
    scrollTo({ top: box.offsetTop + left, behavior: "instant" });
  });
  swing(1 / 60, 0);
}

/** Rows of large names that slide against each other. */
export function rows(box: HTMLElement) {
  const list = all(box, ".names");
  if (calm.matches) return;
  for (const ul of list) {
    const items = [...ul.children];
    for (let i = 0; i < 2; i++) ul.append(...items.map((x) => hush(x.cloneNode(true) as Element)));
  }
  scrub(box, (p, speed) => list.forEach((ul, i) => {
    const way = i % 2 ? 1 : -1, third = ul.scrollWidth / 3;
    ul.style.transform = `translateX(${way < 0 ? -p * third * 0.9 : -third + p * third * 0.9}px) skewX(${clamp(speed * 0.35 * way, -14, 14)}deg)`;
  }));
}

/** The last letters hang on strings. Pass over them and they swing. */
export function letters(box: HTMLElement) {
  if (calm.matches) return;
  const list = all(box, ".letters i"), swings = list.map((_, i) => pendulum(26 + i * 0.8, 1.5));
  whileSeen(box, (dt) => swings.forEach((s, i) => (list[i]!.style.transform = `rotate(${s.step(dt)}rad)`)));
  once(box, () => {
    swings.forEach((s, i) => s.push(1.5 + i * 0.12));
    play(list[0]!.parentElement!, [{ transform: "translateY(-70%)" }, { transform: "none" }], { duration: 900, easing: "cubic-bezier(0.34, 1.3, 0.64, 1)" });
  }, 0.15);
  const touch = (e: PointerEvent) => list.forEach((l, i) => {
    const r = l.getBoundingClientRect(), d = Math.abs(e.clientX - (r.left + r.width / 2)) / Math.max(r.width, 40);
    if (d < 1 && e.clientY < r.bottom + 30) swings[i]!.push(clamp(e.type === "pointerdown" ? 3.4 : e.movementX * 0.05, -1.6, 3.4) * (1 - d));
  });
  box.addEventListener("pointermove", touch);
  box.addEventListener("pointerdown", touch);
}

/** A cord runs down next to the steps, with a tag at its end that slides as you scroll. */
export function trail(ol: HTMLElement) {
  const items = [...ol.children] as HTMLElement[], svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "trail-cord");
  const faint = path(svg, "thread"), cord = path(svg, "cord"), tag = document.createElementNS(NS, "g"), hole = document.createElementNS(NS, "circle");
  path(tag, "tag").setAttribute("d", "M-8 -5H8L17 8V44H-17V8Z");
  hole.setAttribute("class", "hole");
  hole.setAttribute("r", "3.5");
  tag.append(hole);
  svg.append(tag);
  ol.after(hush(svg));
  const swing = pendulum(50, 2.6);
  let length = 0, end = 0, marks: number[] = [];
  const draw = (t: number, a: number) => {
    const q = cord.getPointAtLength(length * t);
    cord.style.strokeDashoffset = String(length * (1 - t));
    tag.setAttribute("transform", `translate(${q.x} ${q.y}) rotate(${(a * 180) / Math.PI})`);
    items.forEach((li, i) => li.classList.toggle("lit", q.y >= marks[i]! - 2));
  };
  new ResizeObserver(() => {
    marks = items.map((li) => li.offsetTop + 15);
    end = ol.offsetHeight - 46;
    svg.style.top = `${ol.offsetTop}px`;
    let d = `M28 0V${marks[0]}`;
    [...marks, end].forEach((y, i, a) => {
      const from = a[i - 1], side = i % 2 ? 62 : -6;
      if (from !== undefined) d += `C${side} ${from + (y - from) / 3} ${side} ${from + ((y - from) * 2) / 3} 28 ${y}`;
    });
    for (const p of [faint, cord]) p.setAttribute("d", d);
    length = cord.getTotalLength();
    cord.style.strokeDasharray = String(length);
    if (calm.matches) draw(1, 0);
  }).observe(ol);
  if (calm.matches) return;
  scrub(ol, (p, speed, dt) => {
    if (!length) return true;
    draw(part(p, 0.2, 0.78), swing.step(dt, clamp(speed * 0.5, -16, 16)));
    return swing.moving();
  });
}

/** Sheets that slide over each other. The one below shrinks back. */
export function stack(box: HTMLElement) {
  if (calm.matches) return;
  const sheets = [...box.children] as HTMLElement[];
  sheets.forEach((s, i) => {
    const next = sheets[i + 1], inside = s.firstElementChild as HTMLElement;
    if (next) scrub(next, (p) => {
      const t = part(p, 0, 0.5);
      inside.style.transform = `translateY(${t * -40}px) scale(${1 - t * 0.12})`;
      inside.style.opacity = String(1 - t * 0.75);
    });
  });
}

/** An answer that unfolds like paper, one part at a time. */
export function unfold(box: HTMLElement) {
  const parts = all(box, ".fold");
  scrub(box, (p) => parts.forEach((f, i) => {
    const t = i ? ease(part(p, 0.08 + (i - 1) * 0.38, 0.42 + (i - 1) * 0.38)) : 1;
    f.style.transform = t === 1 ? "" : `rotateX(${(1 - t) * -96}deg)`;
    f.style.setProperty("--shade", String((1 - t) * 0.5));
  }));
}

/** A private sentence is blacked out until only what we receive is left. */
export function redact(box: HTMLElement) {
  const list = words(box.querySelector<HTMLElement>(".secret")!), got = box.querySelector<HTMLElement>(".got")!;
  const keep = new Set(box.dataset["keep"]!.split(" ")), bars = list.filter((w) => !keep.has(w.textContent.replace(/[.,]/g, "")));
  list.forEach((w) => w.classList.add(bars.includes(w) ? "bar-word" : "free-word"));
  scrub(box, (p) => {
    const at = part(p, 0.08, 0.66) * (bars.length + 1.5), t = ease(part(p, 0.66, 0.84));
    bars.forEach((w, i) => w.style.setProperty("--ink-in", String(clamp((at - i) / 1.5))));
    got.style.opacity = String(t);
    got.style.transform = `translateY(${(1 - t) * 60}px)`;
  });
}

/** Lines of code light up next to the step that explains them. */
export function focusCode(box: HTMLElement) {
  if (calm.matches) return;
  const steps = all(box, ".explain > li"), lines = all(box, "pre span");
  let was = -1;
  box.classList.add("focusing");
  scrub(box, (p) => {
    const at = Math.min(Math.floor(p * steps.length), steps.length - 1);
    if (at === was) return;
    was = at;
    steps.forEach((s, i) => s.classList.toggle("lit", i === at));
    lines.forEach((l) => l.classList.toggle("lit", l.dataset["step"] === String(at)));
  });
}

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function type(node: HTMLElement, speed: number) {
  const text = node.textContent, shown = document.createTextNode(""), rest = el("span", { className: "unseen" });
  node.replaceChildren(shown, rest);
  for (let i = 1; i <= text.length; i++) {
    shown.data = text.slice(0, i);
    rest.textContent = text.slice(i);
    await nap(speed);
  }
  node.textContent = text;
}
/** A conversation or a terminal that plays itself once. Everything keeps its place, so the page does not jump. */
export function perform(box: HTMLElement) {
  if (calm.matches) return;
  const parts = [...box.children].filter((c) => c.tagName !== "FIGCAPTION") as HTMLElement[];
  parts.forEach((c) => c.classList.add("unseen"));
  once(box, async () => {
    for (const c of parts) {
      const typed = c.matches(".you, .typed") ? (c.querySelector<HTMLElement>(".type") ?? c) : undefined;
      c.classList.remove("unseen");
      play(c, [{ opacity: 0, transform: `translateY(18px) scale(0.94) rotate(${typed ? 2 : -2}deg)` }, { opacity: 1, transform: "none" }], { duration: 420, easing: "cubic-bezier(0.34, 1.4, 0.64, 1)" });
      if (typed) await type(typed, 24);
      else if (c.matches(".tool")) {
        c.classList.add("working");
        await nap(900);
        c.classList.remove("working");
        play(c, [{ transform: "scale(1.07) rotate(-1.5deg)" }, { transform: "none" }], { duration: 420 });
      }
      await nap(typed ? 350 : 620);
    }
  }, 0.25);
}

/** The words of a sentence spin like reels and stop one after the other. */
export function reels(box: HTMLElement) {
  if (calm.matches) return;
  all(box, "[data-reel]").forEach((slot, i) => {
    const final = slot.textContent, others = slot.dataset["reel"]!.split("|");
    const reel = hush(el("span", { className: "spin" }, [...others, ...others, final].map((t) => el("span", { text: t })))), n = reel.childElementCount;
    slot.replaceChildren(el("span", { text: final, className: "under" }), reel);
    slot.classList.add("spinning");
    const a = play(reel, [{ transform: "none" }, { transform: `translateY(-${((n - 1) / n) * 100}%)` }], { duration: 1300 + i * 420, delay: 250, easing: "cubic-bezier(0.2, 0.9, 0.2, 1.02)", fill: "both" })!;
    a.onfinish = () => {
      slot.classList.remove("spinning");
      slot.textContent = final;
      play(slot, [{ transform: "scale(1.08)" }, { transform: "none" }], { duration: 300 });
    };
  });
}
