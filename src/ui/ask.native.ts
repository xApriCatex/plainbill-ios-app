// Yes/no questions, notes and option menus with the phone's own sheets.
import { ActionSheetIOS, Alert } from 'react-native';

export function confirm(title: string, message: string, ok: string, destructive = false, cancel = 'Cancel'): Promise<boolean> {
  return new Promise(resolve =>
    Alert.alert(
      title,
      message,
      [
        { text: cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: ok, style: destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}

/** Asks for a line of text: null when cancelled, '' for [without]. [ok] with an empty box asks again. */
export function askText(title: string, message: string, ok: string, without: string): Promise<string | null> {
  return new Promise(resolve => {
    const ask = (): void =>
      Alert.prompt(title, message, [
        { text: ok, onPress: (typed?: string): void => (typed?.trim() ? resolve(typed.trim()) : ask()) },
        { text: without, onPress: () => resolve('') },
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      ]);
    ask();
  });
}

export function notify(title: string, message?: string) {
  Alert.alert(title, message);
}

/** Shows [options] in an action sheet with a Cancel row; resolves to the chosen index, or -1. */
export function choose(options: string[], destructiveIndex?: number, title?: string): Promise<number> {
  return new Promise(resolve =>
    ActionSheetIOS.showActionSheetWithOptions(
      { options: [...options, 'Cancel'], cancelButtonIndex: options.length, destructiveButtonIndex: destructiveIndex, title },
      i => resolve(i === options.length ? -1 : i),
    ),
  );
}
