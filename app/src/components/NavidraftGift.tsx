import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Modal, Pressable, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';
import {
  formatGiftCountdown,
  giftMsLeft,
  giftRewardPhrase,
  giftStatus,
  myGiftForEvent,
  openGiftErrorMessage,
  shouldShowGiftWelcome,
  type GiftRewardKind,
  type MyGift,
} from '../lib/navidraftGift';
import { ackGiftSeen, fetchEventGiftStates, fetchMyGifts, openGift } from '../lib/navidraftGiftApi';

/**
 * Regalo de Navidraft en el detalle del evento (fase 4):
 *   - useNavidraftGifts: estado de los regalos del evento (cerrado/abierto de TODOS) + el mío; maneja el aviso "Feliz Navidraft", el
 *     desplegable "Abrir regalo", el cartel de apertura y el recordatorio de la frase.
 *   - NavidraftGiftBadge: el regalito al lado del nombre (cerrado / abierto, con la cuenta regresiva si es el mío).
 *   - NavidraftGiftModals: los Modal propios (aviso, desplegable, apertura). Todos dependen de `isFocused`: no aparecen en otra screen.
 * El efecto del premio NO va acá (fase 5): solo se decide y se revela cuál de los 3.
 */

type Anchor = { x: number; y: number; w: number; h: number };
type Popover = { kind: 'menu' | 'phrase'; anchor: Anchor } | null;
type OpenFlow = { phase: 'opening' | 'revealed' | 'error'; reward?: GiftRewardKind; message?: string } | null;

const MIN_OPENING_MS = 1500;

export function useNavidraftGifts(opts: { eventId: string; isFocused: boolean; myUserId: string | null; draftEnded: boolean }) {
  const { eventId, isFocused, myUserId, draftEnded } = opts;
  const [states, setStates] = useState<Map<string, boolean>>(new Map());
  const [mine, setMine] = useState<MyGift | null>(null);
  const [welcome, setWelcome] = useState(false);
  const [popover, setPopover] = useState<Popover>(null);
  const [flow, setFlow] = useState<OpenFlow>(null);
  const [now, setNow] = useState(() => Date.now());
  const welcomeShownFor = useRef<string | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [st, gifts] = await Promise.all([fetchEventGiftStates(eventId), fetchMyGifts()]);
      if (!aliveRef.current) return;
      setStates(st);
      const g = myGiftForEvent(gifts, eventId);
      setMine(g);
      // El aviso sale UNA vez: al entrar al evento que otorgó el regalo y mientras no se haya visto (seen_at nulo).
      if (g && welcomeShownFor.current !== g.id && shouldShowGiftWelcome(g, eventId, Date.now())) {
        welcomeShownFor.current = g.id;
        setWelcome(true);
        void ackGiftSeen(g.id).catch(() => undefined);
      }
    } catch (e) {
      if (__DEV__) console.warn('[navidraft] regalos', e);
    }
  }, [eventId]);

  useEffect(() => {
    if (isFocused && myUserId && draftEnded) void refresh();
  }, [isFocused, myUserId, draftEnded, refresh]);

  // Todo lo flotante se va al cambiar de screen (se pierde el foco).
  useEffect(() => {
    if (!isFocused) {
      setPopover(null);
      setWelcome(false);
      setFlow((f) => (f && f.phase !== 'opening' ? null : f));
    }
  }, [isFocused]);

  // Cuenta regresiva: solo corre con la pantalla a la vista y mi regalo cerrado y vigente.
  const countingDown = isFocused && !!mine && giftStatus(mine, now) === 'closed';
  useEffect(() => {
    if (!countingDown) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [countingDown]);

  const pressMine = useCallback(
    (anchor: Anchor) => {
      if (!mine) return;
      const st = giftStatus(mine, Date.now());
      if (st === 'closed') setPopover({ kind: 'menu', anchor });
      else if (st === 'opened') setPopover({ kind: 'phrase', anchor });
    },
    [mine]
  );

  const startOpen = useCallback(async () => {
    if (!mine) return;
    setPopover(null);
    setFlow({ phase: 'opening' });
    const started = Date.now();
    try {
      const reward = await openGift(mine.id);
      const wait = Math.max(0, MIN_OPENING_MS - (Date.now() - started));
      await new Promise((r) => setTimeout(r, wait));
      if (!aliveRef.current) return;
      const openedAt = new Date().toISOString();
      setMine({ ...mine, opened_at: openedAt, revealed_reward: reward, seen_at: mine.seen_at ?? openedAt });
      setStates((prev) => new Map(prev).set(myUserId ?? '', true));
      setFlow({ phase: 'revealed', reward });
      void refresh();
    } catch (e) {
      if (!aliveRef.current) return;
      setFlow({ phase: 'error', message: openGiftErrorMessage((e as { message?: string })?.message) });
      void refresh();
    }
  }, [mine, myUserId, refresh]);

  return {
    states,
    mine,
    myUserId,
    now,
    welcome: isFocused && welcome,
    dismissWelcome: () => setWelcome(false),
    popover: isFocused ? popover : null,
    closePopover: () => setPopover(null),
    flow: isFocused ? flow : null,
    closeFlow: () => setFlow(null),
    pressMine,
    startOpen,
  };
}

