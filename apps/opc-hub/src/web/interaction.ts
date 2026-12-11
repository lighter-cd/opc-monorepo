export interface PermissionOption {
  optionId: string;
  kind?: string;
  name?: string;
}

export type FormFieldType = 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'json';

export interface FormField {
  key: string;
  type: FormFieldType;
  title?: string;
  description?: string;
  required: boolean;
  enumValues?: unknown[];
  defaultValue?: unknown;
}

const SECRET_KEY = /(token|secret|password|passwd|authorization|api[_-]?key|credential|private[_-]?key)/i;

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

export function permissionOptions(payload: unknown): PermissionOption[] {
  if (!payload || typeof payload !== 'object') return [];
  const raw = (payload as Record<string, unknown>)['options'];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    .flatMap((item) => {
      const optionId = typeof item['optionId'] === 'string' ? item['optionId'] : '';
      if (!optionId) return [];
      return [
        {
          optionId,
          ...(typeof item['kind'] === 'string' ? { kind: item['kind'] } : {}),
          ...(typeof item['name'] === 'string' ? { name: item['name'] } : {}),
        },
      ];
    });
}

function schemaProperties(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object') return {};
  const properties = (schema as Record<string, unknown>)['properties'];
  return properties && typeof properties === 'object'
    ? (properties as Record<string, unknown>)
    : {};
}

function requiredKeys(schema: unknown): Set<string> {
  if (!schema || typeof schema !== 'object') return new Set();
  const required = (schema as Record<string, unknown>)['required'];
  return new Set(
    Array.isArray(required)
      ? required.filter((item): item is string => typeof item === 'string')
      : [],
  );
}

export function formFields(schema: unknown): FormField[] {
  const required = requiredKeys(schema);
  const fields: FormField[] = [];
  for (const [key, value] of Object.entries(schemaProperties(schema))) {
    if (!value || typeof value !== 'object') continue;
    const def = value as Record<string, unknown>;
    const rawType = typeof def['type'] === 'string' ? def['type'] : 'string';
    const enumValues = Array.isArray(def['enum']) ? def['enum'] : undefined;
    const type: FormFieldType = enumValues
      ? 'enum'
      : rawType === 'number' || rawType === 'integer' || rawType === 'boolean'
        ? rawType
        : rawType === 'object' || rawType === 'array'
          ? 'json'
          : 'string';
    fields.push({
      key,
      type,
      required: required.has(key),
      ...(typeof def['title'] === 'string' ? { title: def['title'] } : {}),
      ...(typeof def['description'] === 'string' ? { description: def['description'] } : {}),
      ...(enumValues ? { enumValues } : {}),
      ...('default' in def ? { defaultValue: def['default'] } : {}),
    });
  }
  return fields;
}

export function findSecretField(schema: unknown): string | undefined {
  for (const key of Object.keys(schemaProperties(schema))) {
    if (isSecretKey(key)) return key;
  }
  return undefined;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function typeMatches(expected: unknown, value: unknown): boolean {
  if (Array.isArray(expected)) return expected.some((item) => typeMatches(item, value));
  if (typeof expected !== 'string') return true;
  if (expected === 'integer') return Number.isInteger(value);
  if (expected === 'number') return typeof value === 'number' && Number.isFinite(value);
  return typeOf(value) === expected;
}

export function validateFormContent(schema: unknown, content: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const secret = findSecretField({ properties: content });
  if (secret) errors.push(`不允许提交 secret 字段：${secret}`);

  const required = requiredKeys(schema);
  for (const key of required) {
    if (!(key in content)) errors.push(`缺少必填字段：${key}`);
  }

  const properties = schemaProperties(schema);
  for (const [key, value] of Object.entries(content)) {
    const def = properties[key];
    if (!def || typeof def !== 'object') continue;
    const expected = (def as Record<string, unknown>)['type'];
    if (expected !== undefined && !typeMatches(expected, value)) {
      errors.push(`字段类型不匹配：${key}`);
      continue;
    }
    const enumValues = (def as Record<string, unknown>)['enum'];
    if (Array.isArray(enumValues) && !enumValues.some((item) => item === value)) {
      errors.push(`字段不在可选范围内：${key}`);
    }
  }
  return errors;
}
