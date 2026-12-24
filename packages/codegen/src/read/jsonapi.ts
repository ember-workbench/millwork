// The JSON:API profile on OpenAPI (plan §3.2): resource objects become entities.
import {
  ContractError,
  type Contract,
  type Field,
  type ObjectType,
  type Operation,
  type TypeRef,
} from '../ir.js'

interface Resource {
  readonly object: ObjectType
  readonly type: string
  readonly entity: string
}

function refName(type: TypeRef | undefined): string | undefined {
  if (!type) return undefined
  if (type.kind === 'ref') return type.name
  if (type.kind === 'array') return refName(type.of)
  return undefined
}

function fieldNamed(object: ObjectType | undefined, name: string): Field | undefined {
  // A name can also give an enum or a union, which has no fields.
  return object?.kind === 'object' ? object.fields.find(f => f.name === name) : undefined
}

/** A resource object: `type` with a constant, `id` and `attributes`. */
function resourceOf(object: ObjectType): Resource | undefined {
  const type = fieldNamed(object, 'type')?.constant
  if (!type || !fieldNamed(object, 'id') || !fieldNamed(object, 'attributes')) return undefined
  return { object, type, entity: object.name.replace(/Resource$/, '') || object.name }
}

/**
 * Turns JSON:API resource objects into entities, and response documents into their `data`.
 * With `force`, a contract with no resource object is an error.
 */
export function applyJsonApi(contract: Contract, force: boolean): Contract {
  const objects = [...contract.types.values()].filter((t): t is ObjectType => t.kind === 'object')
  const resources = objects.map(o => resourceOf(o)).filter(r => r !== undefined)
  if (resources.length === 0) {
    if (force) throw new ContractError('no JSON:API resource object found (type, id, attributes)')
    return contract
  }
  const byType = new Map(resources.map(r => [r.type, r]))
  const byObject = new Map(resources.map(r => [r.object.name, r]))
  const removed = new Set<string>()
  const types = new Map(contract.types)

  for (const resource of resources) {
    const { object } = resource
    removed.add(object.name)
    const attributesName = refName(fieldNamed(object, 'attributes')?.type)
    const attributes = attributesName ? (types.get(attributesName) as ObjectType) : undefined
    if (attributesName) removed.add(attributesName)
    const fields: Field[] = [fieldNamed(object, 'id')!, ...(attributes?.fields ?? [])]
    const relationshipsName = refName(fieldNamed(object, 'relationships')?.type)
    const relationships = relationshipsName
      ? (types.get(relationshipsName) as ObjectType)
      : undefined
    if (relationshipsName) removed.add(relationshipsName)
    for (const link of relationships?.fields ?? []) {
      const linkName = refName(link.type)
      const linkObject = linkName ? (types.get(linkName) as ObjectType | undefined) : undefined
      if (linkName) removed.add(linkName)
      const data = fieldNamed(linkObject, 'data')
      if (!data) continue
      const identifierName = refName(data.type)
      const identifier = identifierName ? (types.get(identifierName) as ObjectType) : undefined
      if (identifierName) removed.add(identifierName)
      const target = byType.get(fieldNamed(identifier, 'type')?.constant ?? '')
      if (!target) {
        throw new ContractError(
          `${object.name}.relationships.${link.name}: the identifier needs a "type" constant that names a resource`,
          object.source,
        )
      }
      const many = data.type.kind === 'array'
      const ref: TypeRef = { kind: 'ref', name: target.entity }
      fields.push({
        name: link.name,
        type: many ? { kind: 'array', of: ref } : ref,
        optional: true,
        nullable: !many,
        readOnly: false,
        relation: { kind: many ? 'hasMany' : 'belongsTo', target: target.entity, inverse: null },
      })
    }
    types.set(resource.entity, {
      kind: 'object',
      name: resource.entity,
      fields,
      source: object.source,
      hints: { ...object.hints, entity: 'jsonapi', resourceType: resource.type },
      ...(object.description ? { description: object.description } : {}),
    })
  }

  // A response document gives its `data`.
  const unwrap = (type: TypeRef | undefined): TypeRef | undefined => {
    const name = type?.kind === 'ref' ? type.name : undefined
    const document = name ? types.get(name) : undefined
    if (document?.kind !== 'object') return type
    const data = fieldNamed(document, 'data')
    if (!data) return type
    removed.add(document.name)
    for (const field of document.fields) {
      const inner = refName(field.type)
      if (inner && inner.startsWith(document.name)) removed.add(inner)
    }
    return data.type
  }
  const rename = (type: TypeRef | undefined): TypeRef | undefined => {
    if (!type) return type
    if (type.kind === 'array') return { kind: 'array', of: rename(type.of)! }
    if (type.kind === 'ref' && byObject.has(type.name))
      return { kind: 'ref', name: byObject.get(type.name)!.entity }
    return type
  }
  const operations: Operation[] = contract.operations.map(op => {
    const response = rename(unwrap(op.response))
    const requestBody = rename(unwrap(op.requestBody))
    return {
      ...op,
      ...(response ? { response } : {}),
      ...(requestBody ? { requestBody } : {}),
    }
  })
  // Identifier objects (`type` and `id` only) are wire plumbing, not types.
  for (const object of objects) {
    const names = object.fields
      .map(f => f.name)
      .sort()
      .join(',')
    if (names === 'id,type') removed.add(object.name)
  }
  for (const name of removed) if (!resources.some(r => r.entity === name)) types.delete(name)
  return { ...contract, kind: 'jsonapi', types, operations }
}