export type NavidraftGiftController = ReturnType<typeof useNavidraftGifts>;

// ── Dibujo del regalo ─────────────────────────────────────────────────────────────────────────────────────────
const BOX = '#D42426';
const BOX_DARK = '#9B1C1C';
const RIBBON = '#F5C542';

export function GiftSvg({ open, size }: { open: boolean; size: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {/* Caja */}
      <Rect x={4} y={11} width={16} height={11} rx={1.5} fill={BOX} stroke={BOX_DARK} strokeWidth={0.8} />
      <Rect x={10.8} y={11} width={2.4} height={11} fill={RIBBON} />
      {open ? (
        // Tapa corrida y ladeada hacia un costado: se ve el interior de la caja.
        <G transform="translate(6.5 -4.2) rotate(24 12 8)">
          <Rect x={3} y={6} width={18} height={5} rx={1.5} fill={BOX} stroke={BOX_DARK} strokeWidth={0.8} />
          <Rect x={10.8} y={6} width={2.4} height={5} fill={RIBBON} />
        </G>
      ) : (
        <>
          <Rect x={3} y={7} width={18} height={5} rx={1.5} fill={BOX} stroke={BOX_DARK} strokeWidth={0.8} />
          <Rect x={10.8} y={7} width={2.4} height={5} fill={RIBBON} />
          <Path d="M12 7 C 8 7, 7 2.5, 9.5 2.5 C 11.5 2.5, 12 5, 12 7 Z" fill={RIBBON} stroke="#C99A1E" strokeWidth={0.5} />
          <Path d="M12 7 C 16 7, 17 2.5, 14.5 2.5 C 12.5 2.5, 12 5, 12 7 Z" fill={RIBBON} stroke="#C99A1E" strokeWidth={0.5} />
          <Circle cx={12} cy={7} r={1.1} fill="#C99A1E" />
        </>
      )}
      {open ? <Rect x={5} y={11} width={14} height={1.6} fill={BOX_DARK} opacity={0.55} /> : null}
    </Svg>
  );
}

/** El regalito al lado del nombre. `state`: undefined = esa persona no tiene regalo (no se dibuja nada). */
export function NavidraftGiftBadge({ ctl, userId }: { ctl: NavidraftGiftController; userId: string | null | undefined }) {
  const styles = useThemedStyles(createStyles);
  const ref = useRef<React.ElementRef<typeof View>>(null);
  if (!userId || !ctl.states.has(userId)) return null;
  const opened = ctl.states.get(userId) === true;
  const isMine = !!ctl.myUserId && userId === ctl.myUserId && !!ctl.mine;
  const mineStatus = isMine && ctl.mine ? giftStatus(ctl.mine, ctl.now) : null;
  // Mi regalo cuenta como abierto según mi estado local (más fresco que la lista del evento).
  const shownOpen = isMine ? mineStatus === 'opened' : opened;
  const pressable = isMine && (mineStatus === 'closed' || mineStatus === 'opened');
  const countdown =
    isMine && ctl.mine && mineStatus === 'closed'
      ? formatGiftCountdown(giftMsLeft(ctl.mine.expires_at, ctl.now))
      : isMine && mineStatus === 'expired'
        ? 'Vencido'
        : null;
  const onPress = () => {
    ref.current?.measureInWindow((x, y, w, h) => ctl.pressMine({ x, y, w, h }));
  };
  const gift = (
    <View ref={ref} collapsable={false} style={styles.giftIcon}>
      <GiftSvg open={shownOpen} size={22} />
    </View>
  );
  return (
    <View style={styles.giftWrap}>
      {pressable ? (
        <TouchableOpacity onPress={onPress} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} accessibilityLabel={shownOpen ? 'Ver tu premio' : 'Regalo de Navidraft'}>
          {gift}
        </TouchableOpacity>
      ) : (
        gift
      )}
      {countdown ? <Text style={styles.giftCountdown}>{countdown}</Text> : null}
    </View>
  );
}

