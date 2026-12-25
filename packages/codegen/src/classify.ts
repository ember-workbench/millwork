// The classifier (ADR 0015): entity, shape or value for each object, then the relations.
import type { Config } from './config.js'
import { objectsOf, type Contract, type ObjectType, type TypeRef } from './ir.js'

/** The object names that an operation gives at the top level of a response. */
function returned(contract: Contract): Set<string> {
  const names = new Set<string>()
  const add = (type: TypeRef | undefined): void => {
    if (!type) return
    if (type.kind === 'ref') {
      const target = contract.types.get(type.name)
      if (target?.kind === 'union') Object.values(target.members).forEach(name => names.add(name))
      names.add(type.name)
    }
    if (type.kind === 'array') add(type.of)
  }
  for (const op of contract.operations) add(op.response)
  return names
}

type Decision = Pick<ObjectType, 'classified' | 'rule'>

const ENTITY_HINTS: ReadonlyMap<ObjectType['hints']['entity'], string> = new Map([
  ['jsonapi', 'entity: JSON:API resource'],
  ['graphql', 'entity: GraphQL ID'],
])

/** The decision of a mark in the config or in the contract, or `undefined`. */
function marked(object: ObjectType, config: Pick<Config, 'classify'>): Decision | undefined {
  const own = config.classify?.[object.name]
  if (own) return { classified: own, rule: 'mark: config' }
  return object.hints.mark ? { classified: object.hints.mark, rule: 'mark: contract' } : undefined
}

function decide(object: ObjectType, config: Pick<Config, 'classify'>, top: Set<string>): Decision {
  const mark = marked(object, config)
  if (mark) return mark
  const hint = ENTITY_HINTS.get(object.hints.entity)
  if (hint) return { classified: 'entity', rule: hint }
  if (top.has(object.name) && object.fields.some(f => f.name === 'id')) {
    return { classified: 'entity', rule: 'entity: response id' }
  }
  if (object.fields.length > 0 && object.fields.every(f => f.readOnly)) {
    return { classified: 'value', rule: 'value: all readOnly' }
  }
  return { classified: 'shape', rule: 'shape: default' }
}

/** The entity name of a field type (`Customer` or `[Customer]`), or `undefined`. */
export function entityTarget(contract: Contract, type: TypeRef): string | undefined {
  const inner = type.kind === 'array' ? type.of : type
  if (inner.kind !== 'ref') return undefined
  const target = contract.types.get(inner.name)
  return target?.kind === 'object' && target.classified === 'entity' ? target.name : undefined
}

/** Links each field of an entity that holds an entity. */
function linkRelations(contract: Contract, entity: ObjectType): void {
  for (const field of entity.fields) {
    const target = field.relation?.target ?? entityTarget(contract, field.type)
    if (!target) continue
    field.relation = {
      kind: field.type.kind === 'array' ? 'hasMany' : 'belongsTo',
      target,
      inverse: null,
    }
  }
}

/** Sets an inverse only when exactly one field on each side links the pair. */
function linkInverses(contract: Contract, entity: ObjectType): void {
  for (const field of entity.fields) {
    if (!field.relation) continue
    const target = contract.types.get(field.relation.target) as ObjectType
    const back = target.fields.filter(f => f.relation?.target === entity.name)
    const forward = entity.fields.filter(f => f.relation?.target === target.name)
    if (back.length === 1 && forward.length === 1 && target !== entity) {
      field.relation.inverse = back[0]!.name
    }
  }
}

/** Classifies each object and links the relations between entities. It changes `contract`. */
export function classify(contract: Contract, config: Pick<Config, 'classify'> = {}): Contract {
  const top = returned(contract)
  for (const object of objectsOf(contract)) Object.assign(object, decide(object, config, top))
  const entities = objectsOf(contract).filter(o => o.classified === 'entity')
  entities.forEach(entity => linkRelations(contract, entity))
  entities.forEach(entity => linkInverses(contract, entity))
  return contract
}
