import { createFileRoute, redirect } from "@tanstack/react-router";

import { ROUTES } from "@/route-constants";

export const Route = createFileRoute("/hardware-procedures")({
  beforeLoad: () => {
    throw redirect({ to: ROUTES.spa, replace: true });
  },
});