// ── Modales ───────────────────────────────────────────────────────────────────────────────────────────────────
function OpeningGift({ phase }: { phase: 'opening' | 'revealed' }) {
  const shake = useRef(new Animated.Value(0)).current;
  const pop = useRef(new Animated.Value(phase === 'revealed' ? 0.6 : 1)).current;
  useEffect(() => {
    if (phase === 'opening') {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(shake, { toValue: 1, duration: 90, easing: Easing.linear, useNativeDriver: true }),
          Animated.timing(shake, { toValue: -1, duration: 180, easing: Easing.linear, useNativeDriver: true }),
          Animated.timing(shake, { toValue: 0, duration: 90, easing: Easing.linear, useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
    pop.setValue(0.6);
    Animated.spring(pop, { toValue: 1, friction: 4, tension: 120, useNativeDriver: true }).start();
    return undefined;
  }, [phase, shake, pop]);
  const rotate = shake.interpolate({ inputRange: [-1, 1], outputRange: ['-10deg', '10deg'] });
  return (
    <Animated.View style={{ transform: phase === 'opening' ? [{ rotate }] : [{ scale: pop }] }}>
      <GiftSvg open={phase === 'revealed'} size={96} />
    </Animated.View>
  );
}

function RevealedPhrase({ reward }: { reward: GiftRewardKind }) {
  const styles = useThemedStyles(createStyles);
  const fade = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fade, { toValue: 1, duration: 450, delay: 150, useNativeDriver: true }).start();
  }, [fade]);
  return <Animated.Text style={[styles.phrase, { opacity: fade }]}>{giftRewardPhrase(reward)}</Animated.Text>;
}

