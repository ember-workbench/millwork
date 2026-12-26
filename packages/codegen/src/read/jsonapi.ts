// The JSON:API profile on OpenAPI (plan §3.2): resource objects become entities.
import {
  ContractError,
  objectsOf,
  type Contract,
  type Field,
  type NamedType,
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

type Types = Map<string, NamedType>

/** The object of a type (`Order` or a list of `Order`), or `undefined`. */
function objectIn(types: Types, type: TypeRef | undefined): ObjectType | undefined {
  const name = refName(type)
  const target = name === undefined ? undefined : types.get(name)
  return target?.kind === 'object' ? target : undefined
}

/** The state of one conversion. */
class Conversion {
  readonly types: Types
  /** The names of the wire plumbing: the types that no output needs. */
  readonly removed = new Set<string>()
  private readonly byType: ReadonlyMap<string, Resource>
  private readonly byObject: ReadonlyMap<string, Resource>

  constructor(
    contract: Contract,
    readonly resources: readonly Resource[],
  ) {
    this.types = new Map(contract.types)
    this.byType = new Map(resources.map(r => [r.type, r]))
    this.byObject = new Map(resources.map(r => [r.object.name, r]))
  }

  /** The object that a part of a wire document names. The name is plumbing. */
  private part(field: Field | undefined): ObjectType | undefined {
    const name = refName(field?.type)
    if (name) this.removed.add(name)
    return objectIn(this.types, field?.type)
  }

  /** The resource that the identifier in `data` names. */
  private targetOf(object: ObjectType, link: Field, data: Field): Resource {
    const type = fieldNamed(this.part(data), 'type')?.constant ?? ''
    const target = this.byType.get(type)
    if (target) return target
    throw new ContractError(
      `${object.name}.relationships.${link.name}: the identifier needs a "type" constant that names a resource`,
      object.source,
    )
  }

  /** The relation field of one relationship, or none when the relationship has no `data`. */
  private relationOf(object: ObjectType, link: Field): Field[] {
    const data = fieldNamed(this.part(link), 'data')
    if (!data) return []
    const { entity } = this.targetOf(object, link, data)
    const many = data.type.kind === 'array'
    const ref: TypeRef = { kind: 'ref', name: entity }
    return [
      {
        name: link.name,
        type: many ? { kind: 'array', of: ref } : ref,
        optional: true,
        nullable: !many,
        readOnly: false,
        relation: { kind: many ? 'hasMany' : 'belongsTo', target: entity, inverse: null },
      },
    ]
  }

  /** Puts the entity of a resource object into the types: its id, attributes and relations. */
  addEntity({ object, type, entity }: Resource): void {
    this.removed.add(object.name)
    const attributes = this.part(fieldNamed(object, 'attributes'))
    const relationships = this.part(fieldNamed(object, 'relationships'))
    const links = relationships?.fields ?? []
    this.types.set(entity, {
      kind: 'object',
      name: entity,
      fields: [
        fieldNamed(object, 'id')!,
        ...(attributes?.fields ?? []),
        ...links.flatMap(link => this.relationOf(object, link)),
      ],
      source: object.source,
      hints: { ...object.hints, entity: 'jsonapi', resourceType: type },
      ...(object.description ? { description: object.description } : {}),
      ...(attributes?.logic ? { logic: attributes.logic } : {}),
    })
  }

  /** The `data` of a response document. Another type stays as it is. */
  private unwrap(type: TypeRef | undefined): TypeRef | undefined {
    const document = type?.kind === 'ref' ? objectIn(this.types, type) : undefined
    const data = fieldNamed(document, 'data')
    if (!document || !data) return type
    this.removed.add(document.name)
    for (const field of document.fields) {
      const inner = refName(field.type)
      if (inner?.startsWith(document.name)) this.removed.add(inner)
    }
    return data.type
  }

  /** The type with the entity in place of its resource object. */
  private rename(type: TypeRef | undefined): TypeRef | undefined {
    if (type?.kind === 'array') return { kind: 'array', of: this.rename(type.of)! }
    const resource = type?.kind === 'ref' ? this.byObject.get(type.name) : undefined
    return resource ? { kind: 'ref', name: resource.entity } : type
  }

  operation(op: Operation): Operation {
    const response = this.rename(this.unwrap(op.response))
    const requestBody = this.rename(this.unwrap(op.requestBody))
    return {
      ...op,
      ...(response ? { response } : {}),
      ...(requestBody ? { requestBody } : {}),
    }
  }

  /** The types with no plumbing. An entity stays, also when it has the name of its resource. */
  result(objects: readonly ObjectType[]): Types {
    objects.filter(isIdentifier).forEach(object => this.removed.add(object.name))
    const entities = new Set(this.resources.map(r => r.entity))
    for (const name of this.removed) if (!entities.has(name)) this.types.delete(name)
    return this.types
  }
}

/** Identifier objects (`type` and `id` only) are wire plumbing, not types. */
function isIdentifier(object: ObjectType): boolean {
  const names = object.fields.map(f => f.name).sort()
  return names.join(',') === 'id,type'
}

/**
 * Turns JSON:API resource objects into entities, and response documents into their `data`.
 * With `force`, a contract with no resource object is an error.
 */
export function applyJsonApi(contract: Contract, force: boolean): Contract {
  const objects = objectsOf(contract)
  const resources = objects.map(o => resourceOf(o)).filter(r => r !== undefined)
  if (resources.length === 0) {
    if (force) throw new ContractError('no JSON:API resource object found (type, id, attributes)')
    return contract
  }
  const conversion = new Conversion(contract, resources)
  for (const resource of resources) conversion.addEntity(resource)
  const operations = contract.operations.map(op => conversion.operation(op))
  return { ...contract, kind: 'jsonapi', types: conversion.result(objects), operations }
}
