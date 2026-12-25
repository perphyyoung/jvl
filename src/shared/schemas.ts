import { z } from 'zod';

export const JjBookmarkSchema = z.object({
  name: z.string(),
  remote: z.string().nullable().optional(),
});

export const CommitParentSchema = z.object({
  commit_id: z.string(),
  change_id: z.string(),
  is_immutable: z.boolean().optional(),
});

export const JjFileChangeSchema = z.object({
  path: z.string().transform((value) => value.replace(/\\/g, '/')),
  oldPath: z
    .string()
    .transform((value) => value.replace(/\\/g, '/'))
    .optional(),
  status: z.enum(['modified', 'added', 'renamed', 'copied', 'deleted']),
  conflicted: z.boolean().optional(),
  conflictSides: z.number().optional(),
});

export const JjLogEntrySchema = z.object({
  commit_id: z.string(),
  change_id: z.string(),
  change_id_shortest: z.string().optional(),
  description: z.string(),
  author: z.object({
    name: z.string(),
    email: z.string(),
    timestamp: z.string(),
  }),
  committer: z.object({
    name: z.string(),
    email: z.string(),
    timestamp: z.string(),
  }),
  parents: z.array(CommitParentSchema),
  bookmarks: z.array(JjBookmarkSchema).default([]),
  tags: z.array(z.string()).optional(),
  working_copies: z.array(z.string()).optional(),
  is_current_working_copy: z.boolean().optional(),
  is_immutable: z.boolean().optional(),
  is_root: z.boolean().optional(),
  is_empty: z.boolean().optional(),
  is_divergent: z.boolean().optional(),
  conflict: z.boolean().optional(),
  changes: z.array(JjFileChangeSchema).optional(),
});

export const CommitDetailsMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('draft'), payload: z.object({ description: z.string() }) }),
  z.object({ type: z.literal('save'), payload: z.object({ description: z.string() }) }),
  z.object({ type: z.literal('revert') }),
  z.object({ type: z.literal('openFile'), payload: z.object({ path: z.string(), status: z.string().optional() }) }),
]);

export type CommitDetailsMessage = z.infer<typeof CommitDetailsMessageSchema>;

export const LineHistoryMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({ type: z.literal('openEntry'), payload: z.object({ sha: z.string().min(1) }) }),
]);

export type LineHistoryMessage = z.infer<typeof LineHistoryMessageSchema>;
