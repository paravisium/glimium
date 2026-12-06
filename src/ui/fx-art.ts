/** Personnages et émojis des effets. */
import type { Fx } from '@/core/chat/protocol';
import bow from '@/assets/winks/bow.webp';
import idea from '@/assets/winks/idea.webp';
import kiss from '@/assets/winks/kiss.webp';
import knock from '@/assets/winks/knock.webp';
import laugh from '@/assets/winks/laugh.webp';
import peek from '@/assets/winks/peek.webp';
import smash from '@/assets/winks/smash.webp';
import splash from '@/assets/winks/splash.webp';
import ufo from '@/assets/winks/ufo.webp';
import danceArt from '@/assets/winks/dance.webp';

export const WINK_ART: Partial<Record<Fx, string>> = {
  bow, dance: danceArt, idea, kiss, knock, laugh, peek, smash, splash, ufo,
};

export const FX_EMOJI: Record<Fx, string> = {
  wizz: '⚡', confetti: '🎉', hearts: '💕', disco: '🪩', boom: '💥', knock: '✊', kiss: '😘', laugh: '😂',
  smash: '🎸', idea: '💡', peek: '🫣', ufo: '🛸', splash: '💦', bow: '🙇', dance: '🕺',
};
