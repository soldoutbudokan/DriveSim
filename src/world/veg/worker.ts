/**
 * Tree-variant worker: grows and meshes one variant per message and posts
 * the geometry back as transferable typed arrays (see veg/variant.ts).
 */

import { generateVariant, packVariant, type VariantKey } from './variant';

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<VariantKey>) => void) | null;
  postMessage(data: unknown, transfer: Transferable[]): void;
};

ctx.onmessage = (e) => {
  const { data, transfer } = packVariant(generateVariant(e.data));
  ctx.postMessage(data, transfer);
};
