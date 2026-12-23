/**
 * The Orsako mark, "Loop", drawn from two equal circles. One line comes in at the top right, runs around the first circle,
 * crosses itself and leaves at the bottom right. The two straight parts are the inner tangents of the circles.
 */
type Point = [number, number];
const C1: Point = [246, 410], C2: Point = [655, 246], MID = 191, HALF = 55, GAP = 21;
export const SIZE = { width: 655, height: 656 };

const angle = Math.atan2(C2[1] - C1[1], C2[0] - C1[0]), apart = Math.hypot(C2[0] - C1[0], C2[1] - C1[1]), spread = Math.acos((2 * MID) / apart);
const on = (c: Point, r: number, a: number): Point => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
/** The line that stays whole touches the circles here, and the line that is cut touches them there. */
const whole = angle - spread, cut = angle + spread, center: Point = [(C1[0] + C2[0]) / 2, (C1[1] + C2[1]) / 2];
const out = HALF + MID, inn = MID - HALF;

/** Where the edge of the gap, a line beside the whole strand, meets a circle. It takes the point closest to the crossing. */
function meet(c: Point, r: number, side: 1 | -1): Point {
  const n: Point = [Math.cos(whole), Math.sin(whole)], away = side * (HALF + GAP), p: Point = [center[0] + n[0] * away, center[1] + n[1] * away], d: Point = [-n[1], n[0]];
  const b = (p[0] - c[0]) * d[0] + (p[1] - c[1]) * d[1], q = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 - r * r, root = Math.sqrt(b * b - q);
  const [t] = [-b - root, -b + root].sort((x, y) => Math.abs(x) - Math.abs(y));
  return [p[0] + d[0] * t!, p[1] + d[1] * t!];
}
/** Where the edge of the gap meets a straight edge of the strand that is cut. */
function cross(edge: 1 | -1, side: 1 | -1): Point {
  const n: Point = [Math.cos(whole), Math.sin(whole)], m: Point = [Math.cos(cut), Math.sin(cut)], a = side * (HALF + GAP), b = edge * HALF, det = n[0] * m[1] - n[1] * m[0];
  return [center[0] + (a * m[1] - b * n[1]) / det, center[1] + (b * n[0] - a * m[0]) / det];
}
const p = ([x, y]: Point) => `${Number(x.toFixed(2))} ${Number(y.toFixed(2))}`;
const arc = (r: number, large: 0 | 1, sweep: 0 | 1, to: Point) => `A${r} ${r} 0 ${large} ${sweep} ${p(to)}`;

/** One path with two solid parts, in a box of 655 by 656. */
export function loopPath(): string {
  const back = whole + Math.PI, up = cut + Math.PI;
  const arm = [`M${C2[0]} ${C2[1] - out}`, arc(out, 0, 0, meet(C2, out, 1)), `L${p(cross(1, 1))}`, `L${p(on(C2, inn, up))}`, arc(inn, 0, 1, [C2[0], C2[1] - inn]), "Z"];
  const ring = [`M${p(on(C1, out, whole))}`, `L${p(on(C2, inn, back))}`, arc(inn, 0, 0, [C2[0], C2[1] + inn]), `L${C2[0]} ${C2[1] + out}`, arc(out, 0, 1, on(C2, out, back)), `L${p(on(C1, inn, whole))}`, arc(inn, 1, 0, on(C1, inn, cut)), `L${p(cross(-1, -1))}`, `L${p(meet(C1, out, -1))}`, arc(out, 1, 1, on(C1, out, whole)), "Z"];
  return arm.join("") + ring.join("");
}
/** The mark on its own. */
export const markSvg = (color: string, attributes = "") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE.width} ${SIZE.height}"${attributes}><path fill="${color}" d="${loopPath()}"/></svg>`;
/** The mark on its green field. `round` is the corner radius out of 1024. */
export const tokenSvg = (round = 0) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="${round}" fill="#49dc8f"/><path transform="translate(184.5 184)" fill="#17123f" d="${loopPath()}"/></svg>`;
