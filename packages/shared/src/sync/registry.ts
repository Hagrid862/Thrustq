// The mutation registry: the one list of named mutations that server handlers and client mutators attach to.
import type { z } from 'zod';

/** One named mutation (sync-protocol.md#mutations). */
export interface MutationDefinition<
  Name extends string = string,
  Args extends z.ZodType = z.ZodType,
  Result extends z.ZodType = z.ZodType,
  Online extends boolean = boolean,
> {
  /** Stable. A changed meaning gets a new name with `_v2` appended. */
  readonly name: Name;
  /** Strict: a key not listed is a `validation_failed` rejection. */
  readonly args: Args;
  /** What an `applied` result carries. `{}` for most. */
  readonly result: Result;
  /** Online-only: the UI offers it only while connected and doesn't apply it optimistically (ADR 0002). */
  readonly online: Online;
}

export function defineMutation<
  const Name extends string,
  Args extends z.ZodType,
  Result extends z.ZodType,
  const Online extends boolean,
>(definition: MutationDefinition<Name, Args, Result, Online>): MutationDefinition<Name, Args, Result, Online> {
  return definition;
}

type DefinitionsByName<Definitions extends readonly MutationDefinition[]> = {
  [D in Definitions[number] as D['name']]: D;
};

export interface MutationRegistry<Definitions extends readonly MutationDefinition[] = readonly MutationDefinition[]> {
  /** In registration order. */
  readonly definitions: Definitions;
  readonly names: readonly Definitions[number]['name'][];
  /** The definition of a name, or `undefined` for a name this code doesn't know (`unknown_mutation`). */
  get<Name extends string>(
    name: Name,
  ): Name extends keyof DefinitionsByName<Definitions>
    ? DefinitionsByName<Definitions>[Name]
    : MutationDefinition | undefined;
  has(name: string): name is Definitions[number]['name'];
}

/** Builds a registry. A name registered twice throws: handlers and mutators are looked up by name. */
export function createMutationRegistry<const Definitions extends readonly MutationDefinition[]>(
  definitions: Definitions,
): MutationRegistry<Definitions> {
  const byName = new Map<string, MutationDefinition>();
  for (const definition of definitions) {
    if (byName.has(definition.name)) throw new Error(`The mutation "${definition.name}" is registered twice`);
    byName.set(definition.name, definition);
  }
  return {
    definitions,
    names: definitions.map((definition) => definition.name),
    get: ((name: string) => byName.get(name)) as MutationRegistry<Definitions>['get'],
    has: (name: string): name is Definitions[number]['name'] => byName.has(name),
  };
}
