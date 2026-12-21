// Hindi text for the screens. Keys are the exact English text shown on screen.
import { PATTERNS } from './i18n-patterns'
import { HI_WORDS } from './i18n-words'
import { HI_EXTRA } from './i18n-extra'
export const HI: Record<string, string> = { ...HI_WORDS, ...HI_EXTRA }
export const HI_PATTERNS = PATTERNS