export function NavidraftGiftModals({ ctl }: { ctl: NavidraftGiftController }) {
  const styles = useThemedStyles(createStyles);
  const { width: winW } = useWindowDimensions();
  const mineLeftText = ctl.mine ? formatGiftCountdown(giftMsLeft(ctl.mine.expires_at, ctl.now)) : '';
  const pop = ctl.popover;
  const POP_W = pop?.kind === 'phrase' ? 250 : 170;
  const popLeft = pop ? Math.max(8, Math.min(winW - POP_W - 8, pop.anchor.x + pop.anchor.w / 2 - POP_W / 2)) : 0;
  const popTop = pop ? pop.anchor.y + pop.anchor.h + 6 : 0;
  return (
    <>
      {/* Aviso "Feliz Navidraft": una vez, solo en el evento que otorgó el regalo; NO se cierra tocando afuera. */}
      <Modal visible={ctl.welcome} transparent animationType="fade" supportedOrientations={['portrait']} statusBarTranslucent onRequestClose={() => undefined}>
        <View style={styles.backdrop}>
          <View style={styles.card}>
            <View style={styles.cardGift}>
              <GiftSvg open={false} size={64} />
            </View>
            <Text style={styles.title}>Feliz Navidraft</Text>
            <Text style={styles.message}>Recibiste un regalo</Text>
            {ctl.mine ? <Text style={styles.small}>{`Tenés ${mineLeftText} para abrirlo`}</Text> : null}
            <View style={styles.buttons}>
              <TouchableOpacity style={styles.button} activeOpacity={0.6} onPress={ctl.dismissWelcome}>
                <Text style={styles.buttonText}>Volver a evento</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Desplegable de mi regalo: "Abrir regalo" (cerrado) o la frase que me tocó (abierto). Tocar en cualquier otro lado lo cierra. */}
      <Modal visible={!!pop} transparent animationType="none" supportedOrientations={['portrait']} statusBarTranslucent onRequestClose={ctl.closePopover}>
        <Pressable style={StyleSheet.absoluteFill} onPress={ctl.closePopover}>
          {pop ? (
            <View style={[styles.popover, { width: POP_W, left: popLeft, top: popTop }]}>
              {pop.kind === 'menu' ? (
                <TouchableOpacity style={styles.popoverBtn} activeOpacity={0.6} onPress={() => void ctl.startOpen()}>
                  <Text style={styles.buttonText}>Abrir regalo</Text>
                </TouchableOpacity>
              ) : (
                <Text style={styles.popoverPhrase}>{giftRewardPhrase(ctl.mine?.revealed_reward)}</Text>
              )}
            </View>
          ) : null}
        </Pressable>
      </Modal>

      {/* Apertura: animación -> RPC -> UNA frase. Solo se cierra con el botón cuando termina. */}
      <Modal visible={!!ctl.flow} transparent animationType="fade" supportedOrientations={['portrait']} statusBarTranslucent onRequestClose={() => undefined}>
        <View style={styles.backdrop}>
          {ctl.flow ? (
            <View style={styles.card}>
              {ctl.flow.phase !== 'error' ? (
                <View style={styles.cardGift}>
                  <OpeningGift phase={ctl.flow.phase} />
                </View>
              ) : null}
              {ctl.flow.phase === 'opening' ? <Text style={styles.message}>Abriendo tu regalo…</Text> : null}
              {ctl.flow.phase === 'revealed' && ctl.flow.reward ? <RevealedPhrase reward={ctl.flow.reward} /> : null}
              {ctl.flow.phase === 'error' ? <Text style={[styles.message, styles.errorMsg]}>{ctl.flow.message}</Text> : null}
              {ctl.flow.phase !== 'opening' ? (
                <View style={styles.buttons}>
                  <TouchableOpacity style={styles.button} activeOpacity={0.6} onPress={ctl.closeFlow}>
                    <Text style={styles.buttonText}>Volver a evento</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={styles.openingSpacer} />
              )}
            </View>
          ) : null}
        </View>
      </Modal>
    </>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    giftWrap: { alignItems: 'center' },
    giftIcon: { width: 22, height: 22 },
    giftCountdown: { fontSize: 10, color: c.textSecondary, marginTop: 1 },
    backdrop: { flex: 1, backgroundColor: c.overlay, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 },
    card: {
      width: '100%',
      maxWidth: 320,
      backgroundColor: c.card,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderStrong,
      overflow: 'hidden',
    },
    cardGift: { alignItems: 'center', paddingTop: 22, paddingBottom: 4 },
    title: { fontSize: 20, fontWeight: '700', color: c.text, textAlign: 'center', paddingHorizontal: 20, paddingTop: 10, paddingBottom: 6 },
    message: { fontSize: 15, color: c.textBody, textAlign: 'center', paddingHorizontal: 20, paddingBottom: 4 },
    errorMsg: { paddingTop: 22 },
    small: { fontSize: 12, color: c.textSecondary, textAlign: 'center', paddingHorizontal: 20, paddingTop: 2 },
    phrase: { fontSize: 16, fontWeight: '600', color: c.text, textAlign: 'center', paddingHorizontal: 22, paddingTop: 12, paddingBottom: 4 },
    buttons: { marginTop: 16, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider },
    button: { paddingVertical: 13, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
    buttonText: { fontSize: 16, color: c.accent, fontWeight: '600' },
    openingSpacer: { height: 22 },
    popover: {
      position: 'absolute',
      backgroundColor: c.card,
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.borderStrong,
      overflow: 'hidden',
      elevation: 6,
      shadowColor: '#000',
      shadowOpacity: 0.25,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 3 },
    },
    popoverBtn: { paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center' },
    popoverPhrase: { fontSize: 14, color: c.text, textAlign: 'center', paddingVertical: 12, paddingHorizontal: 14 },
  });
