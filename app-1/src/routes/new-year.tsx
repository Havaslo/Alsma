import { useEffect } from "react";

import { createFileRoute } from "@tanstack/react-router";

import { SiteHeader } from "@/components/site/SiteHeader";
import { resolveMediaUrl } from "@/lib/site/media-url";
import { usePublishedSiteContent } from "@/lib/site/useSiteContent";

function NewYearPage() {
  const content = usePublishedSiteContent("home");
  const entry = content.data?.items.find((item) => item.itemKey === "new-year");
  const title = String(entry?.content.title ?? "Новогодняя программа");
  const description = String(entry?.content.description ?? "");
  const image = String(entry?.content.image ?? "");
  const seoTitle = String(entry?.content.seoTitle || title + " — АЛСМА");
  const seoDescription = String(
    entry?.content.seoDescription || description.slice(0, 160),
  );
  const published = Boolean(entry && description.trim());

  useEffect(() => {
    document.title = seoTitle;
    const descriptionTag = document.querySelector('meta[name="description"]');
    const previousDescription = descriptionTag?.getAttribute("content") ?? "";
    const robotsTag = document.createElement("meta");
    if (published) descriptionTag?.setAttribute("content", seoDescription);
    else {
      robotsTag.name = "robots";
      robotsTag.content = "noindex";
      document.head.append(robotsTag);
    }
    return () => {
      descriptionTag?.setAttribute("content", previousDescription);
      robotsTag.remove();
    };
  }, [seoTitle, seoDescription, published]);

  return (
    <main className="min-h-screen bg-page text-page-foreground">
      <SiteHeader light staticPosition transparentAtTop={false} />
      <article className="mx-auto max-w-5xl px-5 py-12 sm:px-8">
        <h1 className="font-heading text-4xl font-semibold sm:text-6xl">
          {title}
        </h1>
        {published ? (
          <>
            {image && (
              <img
                alt=""
                className="mt-6 max-h-[60vh] w-full rounded-3xl object-cover"
                src={resolveMediaUrl(image)}
              />
            )}
            <p className="mt-8 text-lg leading-8 whitespace-pre-wrap">
              {description}
            </p>
            <a
              className="mt-8 inline-flex rounded-full bg-brand px-6 py-3 font-semibold text-brand-foreground"
              href="tel:+79867255777"
            >
              Уточнить условия по телефону
            </a>
          </>
        ) : (
          <p className="mt-6" role="status">
            {content.isPending
              ? "Загружаем программу…"
              : "Программа пока не опубликована."}
          </p>
        )}
      </article>
    </main>
  );
}

export const Route = createFileRoute("/new-year")({
  component: NewYearPage,
});
