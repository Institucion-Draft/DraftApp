import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Image, Modal, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useThemedStyles } from '../theme';
import type { ThemeColors } from '../theme';
import { ShinyStarBurst } from './PlayerAvatar';
import { defaultAvatarPublicUrl } from '../lib/avatarUrl';
import { candidateSpritePath, coinTargetDegrees, diePosition, pickLayout, pickConfirmTitle, pickTitle, type PickCandidate } from '../lib/navidraftPick';

/**
 * Modales del premio de Navidraft al inscribirse (fase 5):
 *   - NavidraftPickModal: "Elegí tu pokemón / no-pokemón de hoy": las 5 candidatas en la cara del 5 de un dado, solo el sprite, sin marco.
 *     Tocar una pide confirmar ("¿Elegir a X?" Sí / Cancelar); cancelar deja elegir otra. Cerrar el modal NO inscribe.
 *   - NavidraftCoinModal: el shiny50. Una moneda que sube, gira sobre el eje horizontal y cae desacelerando; las caras son las dos
 *     versiones (normal / shiny) del Pokémon que le tocó. El resultado ya viene decidido por el servidor: la moneda solo lo muestra.
 */


function Sprite({ path, size }: { path: string; size: number }) {
  const uri = defaultAvatarPublicUrl(path);
  if (!uri) return <View style={{ width: size, height: size }} />;
  return <Image source={{ uri }} style={{ width: size, height: size }} resizeMode="contain" />;
}

