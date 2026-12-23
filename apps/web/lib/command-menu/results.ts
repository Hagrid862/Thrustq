/**
 * What the command menu lists for a query (#193): filter, rank and group. Pure, so the menu stays a view of it.
 */
import { fold } from '../fold';
import { type Command, type CommandResults, type CommandSource, type CommandStep, commandGroups } from './commands';

/**
 * How well a command matches: `0` its title starts with the query, `1` a word of the title does, `2` the query is
 * somewhere in the title, keywords or description, `null` not at all. A query of several words needs every word.
 */
export function matchRank(command: Command, query: string): 0 | 1 | 2 | null {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 2;
  const title = fold(command.title);
  if (command.titleStartOnly) {
    if (words.length < (command.minQueryWords ?? 1)) return null;
    return title.startsWith(words.join(' ')) ? 0 : null;
  }
  const haystack = [title, command.description, ...(command.keywords ?? [])]
    .filter((text): text is string => Boolean(text))
    .map(fold)
    .join('\n');
  if (!words.every((word) => haystack.includes(word))) return null;
  if (title.startsWith(words.join(' '))) return 0;
  const titleWords = title.split(/[\s-]+/);
  if (words.every((word) => titleWords.some((candidate) => candidate.startsWith(word)))) return 1;
  return 2;
}

/**
 * The list for `query`: inside a step the step's commands, otherwise everything registered. The empty query leaves out
 * the `searchOnly` commands, and a typed one the `idleOnly` commands. Matches are ordered by rank within their group (ties keep registration order), and
 * the groups follow `commandGroups`. A command id listed twice shows once: the first wins.
 */
export function resolveResults({
  sources,
  step,
  query,
}: {
  sources: readonly CommandSource[];
  step?: CommandStep;
  query: string;
}): CommandResults {
  const trimmed = query.trim();
  const ranked: { command: Command; rank: number; order: number }[] = [];
  const seen = new Set<string>();
  const add = (command: Command, rank: number) => {
    if (seen.has(command.id)) return;
    seen.add(command.id);
    ranked.push({ command, rank, order: ranked.length });
  };

  // A step that searches lists its own rows only while nothing is typed (most have none).
  if (step?.search && trimmed) {
    for (const command of step.search(trimmed)) add(command, 0);
  } else if (step) {
    for (const command of step.commands) {
      const rank = matchRank(command, trimmed);
      if (rank !== null) add(command, rank);
    }
  } else {
    for (const source of sources) {
      for (const command of source.commands) {
        if (trimmed ? command.idleOnly : command.searchOnly) continue;
        const rank = matchRank(command, trimmed);
        if (rank !== null) add(command, rank);
      }
    }
    // What a source finds for the query is already a match; it follows the commands of its group.
    if (trimmed) {
      for (const source of sources) for (const command of source.search?.(trimmed) ?? []) add(command, 3);
    }
  }

  const groups = (Object.keys(commandGroups) as (keyof typeof commandGroups)[])
    .map((id) => ({
      id,
      label: commandGroups[id].label,
      commands: ranked
        .filter((entry) => entry.command.group === id)
        .sort((a, b) => a.rank - b.rank || a.order - b.order)
        .map((entry) => entry.command),
    }))
    .filter((group) => group.commands.length > 0);
  const flat = groups.flatMap((group) => group.commands);
  return { groups, flat, empty: flat.length === 0 && trimmed !== '' };
}
