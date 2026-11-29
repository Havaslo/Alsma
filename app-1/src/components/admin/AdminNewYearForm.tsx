import { useForm, useWatch } from "react-hook-form";

import { Form } from "@/components/Form";
import { Button } from "@/components/ui/Button";
import { TextAreaField, TextField } from "@/components/ui/FormField";
import { MediaUploadField } from "@/components/ui/MediaUploadField";
import type { SiteContentItem } from "@/lib/site/site-content-api";
import { useSaveAdminSiteContent } from "@/lib/site/useSiteContent";

export const AdminNewYearForm = ({ items }: { items?: SiteContentItem[] }) => {
  const item = items?.find((entry) => entry.itemKey === "new-year");
  const read = (key: string) => String(item?.content[key] ?? "");
  const save = useSaveAdminSiteContent();
  const form = useForm({
    defaultValues: {
      title: read("title") || "Новый год 2027 в АЛСМА",
      description: read("description"),
      image: read("image"),
      seoTitle: read("seoTitle"),
      seoDescription: read("seoDescription"),
      published: item?.status === "published",
    },
  });
  const image = useWatch({ control: form.control, name: "image" });
  return (
    <Form
      className="space-y-5 rounded-3xl border border-line p-6"
      form={form}
      onSubmit={({ published, ...content }) =>
        save.mutate({
          section: "home",
          itemKey: "new-year",
          content,
          position: 0,
          title: content.title,
          status: published ? "published" : "draft",
        })
      }
    >
      <h2 className="text-xl font-semibold">Новогодняя программа</h2>
      <p>
        Адрес страницы:{" "}
        <a className="underline" href="/new-year">
          /new-year
        </a>
      </p>
      <TextField
        label="Заголовок"
        {...form.register("title", { required: true, maxLength: 240 })}
      />
      <TextAreaField
        label="Текст программы"
        rows={10}
        {...form.register("description", { required: true })}
      />
      <TextField label="URL обложки" {...form.register("image")} />
      <MediaUploadField
        accept="image/*"
        currentUrl={image}
        label="Загрузить обложку"
        onUploaded={(asset) =>
          form.setValue("image", asset.url, { shouldDirty: true })
        }
      />
      <TextField label="SEO-заголовок" {...form.register("seoTitle")} />
      <TextAreaField
        label="SEO-описание"
        rows={3}
        {...form.register("seoDescription")}
      />
      <label className="flex items-center gap-2">
        <input type="checkbox" {...form.register("published")} />
        Опубликовать страницу
      </label>
      <Button type="submit" disabled={save.isPending}>
        Сохранить страницу
      </Button>
    </Form>
  );
};
