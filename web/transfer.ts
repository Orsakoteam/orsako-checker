/** The call data of a plain token transfer. */
export const transferData = (to: string, amount: string) => `0xa9059cbb${to.slice(2).toLowerCase().padStart(64, "0")}${BigInt(amount).toString(16).padStart(64, "0")}`;
