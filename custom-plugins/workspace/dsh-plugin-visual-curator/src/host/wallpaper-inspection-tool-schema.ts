/** Structural tool parameters for wallpaper pixel inspections; the original Zod schema owns final acceptance. */
import { assertObjectJsonSchema, type JsonSchemaNode, type JsonSchemaScalar, type JsonSchemaType, type ObjectJsonSchema } from '@deepseek-ai/dsh-tools'
import * as z from 'zod'
import { CuratorError } from '../shared/errors.ts'
import { jsonSchema, type Json } from '../shared/model.ts'

interface InspectionSchemaNode {
  type?: JsonSchemaType | JsonSchemaType[] | undefined
  properties?: Record<string, InspectionSchemaNode> | undefined
  required?: string[] | undefined
  items?: InspectionSchemaNode | undefined
  additionalProperties?: boolean | undefined
  enum?: JsonSchemaScalar[] | undefined
  const?: JsonSchemaScalar | undefined
  oneOf?: InspectionSchemaNode[] | undefined
  anyOf?: InspectionSchemaNode[] | undefined
  not?: InspectionSchemaNode | undefined
  description?: string | undefined
  title?: string | undefined
  default?: Json | undefined
  examples?: Json | undefined
}

const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()])
const inspectionSchemaNode: z.ZodType<InspectionSchemaNode> = z.lazy(() => z.strictObject({
  type: z.union([z.enum(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']), z.array(z.enum(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'])).min(2)]).optional(),
  properties: z.record(z.string(), inspectionSchemaNode).optional(), required: z.array(z.string()).optional(),
  items: inspectionSchemaNode.optional(), additionalProperties: z.boolean().optional(),
  enum: z.array(scalar).optional(), const: scalar.optional(),
  oneOf: z.array(inspectionSchemaNode).min(2).optional(), anyOf: z.array(inspectionSchemaNode).min(2).optional(),
  not: inspectionSchemaNode.optional(), pattern: z.string().optional(),
  description: z.string().optional(), title: z.string().optional(), default: jsonSchema.optional(), examples: jsonSchema.optional(),
  $schema: z.string().optional(), minimum: z.number().optional(), maximum: z.number().optional(),
  exclusiveMinimum: z.number().optional(), exclusiveMaximum: z.number().optional(),
  minLength: z.number().optional(), maxLength: z.number().optional(), minItems: z.number().optional(), maxItems: z.number().optional(),
}))

function disjointInspectionAlternatives(branches: readonly JsonSchemaNode[]) {
  return branches.every((branch, index) => branches.slice(0, index).every(other => {
    if (branch.type !== undefined && other.type !== undefined && branch.type !== other.type) return true
    if (branch.type !== 'object' || other.type !== 'object') return false
    return Object.entries(branch.properties ?? {}).some(([key, property]) => {
      if (!branch.required?.includes(key) || !other.required?.includes(key)) return false
      const alternative = other.properties?.[key]
      if (!alternative) return false
      const values = property.const === undefined ? property.enum : [property.const]
      const otherValues = alternative.const === undefined ? alternative.enum : [alternative.const]
      return values !== undefined && otherValues !== undefined && values.every(value => !otherValues.includes(value))
    })
  }))
}

function projectInspectionNode(node: InspectionSchemaNode): JsonSchemaNode {
  const annotations = {
    ...(node.description === undefined ? {} : { description: node.description }),
    ...(node.title === undefined ? {} : { title: node.title }),
    ...(node.default === undefined ? {} : { default: node.default }),
    ...(node.examples === undefined ? {} : { examples: node.examples }),
  }
  const alternatives = node.oneOf ?? node.anyOf
  if (Array.isArray(node.type)) return { ...annotations, oneOf: node.type.map(type => projectInspectionNode({ ...node, type })) }
  if (alternatives) {
    if (node.oneOf && node.anyOf) throw new CuratorError('configuration-required', 'wallpaper-source-inspection', 'The inspection output schema has unsupported overlapping alternatives.')
    const branches = alternatives.map(projectInspectionNode)
    if (node.anyOf && !disjointInspectionAlternatives(branches)) {
      throw new CuratorError('configuration-required', 'wallpaper-source-inspection', 'Inspection union alternatives must have disjoint required discriminator values or JSON types.')
    }
    return { ...annotations, oneOf: branches }
  }
  return {
    ...annotations,
    ...(node.type === undefined ? {} : { type: node.type }),
    ...(node.properties === undefined ? {} : { properties: Object.fromEntries(Object.entries(node.properties).filter(([, value]) => value.not === undefined || Object.keys(value.not).length > 0).map(([key, value]) => [key, projectInspectionNode(value)])) }),
    ...(node.required === undefined ? {} : { required: node.required }),
    ...(node.items === undefined ? {} : { items: projectInspectionNode(node.items) }),
    ...(node.additionalProperties === undefined ? {} : { additionalProperties: node.additionalProperties }),
    ...(node.enum === undefined ? {} : { enum: node.enum }),
    ...(node.const === undefined ? {} : { const: node.const }),
  }
}

/** Keep required fields, crop identities and discriminator values in the native submission tool. Numeric, length and geometry refinements remain enforced by the unchanged owner schema.
 * @param schema Actual frozen Zod schema used to parse this source measurement or framing response.
 * @returns The supported structural tool schema; unsupported schema constructs fail before model dispatch.
 */
export function wallpaperInspectionToolSchema(schema: z.ZodType): ObjectJsonSchema {
  return visualEvidenceToolSchema(z.toJSONSchema(schema, { unrepresentable: 'any', io: 'output' }))
}

/** @param schema Frozen provider JSON schema. @returns Native structural parameters; the owning decoder retains refinements and semantic acceptance. */
export function visualEvidenceToolSchema(schema: unknown): ObjectJsonSchema {
  const source = inspectionSchemaNode.parse(schema)
  const projected = projectInspectionNode(source)
  assertObjectJsonSchema(projected)
  return projected
}
