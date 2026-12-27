/**
 * Millwork codegen: one OpenAPI, JSON:API or GraphQL contract gives the WarpDrive schemas, the
 * Millwork shapes and values, the Real Enums, the Formwright validators and the Harnessed mocks.
 * Most apps use the `millwork-codegen` CLI and a `millwork.config.ts` with `defineConfig`.
 */
export { defineConfig, type Config, type Target } from './config.js'
export {
  generate,
  readContract,
  sourceFiles,
  sourceKind,
  type GenerateOptions,
} from './generate.js'
export { loadConfig, run, type CliIo } from './cli.js'
export {
  ContractError,
  type Allowed,
  type ArrayType,
  type CodecRef,
  type Contract,
  type EnumMember,
  type EnumType,
  type Field,
  type FormFacts,
  type MergedRules,
  type NamedType,
  type ObjectHints,
  type ObjectKind,
  type ObjectType,
  type Operation,
  type RefType,
  type Relation,
  type Rules,
  type ScalarType,
  type Source,
  type SourceKind,
  type TypeRef,
  type UnionType,
} from './ir.js'
