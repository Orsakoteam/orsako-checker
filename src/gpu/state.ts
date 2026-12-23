/** asleep: can be woken. spent: today's money is used. down: it cannot start now. */
export type State = { state: "asleep" | "waking" | "ready" | "spent" | "down"; seconds?: number };
