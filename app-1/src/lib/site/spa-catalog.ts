import type { ServiceSection } from "@/lib/services/services-api";

/** Stable catalogue IDs keep the links intact when an administrator renames a service. */
export const getSpaCatalogFeatures = (
  sections: readonly ServiceSection[],
  serviceIds: readonly string[],
) => {
  const services = new Map(
    sections.flatMap((section) =>
      section.services.map((service) => [service.id, service] as const),
    ),
  );

  return serviceIds.flatMap((id) => {
    const service = services.get(id);
    if (!service) return [];
    return service.variants.map((variant) => {
      const name =
        service.variants.length === 1 || variant.name === service.name
          ? service.name
          : `${service.name} — ${variant.name}`;
      const duration =
        variant.durationMin === null ? "" : ` — ${variant.durationMin} мин`;
      const price = new Intl.NumberFormat("ru-RU", {
        style: "currency",
        currency: variant.currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      }).format(Number(variant.price));
      return { id: variant.id, label: `${name}${duration} / ${price}` };
    });
  });
};
