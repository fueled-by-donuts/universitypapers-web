import { glob } from "astro/loaders";
import { defineCollection, z } from "astro:content";

const papers = defineCollection({
  loader: glob({ base: "./src/content/papers", pattern: "**/*.md" }),
  schema: z.object({
    title: z.string(),
    summary: z.string(),
    level: z.string(),
    order: z.number(),
    pubDate: z.coerce.date(),
  }),
});

export const collections = { papers };
