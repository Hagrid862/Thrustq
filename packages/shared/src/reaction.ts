import { z } from 'zod';

// Emoji reactions on comments and issue descriptions (#695): one row per person, target and emoji.

/** The most code points one reaction's emoji has. The longest RGI emoji sequence has ten. */
export const REACTION_EMOJI_MAX_LENGTH = 32;

/**
 * One fully qualified emoji (`RGI_Emoji`: the ones keyboards make, with their skin tones, flags and joined sequences),
 * so a reaction is never a word or two emoji. The `v` flag is made at run time because an older browser doesn't have
 * it: there the check is looser, and the server, which always has it, decides.
 */
function emojiPattern(): RegExp {
  try {
    // biome-ignore lint/complexity/useRegexLiterals: a literal is a syntax error where the flag is unknown, and needs an ES2024 target
    return new RegExp('^\\p{RGI_Emoji}$', 'v');
  } catch {
    return /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier}|[#*0-9]\uFE0F\u20E3|[\u200D\uFE0F\u{E0020}-\u{E007F}])+$/u;
  }
}

const pattern = emojiPattern();

export function isEmoji(value: string): boolean {
  return value.length <= REACTION_EMOJI_MAX_LENGTH * 2 && pattern.test(value);
}

export const emojiSchema = z.string().refine(isEmoji, 'Must be one emoji');

/** The reactions a client offers first, in this order. Any emoji is accepted. */
export const COMMON_REACTIONS = ['👍', '👎', '😄', '🎉', '😕', '❤️', '🚀', '👀'] as const;
