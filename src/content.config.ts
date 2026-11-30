import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

// Chirpy 시절 글은 categories/tags 가 문자열 하나이거나 비어 있는 경우가 섞여 있다
const stringList = z
  .union([z.array(z.string()), z.string(), z.null()])
  .optional()
  .transform((v) => (v == null ? [] : Array.isArray(v) ? v : v.split(/\s+/).filter(Boolean)));

// 기존 Chirpy 주소(/posts/:title/)를 유지하려고 파일명에서 날짜 접두사를 뗀 값을 id 로 쓴다
const blog = defineCollection({
  loader: glob({
    pattern: ['**/*.md', '!jungle/PintOS/2024-03-04-pintos_thread_3.md'],
    base: './src/content/blog',
    generateId: ({ entry }) =>
      entry.split('/').pop()!.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.md$/, ''),
  }),
  schema: z.object({
    title: z.string(),
    date: z.coerce.date(),
    categories: stringList,
    tags: stringList,
    pin: z.boolean().nullish(),
    image: z.any().optional(),
  }),
});

const portfolio = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/portfolio' }),
  schema: z.object({
    title: z.string(),
    company: z.string(),
    period: z.string(),
    order: z.number(),
    group: z.enum(['project', 'troubleshooting']).default('project'),
    summary: z.array(z.string()),
    tags: z.array(z.string()).default([]),
  }),
});

export const collections = { blog, portfolio };
