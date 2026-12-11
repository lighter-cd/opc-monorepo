import { describe, expect, it } from 'vitest';
import {
  findSecretField,
  formFields,
  permissionOptions,
  validateFormContent,
} from '../src/web/interaction.js';

describe('permissionOptions', () => {
  it('keeps only options with a usable optionId', () => {
    expect(
      permissionOptions({
        options: [
          { optionId: 'accept', kind: 'allow_once', name: '允许一次' },
          { optionId: '', name: '空 ID' },
          { kind: 'reject_once' },
          { optionId: 'decline', kind: 'reject_once' },
          null,
        ],
      }),
    ).toEqual([
      { optionId: 'accept', kind: 'allow_once', name: '允许一次' },
      { optionId: 'decline', kind: 'reject_once' },
    ]);
  });

  it('returns an empty list for malformed payloads', () => {
    expect(permissionOptions(null)).toEqual([]);
    expect(permissionOptions({ options: 'nope' })).toEqual([]);
    expect(permissionOptions({})).toEqual([]);
  });
});

describe('formFields', () => {
  it('maps supported types and required flags', () => {
    const fields = formFields({
      type: 'object',
      required: ['env'],
      properties: {
        env: { type: 'string', title: '环境', description: '部署环境' },
        count: { type: 'integer', default: 2 },
        dryRun: { type: 'boolean' },
        region: { type: 'string', enum: ['cn', 'us'] },
        nested: { type: 'object' },
        list: { type: 'array' },
      },
    });
    expect(fields).toEqual([
      { key: 'env', type: 'string', required: true, title: '环境', description: '部署环境' },
      { key: 'count', type: 'integer', required: false, defaultValue: 2 },
      { key: 'dryRun', type: 'boolean', required: false },
      { key: 'region', type: 'enum', required: false, enumValues: ['cn', 'us'] },
      { key: 'nested', type: 'json', required: false },
      { key: 'list', type: 'json', required: false },
    ]);
  });
});

describe('validateFormContent', () => {
  const schema = {
    type: 'object',
    required: ['env'],
    properties: {
      env: { type: 'string' },
      count: { type: 'integer' },
      region: { type: 'string', enum: ['cn', 'us'] },
    },
  };

  it('accepts valid content', () => {
    expect(validateFormContent(schema, { env: 'prod', count: 3, region: 'cn' })).toEqual([]);
  });

  it('reports missing required fields, type mismatches and enum violations', () => {
    expect(validateFormContent(schema, { count: 3.5, region: 'eu' })).toEqual([
      '缺少必填字段：env',
      '字段类型不匹配：count',
      '字段不在可选范围内：region',
    ]);
  });

  it('rejects secret-like fields', () => {
    expect(validateFormContent(schema, { env: 'prod', apiKey: 'x' })).toContain(
      '不允许提交 secret 字段：apiKey',
    );
  });
});

describe('findSecretField', () => {
  it('finds secret-shaped property names', () => {
    expect(
      findSecretField({
        properties: {
          env: { type: 'string' },
          api_key: { type: 'string' },
        },
      }),
    ).toBe('api_key');
    expect(findSecretField({ properties: { env: { type: 'string' } } })).toBeUndefined();
  });
});
