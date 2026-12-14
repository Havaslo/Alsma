import assert from "node:assert/strict";
import test from "node:test";

import { getSpaCatalogFeatures } from "../src/lib/site/spa-catalog.ts";

const service = (overrides = {}) => ({
  id: "mask",
  name: "Маска для лица",
  variants: [
    {
      id: "mask-15",
      name: "Маска для лица",
      price: "1000",
      currency: "RUB",
      durationMin: 15,
    },
  ],
  ...overrides,
});
const sections = (...services) => [{ services }];
const plain = (value) => value.replace(/\s/g, " ");

test("catalogue edits update the summary without a separate price or name copy", () => {
  const before = getSpaCatalogFeatures(sections(service()), ["mask"]);
  assert.equal(plain(before[0].label), "Маска для лица — 15 мин / 1 000 ₽");
  const renamed = service({
    name: "Новый уход",
    variants: [
      {
        id: "mask-15",
        name: "Уход",
        price: "1250.50",
        currency: "RUB",
        durationMin: 25,
      },
    ],
  });
  const after = getSpaCatalogFeatures(sections(renamed), ["mask"]);
  assert.equal(plain(after[0].label), "Новый уход — 25 мин / 1 250,5 ₽");
});

test("only linked services returned by the public catalogue are advertised", () => {
  assert.deepEqual(getSpaCatalogFeatures([], ["mask"]), []);
  assert.deepEqual(
    getSpaCatalogFeatures(sections(service({ id: "unrelated" })), ["mask"]),
    [],
  );
  assert.deepEqual(
    getSpaCatalogFeatures(sections(service({ variants: [] })), ["mask"]),
    [],
  );
});

test("repeated placements are deduplicated and every available variant keeps its duration", () => {
  const item = service({
    variants: [
      {
        id: "short",
        name: "Короткий",
        price: 1000,
        currency: "RUB",
        durationMin: 15,
      },
      {
        id: "long",
        name: "Длинный",
        price: 2000,
        currency: "RUB",
        durationMin: 30,
      },
    ],
  });
  const result = getSpaCatalogFeatures(
    [...sections(item), ...sections(item)],
    ["mask"],
  );
  assert.equal(result.length, 2);
  assert.deepEqual(
    result.map((x) => x.id),
    ["short", "long"],
  );
  assert.match(result[0].label, /Короткий — 15 мин/);
  assert.match(result[1].label, /Длинный — 30 мин/);
});
