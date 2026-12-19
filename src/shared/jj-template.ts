export type JjTemplateField =
  | { type: 'string'; expr: string }
  | { type: 'json'; expr: string }
  | { type: 'raw'; expr: string }
  | { type: 'timestamp'; expr: string }
  | { type: 'array'; expr: string; itemSchema: Record<string, JjTemplateField> }
  | { type: 'stringArray'; expr: string; itemExpr: string }
  | { type: 'rawArray'; expr: string; itemExpr: string }
  | { type: 'object'; fields: Record<string, JjTemplateField> }
  | { type: 'nullable'; expr: string; valueExpr: string }
  | { type: 'optionalField'; where: string; valueExpr: string };

function buildObjectFields(fields: Record<string, JjTemplateField>): string {
  const parts: string[] = [];
  const entries = Object.entries(fields);
  for (let i = 0; i < entries.length; i++) {
    const [key, field] = entries[i];
    if (field.type === 'optionalField') {
      const prefix = i === 0 ? `"\\"${key}\\": "` : `", \\"${key}\\": "`;
      parts.push(`if(${field.where}, ${prefix} ++ ${field.valueExpr}, "")`);
    } else {
      const prefix = i === 0 ? `"\\"${key}\\": "` : `", \\"${key}\\": "`;
      parts.push(`${prefix} ++ ${buildTemplateExpr(field)}`);
    }
  }
  return parts.join(' ++ ');
}

function buildTemplateExpr(field: JjTemplateField): string {
  switch (field.type) {
    case 'string':
      return `"\\"" ++ ${field.expr} ++ "\\""`;
    case 'json':
      return `json(${field.expr})`;
    case 'raw':
      return field.expr;
    case 'timestamp':
      return `"\\"" ++ ${field.expr}.local().format("%Y-%m-%dT%H:%M:%S%:z") ++ "\\""`;
    case 'array': {
      const itemTemplate = `"{" ++ ${buildObjectFields(field.itemSchema)} ++ "}"`;
      return `"[" ++ ${field.expr}.map(|item| ${itemTemplate}).join(",") ++ "]"`;
    }
    case 'stringArray':
      return `"[" ++ ${field.expr}.map(|item| "\\"" ++ ${field.itemExpr} ++ "\\"").join(",") ++ "]"`;
    case 'rawArray':
      return `"[" ++ ${field.expr}.map(|item| ${field.itemExpr}).join(",") ++ "]"`;
    case 'object':
      return `"{" ++ ${buildObjectFields(field.fields)} ++ "}"`;
    case 'nullable':
      return `if(${field.expr}, "\\"" ++ ${field.valueExpr} ++ "\\"", "null")`;
    case 'optionalField':
      return `if(${field.where}, ${field.valueExpr}, "null")`;
  }
}

export function buildLogTemplate(schema: Record<string, JjTemplateField>): string {
  return `"{" ++ ${buildObjectFields(schema)} ++ "}\\n"`;
}

const CHANGE_ID_EXPR = 'if(divergent || hidden, change_id ++ "/" ++ change_offset, change_id)';
const CHANGE_ID_ITEM_EXPR =
  'if(item.divergent() || item.hidden(), item.change_id() ++ "/" ++ item.change_offset(), item.change_id())';

const DIFF_FILE_SCHEMA: Record<string, JjTemplateField> = {
  path: { type: 'json', expr: 'item.path().display()' },
  oldPath: {
    type: 'optionalField',
    where: 'item.status() == "renamed" || item.status() == "copied"',
    valueExpr: 'json(item.source().path().display())',
  },
  status: {
    type: 'raw',
    expr: 'if(item.status() == "removed", "\\"deleted\\"", json(item.status()))',
  },
  conflicted: { type: 'raw', expr: 'item.target().conflict()' },
  conflictSides: {
    type: 'optionalField',
    where: 'item.target().conflict()',
    valueExpr: 'item.target().conflict_side_count()',
  },
};

export const LOG_ENTRY_SCHEMA: Record<string, JjTemplateField> = {
  commit_id: { type: 'string', expr: 'commit_id' },
  change_id: { type: 'string', expr: CHANGE_ID_EXPR },
  change_id_shortest: { type: 'string', expr: 'change_id.shortest()' },
  description: { type: 'json', expr: 'description' },
  author: {
    type: 'object',
    fields: {
      name: { type: 'json', expr: 'author.name()' },
      email: { type: 'string', expr: 'author.email()' },
      timestamp: { type: 'timestamp', expr: 'author.timestamp()' },
    },
  },
  committer: {
    type: 'object',
    fields: {
      name: { type: 'json', expr: 'committer.name()' },
      email: { type: 'string', expr: 'committer.email()' },
      timestamp: { type: 'timestamp', expr: 'committer.timestamp()' },
    },
  },
  bookmarks: {
    type: 'array',
    expr: 'bookmarks',
    itemSchema: {
      name: { type: 'string', expr: 'item.name()' },
      remote: { type: 'nullable', expr: 'item.remote()', valueExpr: 'item.remote()' },
    },
  },
  tags: { type: 'stringArray', expr: 'tags', itemExpr: 'item.name()' },
  is_immutable: { type: 'raw', expr: 'immutable' },
  is_root: { type: 'raw', expr: 'root' },
  is_current_working_copy: { type: 'raw', expr: 'current_working_copy' },
  working_copies: { type: 'rawArray', expr: 'working_copies', itemExpr: 'json(item.name())' },
  is_empty: { type: 'raw', expr: 'empty' },
  is_divergent: { type: 'raw', expr: 'divergent' },
  parents: {
    type: 'array',
    expr: 'parents',
    itemSchema: {
      commit_id: { type: 'string', expr: 'item.commit_id()' },
      change_id: { type: 'string', expr: CHANGE_ID_ITEM_EXPR },
      is_immutable: { type: 'raw', expr: 'item.immutable()' },
    },
  },
  conflict: { type: 'raw', expr: 'conflict' },
  changes: {
    type: 'array',
    expr: 'self.diff().files()',
    itemSchema: DIFF_FILE_SCHEMA,
  },
};

export const LOG_ENTRY_WITH_CHANGES_SCHEMA: Record<string, JjTemplateField> = LOG_ENTRY_SCHEMA;

export const LOG_ENTRY_WITHOUT_CHANGES_SCHEMA: Record<string, JjTemplateField> = Object.fromEntries(
  Object.entries(LOG_ENTRY_SCHEMA).filter(([key]) => key !== 'changes'),
);

export const BOOKMARK_SCHEMA: Record<string, JjTemplateField> = {
  name: { type: 'string', expr: 'name' },
  remote: { type: 'nullable', expr: 'remote', valueExpr: 'remote' },
};
