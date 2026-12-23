// Tests de qué imagen muestra PlayerAvatar (app/src/lib/avatarSource.ts), con el Pokémon identitario por grupo (0177).
// node app/scripts/avatar-source.test.mjs
import {
  resolveAvatarSource,
  needsGroupAvatar,
  spritePath,
  avatarCacheKey,
  avatarFallbackCacheKey,
} from '../src/lib/avatarSource.ts';

let fails = 0;
const ok = (c, m) => { if (!c) fails += 1; console.log((c ? 'OK   ' : 'FAIL ') + m); };

const base = { customPath: null, rewardOverride: false, outsideEvent: false, hasParticipant: false, rotatedPath: null, groupPath: null };
const kind = (o) => resolveAvatarSource({ ...base, ...o }).kind;
const path = (o) => resolveAvatarSource({ ...base, ...o }).path;

// Prioridad
ok(kind({ customPath: 'a.png', rotatedPath: 'r', hasParticipant: true, groupPath: 'g' }) === 'custom', 'la foto propia gana al rotado y al del grupo');
ok(kind({ customPath: 'a.png', rewardOverride: true, rotatedPath: 'r', hasParticipant: true, groupPath: 'g' }) === 'rotated', 'con recompensa de la 420 el Pokémon rotado pisa a la foto propia');
ok(kind({ rotatedPath: 'r', hasParticipant: true, groupPath: 'g' }) === 'rotated', 'en un evento: el rotado gana al del grupo');
ok(path({ rotatedPath: 'r', hasParticipant: true, groupPath: 'g' }) === 'r', 'el camino del rotado');
ok(kind({ hasParticipant: true, rotatedPath: null, groupPath: 'g' }) === 'group', 'en un evento sin rotado: respaldo al Pokémon del grupo');
ok(kind({ hasParticipant: false, rotatedPath: 'r', groupPath: 'g' }) === 'group', 'sin participante el rotado no se usa: va el del grupo');
ok(path({ groupPath: 'g' }) === 'g', 'sin participante: el Pokémon del grupo (podio, recap, estadísticas)');
ok(kind({}) === 'initial' && path({}) === null, 'sin nada: la inicial');
ok(kind({ groupPath: null, hasParticipant: true, rotatedPath: null }) === 'initial', 'sin rotado ni grupo: la inicial (ya no hay Pokémon de cuenta como respaldo)');

// Fuera de evento nunca hay Pokémon
ok(kind({ outsideEvent: true, groupPath: 'g', rotatedPath: 'r', hasParticipant: true }) === 'initial', 'outsideEvent: nunca muestra Pokémon');
ok(kind({ outsideEvent: true, customPath: 'a.png', groupPath: 'g' }) === 'custom', 'outsideEvent: la foto propia sí se ve');
ok(kind({ outsideEvent: true, customPath: 'a.png', rewardOverride: true, rotatedPath: 'r' }) === 'initial', 'outsideEvent: la recompensa no aplica fuera de un evento');

// ¿Hace falta consultar el grupo?
const need = (o) => needsGroupAvatar({ workspaceId: 'w1', outsideEvent: false, customWins: false, hasParticipant: false, rotatedPath: null, ...o });
ok(need({}) === true, 'sin participante y con grupo: se consulta');
ok(need({ workspaceId: null }) === false && need({ workspaceId: undefined }) === false, 'sin grupo: no se consulta');
ok(need({ outsideEvent: true }) === false, 'fuera de evento: no se consulta');
ok(need({ customWins: true }) === false, 'si gana la foto propia: no se consulta');
ok(need({ hasParticipant: true, rotatedPath: 'r' }) === false, 'con rotado: no se consulta (caso común dentro de un evento)');
ok(need({ hasParticipant: true, rotatedPath: null }) === true, 'participante sin rotado: se consulta el grupo');

// Sprite shiny
ok(spritePath('n.png', 's.png', true) === 's.png', 'shiny: usa el sprite shiny');
ok(spritePath('n.png', 's.png', false) === 'n.png', 'no shiny: sprite normal');
ok(spritePath('n.png', null, true) === 'n.png', 'shiny sin sprite shiny cargado: respaldo al normal');
ok(spritePath(null, null, false) === null, 'sin sprite: null');

// Claves de caché
ok(avatarCacheKey(undefined, false, undefined, false) === null && avatarCacheKey('', false, undefined, false) === null, 'sin participante no hay clave de participante');
ok(avatarCacheKey('p1', false, undefined, false) === 'p1|a' && avatarCacheKey('p1', true, undefined, false) === 'p1|b', 'clave de participante (miembro A / B)');
ok(avatarCacheKey('p1', false, 'p2', true) === 'p1|a>p2|b', 'el espejo va en la clave');
ok(avatarFallbackCacheKey('u1', 'w1') === 'ws:w1:u1', 'sin participante y con grupo: ws:workspaceId:userId');
ok(avatarFallbackCacheKey('u1', 'w1') !== avatarFallbackCacheKey('u1', 'w2'), 'el mismo jugador en dos grupos: claves distintas');
ok(avatarFallbackCacheKey('u1') === 'user:u1' && avatarFallbackCacheKey('u1', null) === 'user:u1', 'sin grupo: clave por usuario (solo foto propia o inicial)');

console.log(fails === 0 ? '\nTODO OK' : `\n${fails} FALLOS`);
process.exit(fails === 0 ? 0 : 1);
