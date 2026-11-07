import * as Haptics from 'expo-haptics';
import { Platform, useColorScheme } from 'react-native';

const light = {
  bg: '#F5F3EE', // paper
  card: '#FFFFFF',
  photoBg: '#EBE8E1',
  text: '#1A1A1A',
  muted: '#67645E',
  line: '#DDD9D0',
  keep: '#1E7F47', // paid
  toss: '#B8352B', // overdue, delete
  primary: '#1F3A5F', // ink blue
  onPrimary: '#FFFFFF',
  onToss: '#FFFFFF', // text on the toss fill: 4.5:1 or better in both schemes
  banner: '#FFF4D6',
};

const dark: typeof light = {
  bg: '#111111',
  card: '#1C1C1C',
  photoBg: '#181818',
  text: '#F1F1EF',
  muted: '#A3A19C',
  line: '#2E2E2E',
  keep: '#4FC07F',
  toss: '#F2675C',
  primary: '#C9D8EE',
  onPrimary: '#14243A',
  onToss: '#111111', // white on this lighter red is only 3:1
  banner: '#2E2817',
};

export type Colors = typeof light;

export function useColors(): Colors {
  return useColorScheme() === 'dark' ? dark : light;
}

export const radius = 18;

function safe(fn: () => Promise<unknown>) {
  if (Platform.OS === 'web') return;
  fn().catch(() => {});
}

export const haptic = {
  decide: () => safe(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)),
  edge: () => safe(() => Haptics.selectionAsync()),
  done: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)),
  no: () => safe(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)),
};
