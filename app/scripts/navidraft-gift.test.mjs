// Helpers puros del regalo de Navidraft (fase 4). Uso: node app/scripts/navidraft-gift.test.mjs
import { GIFT_REWARD_PHRASES, giftRewardPhrase, giftMsLeft, formatGiftCountdown, giftStatus, shouldShowGiftWelcome, myGiftForEvent, openGiftErrorMessage } from '../src/lib/navidraftGift.ts';
let fails = 0;
const ok = (c, m) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m); };

ok(Object.keys(GIFT_REWARD_PHRASES).length === 3, 'hay exactamente 3 frases');
ok(giftRewardPhrase('shiny50') === 'En tu próxima inscripción, tu pokemón tiene 50% de ser shiny.', 'frase shiny50');
ok(giftRewardPhrase('pick_pokemon') === 'En tu próxima inscripción, elegís tu pokemón entre 5.', 'frase pick_pokemon');
ok(giftRewardPhrase('pick_festive') === 'En tu próxima inscripción, elegís tu avatar entre 5 no-pokemón.', 'frase pick_festive');
ok(giftRewardPhrase(null) === '' && giftRewardPhrase('otra') === '', 'sin recompensa o desconocida: vacía');

const T0 = Date.parse('2026-12-24T12:00:00Z');
ok(giftMsLeft('2026-12-24T13:00:00Z', T0) === 3600000, 'ms restantes');
ok(giftMsLeft('2026-12-24T11:00:00Z', T0) === 0, 'vencido: 0, nunca negativo');
ok(giftMsLeft(null, T0) === 0 && giftMsLeft('basura', T0) === 0, 'fecha nula o inválida: 0');
ok(formatGiftCountdown(24 * 3600 * 1000) === '24:00:00', '24 h = 24:00:00');
ok(formatGiftCountdown(3661000) === '1:01:01', '1:01:01');
ok(formatGiftCountdown(59999) === '0:00:59', 'trunca los ms: 0:00:59');
ok(formatGiftCountdown(-5) === '0:00:00', 'negativo: 0:00:00');

const g = (o = {}) => ({ id: 'g1', year: 2026, granted_event_id: 'e1', granted_at: '2026-12-24T11:00:00Z', expires_at: '2026-12-25T11:00:00Z', seen_at: null, opened_at: null, revealed_reward: null, expired: false, ...o });
ok(giftStatus(g(), T0) === 'closed', 'estado: cerrado y vigente');
ok(giftStatus(g({ expires_at: '2026-12-24T11:59:59Z' }), T0) === 'expired', 'estado: vencido sin abrir');
ok(giftStatus(g({ opened_at: '2026-12-24T11:30:00Z', revealed_reward: 'shiny50', expires_at: '2026-12-24T11:59:59Z' }), T0) === 'opened', 'estado: abierto aunque haya pasado el vencimiento');

ok(shouldShowGiftWelcome(g(), 'e1', T0) === true, 'aviso: regalo de este evento, sin ver, vigente');
ok(shouldShowGiftWelcome(g(), 'e2', T0) === false, 'aviso: no en otro evento');
ok(shouldShowGiftWelcome(g({ seen_at: '2026-12-24T11:10:00Z' }), 'e1', T0) === false, 'aviso: no si ya se vio');
ok(shouldShowGiftWelcome(g({ opened_at: '2026-12-24T11:10:00Z' }), 'e1', T0) === false, 'aviso: no si ya está abierto');
ok(shouldShowGiftWelcome(g({ expires_at: '2026-12-24T11:00:00Z' }), 'e1', T0) === false, 'aviso: no si venció');
ok(shouldShowGiftWelcome(null, 'e1', T0) === false, 'aviso: no sin regalo');

ok(myGiftForEvent([g({ id: 'a', granted_event_id: 'e9' }), g({ id: 'b' })], 'e1')?.id === 'b' && myGiftForEvent([g()], 'zz') === null, 'mi regalo de un evento');
ok(openGiftErrorMessage('navidraft_gift_expired').includes('venció') && openGiftErrorMessage('x').includes('No se pudo'), 'mensajes de error al abrir');

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLOS`);
process.exit(fails === 0 ? 0 : 1);