export function NavidraftPickModal({
  visible,
  candidates,
  busy,
  onChoose,
  onCancel,
}: {
  visible: boolean;
  candidates: PickCandidate[];
  busy: boolean;
  onChoose: (c: PickCandidate) => void;
  onCancel: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const { width: winW } = useWindowDimensions();
  const kind0 = candidates[0]?.reward_kind ?? 'pick_pokemon';
  const { board, sprite: SPRITE, inset } = pickLayout(kind0, winW);
  const [sel, setSel] = useState<PickCandidate | null>(null);
  useEffect(() => {
    if (!visible) setSel(null);
  }, [visible]);
  const kind = candidates[0]?.reward_kind ?? 'pick_pokemon';
  return (
    <Modal visible={visible} transparent animationType="fade" supportedOrientations={['portrait']} statusBarTranslucent onRequestClose={onCancel}>
      <View style={styles.backdrop}>
        <View style={styles.panel}>
        <Text style={styles.title}>{pickTitle(kind)}</Text>
        <View style={{ width: board, height: board }}>
          {candidates.slice(0, 5).map((c, i) => {
            const pos = diePosition(i, board, SPRITE + 16, inset);
            return (
              <TouchableOpacity
                key={c.avatar_id}
                disabled={busy}
                activeOpacity={0.7}
                onPress={() => setSel(c)}
                accessibilityLabel={c.name}
                style={[styles.spriteBtn, { left: pos.left, top: pos.top, width: SPRITE + 16, height: SPRITE + 16 }]}
              >
                <Sprite path={candidateSpritePath(c)} size={SPRITE} />
              </TouchableOpacity>
            );
          })}
        </View>
        <TouchableOpacity onPress={onCancel} disabled={busy} style={styles.cancelLink}>
          <Text style={styles.cancelTxt}>Volver sin inscribirme</Text>
        </TouchableOpacity>
        </View>
        {sel ? (
          <View style={styles.confirmWrap}>
            <View style={styles.confirmCard}>
              <Sprite path={candidateSpritePath(sel)} size={72} />
              <Text style={styles.confirmTitle}>{pickConfirmTitle(sel.name)}</Text>
              <View style={styles.confirmRow}>
                <TouchableOpacity style={styles.confirmBtn} disabled={busy} onPress={() => setSel(null)}>
                  <Text style={styles.confirmNo}>Cancelar</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.confirmBtn} disabled={busy} onPress={() => onChoose(sel)}>
                  <Text style={styles.confirmYes}>{busy ? '...' : 'Sí'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export type CoinResult = { name: string; is_shiny: boolean; storage_path: string; storage_path_shiny: string | null };

const COIN = 132;
const FLIP_MS = 2600;
const LIFT = 130;

type CoinPhase = 'idle' | 'flipping' | 'done';

/**
 * Moneda SIN 3D. Una sola Animated.Value t (0 -> 1, driver nativo) recorre el ángulo 0 -> deg (360·n, +180 si salió shiny). De ese mismo
 * ángulo salen, por interpolación de muestras:
 *   - scaleY = |cos(ángulo)|: la moneda se achata hasta el canto (1 de frente, 0 de canto). El sprite nunca se rota: no puede invertirse.
 *   - opacidad de la cara común = 1 si cos >= 0 y de la shiny = 1 si cos < 0: las dos capas están SIEMPRE montadas y se alternan en cada
 *     medio giro. Como la cara visible se deriva del ángulo, al final (cos = 1 o -1) coincide siempre con el texto del resultado.
 *   - el salto (translateY).
 * Sin overflow oculto: al achatarse no se recorta nada.
 */
const COIN_SAMPLES = 720;
const LIFT_SAMPLES = Array.from({ length: 21 }, (_, i) => i / 20);

function coinTracks(deg: number) {
  const input: number[] = [];
  const scale: number[] = [];
  const common: number[] = [];
  const shiny: number[] = [];
  for (let i = 0; i <= COIN_SAMPLES; i += 1) {
    const u = i / COIN_SAMPLES;
    const cos = Math.cos((deg * u * Math.PI) / 180);
    input.push(u);
    scale.push(Math.max(0.02, Math.abs(cos)));
    common.push(cos >= 0 ? 1 : 0);
    shiny.push(cos >= 0 ? 0 : 1);
  }
  return { input, scale, common, shiny };
}

export function NavidraftCoinModal({ result, onClose }: { result: CoinResult | null; onClose: () => void }) {
  const styles = useThemedStyles(createStyles);
  const t = useRef(new Animated.Value(0)).current;
  const [phase, setPhase] = useState<CoinPhase>('idle');

  useEffect(() => {
    setPhase('idle');
    t.setValue(0);
  }, [result, t]);

  // Festejo (solo si salió shiny): pop breve de la moneda con el Pokémon y del texto del resultado, más las estrellas de ShinyStarBurst.
  const pop = useRef(new Animated.Value(1)).current;
  const celebrate = phase === 'done' && !!result?.is_shiny;
  useEffect(() => {
    pop.setValue(1);
    if (!celebrate) return;
    const anim = Animated.sequence([
      Animated.timing(pop, { toValue: 1.22, duration: 140, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.spring(pop, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }),
    ]);
    anim.start();
    return () => anim.stop();
  }, [celebrate, pop]);

  const deg = result ? coinTargetDegrees(result.is_shiny) : 0;
  const tracks = useMemo(() => coinTracks(deg), [deg]);
  if (!result) return null;

  const toss = () => {
    if (phase !== 'idle') return;
    setPhase('flipping');
    t.setValue(0);
    Animated.timing(t, { toValue: 1, duration: FLIP_MS, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(({ finished }) => {
      if (finished) setPhase('done');
    });
  };

  const scaleY = t.interpolate({ inputRange: tracks.input, outputRange: tracks.scale });
  const commonOpacity = t.interpolate({ inputRange: tracks.input, outputRange: tracks.common });
  const shinyOpacity = t.interpolate({ inputRange: tracks.input, outputRange: tracks.shiny });
  // Sube rápido y cae desacelerando: parábola sobre el tiempo ya suavizado.
  const lift = t.interpolate({ inputRange: LIFT_SAMPLES, outputRange: LIFT_SAMPLES.map((u) => -LIFT * 4 * u * (1 - u)) });
  const shinyPath = result.storage_path_shiny ?? result.storage_path;
  return (
    <Modal visible transparent animationType="none" supportedOrientations={['portrait']} statusBarTranslucent onRequestClose={() => undefined}>
      <View style={styles.backdrop}>
        <View style={styles.panel}>
          <Text style={styles.title}>Tu pokemón de hoy tiene 50% de ser shiny</Text>
          <View style={styles.coinArea}>
            <Animated.View style={{ width: COIN, height: COIN, transform: [{ scale: pop }] }}>
            <Animated.View style={[styles.coinFace, { transform: [{ translateY: lift }, { scaleY }] }]}>
              <Animated.View style={[styles.coinLayer, { opacity: commonOpacity }]}>
                <Sprite path={result.storage_path} size={COIN - 28} />
              </Animated.View>
              <Animated.View style={[styles.coinLayer, { opacity: shinyOpacity }]}>
                <Sprite path={shinyPath} size={COIN - 28} />
              </Animated.View>
            </Animated.View>
              <ShinyStarBurst active={celebrate} outerSize={COIN} />
            </Animated.View>
          </View>
          <View style={styles.coinFooter}>
            {phase === 'done' ? (
              <>
                <Animated.Text style={[styles.coinResult, { transform: [{ scale: pop }] }]}>{result.is_shiny ? `¡${result.name} shiny!` : `${result.name}, versión normal`}</Animated.Text>
                <TouchableOpacity style={styles.tossBtn} onPress={onClose}>
                  <Text style={styles.tossTxt}>Listo</Text>
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity style={[styles.tossBtn, phase !== 'idle' && { opacity: 0 }]} disabled={phase !== 'idle'} onPress={toss}>
                <Text style={styles.tossTxt}>Tirar moneda</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: c.overlay, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
    panel: { backgroundColor: c.card, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: c.borderStrong, paddingHorizontal: 20, paddingVertical: 20, alignItems: 'center' },
    title: { fontSize: 20, fontWeight: '700', color: c.text, textAlign: 'center', marginBottom: 18 },
    spriteBtn: { position: 'absolute', alignItems: 'center', justifyContent: 'center' },
    cancelLink: { marginTop: 22, padding: 10 },
    cancelTxt: { color: c.textSecondary, fontSize: 14 },
    confirmWrap: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' },
    confirmCard: { width: 260, backgroundColor: c.card, borderRadius: 14, alignItems: 'center', paddingTop: 16, overflow: 'hidden' },
    confirmTitle: { fontSize: 17, fontWeight: '700', color: c.text, marginTop: 8, marginBottom: 14, textAlign: 'center' },
    confirmRow: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.divider, alignSelf: 'stretch' },
    confirmBtn: { flex: 1, paddingVertical: 13, alignItems: 'center' },
    confirmNo: { color: c.textSecondary, fontSize: 16 },
    confirmYes: { color: c.text, fontSize: 16, fontWeight: '700' },
    coinArea: { height: COIN + LIFT + 20, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 10, alignSelf: 'stretch' },
    coinFace: {
      width: COIN,
      height: COIN,
      borderRadius: COIN / 2,
      backgroundColor: '#f5d76e',
      borderWidth: 4,
      borderColor: '#c9a227',
      alignItems: 'center',
      justifyContent: 'center',
    },
    coinLayer: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
    coinFooter: { minHeight: 96, alignItems: 'center', justifyContent: 'flex-start' },
    coinResult: { color: c.text, fontSize: 17, fontWeight: '700', marginTop: 4, marginBottom: 6, textAlign: 'center' },
    tossBtn: { marginTop: 12, paddingVertical: 12, paddingHorizontal: 36, backgroundColor: c.text, borderRadius: 10 },
    tossTxt: { color: c.card, fontSize: 16, fontWeight: '700' },
  });
