/** The GPUs we follow. `akash` is how Akash names the same card. */
export type Gpu = { slug: string; ticker: string; name: string; akash?: { model: string; ram: string } };
export const GPUS: readonly Gpu[] = [
  { slug: "h100", ticker: "H100", name: "NVIDIA H100", akash: { model: "h100", ram: "80Gi" } },
  { slug: "h200", ticker: "H200", name: "NVIDIA H200", akash: { model: "h200", ram: "141Gi" } },
  { slug: "a100", ticker: "A100", name: "NVIDIA A100", akash: { model: "a100", ram: "80Gi" } },
  { slug: "pro6000", ticker: "PRO6000", name: "NVIDIA RTX PRO 6000", akash: { model: "pro6000se", ram: "96Gi" } },
  { slug: "rtx5090", ticker: "RTX5090", name: "NVIDIA RTX 5090", akash: { model: "rtx5090", ram: "32Gi" } },
  { slug: "rtx4090", ticker: "RTX4090", name: "NVIDIA RTX 4090", akash: { model: "rtx4090", ram: "24Gi" } },
];
/** Enough of these are on Akash, for long enough, to judge a reason by. */
export const JUDGED = ["h100", "a100", "pro6000"];
/** Every GPU on Akash together. */
export const ALL = "all";

const letters = (s: string) => s.toLowerCase().replace(/nvidia|geforce|[^a-z0-9]/g, "");
/** Understands "H100", "nvidia h100", "RTX 4090" and "4090". */
export const gpuBy = (text: string): Gpu | undefined => {
  const q = letters(text.replace(/^gpu:/, ""));
  return q ? GPUS.find((g) => [g.slug, letters(g.ticker), letters(g.name)].includes(q) || letters(g.name).replace(/^rtx/, "") === q) : undefined;
};

/** What we rent out ourselves: the cards above and four whose price on Akash we do not follow. */
export const FOR_RENT: readonly Gpu[] = [
  ...GPUS,
  { slug: "b200", ticker: "B200", name: "NVIDIA B200" },
  { slug: "l40s", ticker: "L40S", name: "NVIDIA L40S" },
  { slug: "a40", ticker: "A40", name: "NVIDIA A40" },
  { slug: "a6000", ticker: "A6000", name: "NVIDIA RTX A6000" },
];
