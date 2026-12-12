import React from 'react';
import { StatusBar } from 'react-native';
import type { NativeStackNavigationOptions } from '@react-navigation/native-stack';
import { ForceDarkTheme } from './ThemeContext';

/**
 * Guarda para pantallas que SIEMPRE se ven oscuras con paleta propia, sin importar el modo global
 * (Resumen de temporada). Espejo de lightLock.tsx: options para el fondo y el header, layout para la
 * barra de estado y para envolver la screen en `ForceDarkTheme` (así PlayerAvatar y demás componentes
 * compartidos reciben la paleta oscura aunque la app esté en claro).
 */
export const DARK_LOCKED_OPTIONS: NativeStackNavigationOptions = {
  contentStyle: { backgroundColor: '#0b0e17' },
  headerStyle: { backgroundColor: '#0b0e17' },
  headerTintColor: '#f4f5f8',
  headerTitleStyle: { color: '#f4f5f8' },
  headerShadowVisible: false,
};

export function darkLockedLayout({ children }: { children: React.ReactElement }) {
  return (
    <>
      <StatusBar barStyle="light-content" />
      <ForceDarkTheme>{children}</ForceDarkTheme>
    </>
  );
}
